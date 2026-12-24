// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
    function transferFrom(address, address, uint256) external returns (bool);
}

/// @title BaseOHMReserve — the OHM-style (3,3) reserve of Base.
/// @notice Stake bOHM, receive sbOHM that grows every 8h epoch; bond ETH for discounted, vesting bOHM.
///         Staked principal and owed bond payouts are held by this contract. The owner can tune the
///         reward rate and bond terms, and can withdraw only the free reward inventory: never stakes,
///         never bOHM owed to bonders. Unstaking can never be paused; each stake is held for one epoch
///         so a reward cannot be taken by staking seconds before a rebase.
contract BaseOHMReserve {
    IERC20 public immutable bohm;
    uint256 public immutable startBlock = block.number; // lets any indexer rebuild the ledger from chain
    address public owner;
    address payable public treasury;

    // ---- staking (sbOHM) ----
    uint256 public constant EPOCH = 8 hours;
    uint256 public constant MAX_RATE = 5000; // 0.5% per epoch, in millionths
    uint256 public index = 1e18; // bOHM per share
    uint256 public totalShares;
    mapping(address => uint256) public sharesOf;
    mapping(address => uint256) public heldUntil; // one epoch after the latest stake
    uint256 public rate; // reward per epoch, millionths of staked bOHM
    uint256 public nextEpoch;
    uint256 public epochNumber;

    // ---- bonds ----
    struct Bond { uint128 payout; uint128 claimed; uint64 start; uint64 end; }
    mapping(address => Bond[]) internal _bonds;
    uint256 public bondOwed; // payout not yet claimed, across all bonders
    bool public bondsOpen;
    uint256 public bohmPerEth; // market price, bOHM wei per 1 ETH
    uint256 public priceUpdatedAt;
    uint256 public discountBps;
    uint256 public vestSeconds = 5 days;
    uint256 public maxPayout;
    uint256 public constant PRICE_TTL = 1 days;
    uint256 public constant MAX_DISCOUNT = 3000;

    uint256 private _lock = 1;

    event Staked(address indexed who, uint256 amount, uint256 shares);
    event Unstaked(address indexed who, uint256 amount, uint256 shares);
    event Rebased(uint256 indexed epoch, uint256 reward, uint256 index);
    event Bonded(address indexed who, uint256 eth, uint256 payout, uint256 vestEnd);
    event Claimed(address indexed who, uint256 amount);
    event RateSet(uint256 rate);
    event BondTermsSet(bool open, uint256 bohmPerEth, uint256 discountBps, uint256 vestSeconds, uint256 maxPayout);
    event FreeWithdrawn(address to, uint256 amount);
    event OwnerSet(address owner);
    event TreasurySet(address treasury);

    modifier onlyOwner() { require(msg.sender == owner, "owner"); _; }
    modifier lock() { require(_lock == 1, "lock"); _lock = 2; _; _lock = 1; }

    constructor(IERC20 _bohm, address payable _treasury, uint256 _rate) {
        require(_rate <= MAX_RATE, "rate");
        bohm = _bohm;
        owner = msg.sender;
        treasury = _treasury;
        rate = _rate;
        nextEpoch = block.timestamp + EPOCH;
    }

    // ================= views =================
    function staked() public view returns (uint256) { return totalShares * index / 1e18; }

    function balanceOf(address who) external view returns (uint256) { return sharesOf[who] * index / 1e18; }

    /// bOHM in the contract that is neither stake nor owed to bonders: the reward inventory.
    function free() public view returns (uint256) {
        uint256 bal = bohm.balanceOf(address(this));
        uint256 owed = staked() + bondOwed;
        return bal > owed ? bal - owed : 0;
    }

    /// Next epoch's reward as it stands now (capped by inventory).
    function nextReward() public view returns (uint256 r) {
        r = staked() * rate / 1e6;
        uint256 f = free();
        if (r > f) r = f;
    }

    function bondPrice() public view returns (uint256) { return bohmPerEth * 10000 / (10000 - discountBps); }

    function bondsOf(address who) external view returns (Bond[] memory) { return _bonds[who]; }

    function claimable(address who) public view returns (uint256 sum) {
        Bond[] storage b = _bonds[who];
        for (uint256 i; i < b.length; i++) sum += _vested(b[i]) - b[i].claimed;
    }

    function _vested(Bond storage b) internal view returns (uint256) {
        if (block.timestamp >= b.end) return b.payout;
        return uint256(b.payout) * (block.timestamp - b.start) / (b.end - b.start);
    }

    // ================= staking =================
    /// Anyone may advance epochs. Catches up at most 30 epochs per call.
    function rebase() public {
        for (uint256 n; n < 30 && block.timestamp >= nextEpoch; n++) {
            uint256 s = staked();
            uint256 reward;
            if (s > 0) {
                reward = nextReward();
                index += index * reward / s; // rounds down: never promises more than it holds
            }
            nextEpoch += EPOCH;
            epochNumber++;
            emit Rebased(epochNumber, reward, index);
        }
    }

    function stake(uint256 amount) external lock {
        rebase();
        uint256 sh = amount * 1e18 / index;
        require(sh > 0, "zero");
        require(bohm.transferFrom(msg.sender, address(this), amount), "transfer");
        sharesOf[msg.sender] += sh;
        totalShares += sh;
        heldUntil[msg.sender] = block.timestamp + EPOCH;
        emit Staked(msg.sender, amount, sh);
    }

    function unstake(uint256 amount) external lock {
        require(block.timestamp >= heldUntil[msg.sender], "held");
        rebase();
        uint256 sh = (amount * 1e18 + index - 1) / index;
        require(sh > 0 && sh <= sharesOf[msg.sender], "balance");
        sharesOf[msg.sender] -= sh;
        totalShares -= sh;
        require(bohm.transfer(msg.sender, amount), "transfer");
        emit Unstaked(msg.sender, amount, sh);
    }

    function unstakeAll() external lock {
        require(block.timestamp >= heldUntil[msg.sender], "held");
        rebase();
        uint256 sh = sharesOf[msg.sender];
        uint256 amount = sh * index / 1e18;
        require(amount > 0, "balance");
        sharesOf[msg.sender] = 0;
        totalShares -= sh;
        require(bohm.transfer(msg.sender, amount), "transfer");
        emit Unstaked(msg.sender, amount, sh);
    }

    // ================= bonds =================
    function bond(uint256 minPayout) external payable lock {
        require(bondsOpen, "closed");
        require(block.timestamp <= priceUpdatedAt + PRICE_TTL, "stale price");
        rebase();
        uint256 payout = msg.value * bondPrice() / 1e18;
        require(payout >= minPayout && payout > 0, "slippage");
        require(payout <= maxPayout, "max payout");
        require(payout <= free(), "capacity");
        bondOwed += payout;
        uint64 end = uint64(block.timestamp + vestSeconds);
        _bonds[msg.sender].push(Bond(uint128(payout), 0, uint64(block.timestamp), end));
        (bool ok,) = treasury.call{value: msg.value}("");
        require(ok, "treasury");
        emit Bonded(msg.sender, msg.value, payout, end);
    }

    function claim() external lock {
        Bond[] storage b = _bonds[msg.sender];
        uint256 sum;
        for (uint256 i; i < b.length; i++) {
            uint256 v = _vested(b[i]) - b[i].claimed;
            if (v > 0) { b[i].claimed += uint128(v); sum += v; }
        }
        require(sum > 0, "nothing");
        bondOwed -= sum;
        require(bohm.transfer(msg.sender, sum), "transfer");
        emit Claimed(msg.sender, sum);
    }

    // ================= owner =================
    function setRate(uint256 r) external onlyOwner {
        require(r <= MAX_RATE, "rate");
        rebase();
        rate = r;
        emit RateSet(r);
    }

    function setBondTerms(bool open, uint256 _bohmPerEth, uint256 _discountBps, uint256 _vest, uint256 _maxPayout)
        external onlyOwner
    {
        require(_discountBps <= MAX_DISCOUNT, "discount");
        require(_vest >= 1 days && _vest <= 30 days, "vest");
        bondsOpen = open;
        bohmPerEth = _bohmPerEth;
        priceUpdatedAt = block.timestamp;
        discountBps = _discountBps;
        vestSeconds = _vest;
        maxPayout = _maxPayout;
        emit BondTermsSet(open, _bohmPerEth, _discountBps, _vest, _maxPayout);
    }

    /// Only the reward inventory can leave this way; stakes and owed bonds stay.
    function withdrawFree(address to, uint256 amount) external onlyOwner lock {
        rebase();
        require(amount <= free(), "not free");
        require(bohm.transfer(to, amount), "transfer");
        emit FreeWithdrawn(to, amount);
    }

    function setTreasury(address payable t) external onlyOwner { require(t != address(0)); treasury = t; emit TreasurySet(t); }

    function setOwner(address o) external onlyOwner { owner = o; emit OwnerSet(o); }
}
