// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import "../src/BaseOHMReserve.sol";
import "../src/MockBOHM.sol";

interface Vm {
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function expectRevert(bytes calldata) external;
    function warp(uint256) external;
    function deal(address, uint256) external;
}

contract BaseOHMReserveTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    MockBOHM t;
    BaseOHMReserve r;
    address payable treasury = payable(address(0x7777));
    address alice = address(0xA11CE);
    address bob = address(0xB0B);

    function setUp() public {
        vm.warp(1_700_000_000);
        t = new MockBOHM(1_000_000_000e18);
        r = new BaseOHMReserve(IERC20(address(t)), treasury, 3000); // 0.3%/epoch
        t.transfer(alice, 1_000_000e18);
        t.transfer(bob, 1_000_000e18);
        t.transfer(address(r), 10_000_000e18); // reward inventory
        vm.prank(alice); t.approve(address(r), type(uint256).max);
        vm.prank(bob); t.approve(address(r), type(uint256).max);
    }

    function eq(uint256 a, uint256 b, string memory m) internal pure { require(a == b, m); }
    function near(uint256 a, uint256 b, uint256 tol, string memory m) internal pure { require(a + tol >= b && b + tol >= a, m); }

    function testStakeUnstakeRoundTrip() public {
        vm.prank(alice); r.stake(1000e18);
        eq(r.balanceOf(alice), 1000e18, "bal");
        vm.warp(block.timestamp + 8 hours);
        vm.prank(alice); r.unstakeAll();
        near(t.balanceOf(alice), 1_000_003e18, 1e6, "back with one epoch");
    }

    function testRebaseGrowsStake() public {
        vm.prank(alice); r.stake(1000e18);
        vm.warp(block.timestamp + 8 hours);
        r.rebase();
        near(r.balanceOf(alice), 1003e18, 1e6, "0.3%");
        vm.warp(block.timestamp + 24 hours);
        r.rebase();
        near(r.balanceOf(alice), 1000e18 * 1003 ** 4 / 1000 ** 4, 1e9, "compounds");
        uint256 b = r.balanceOf(alice);
        vm.prank(alice); r.unstakeAll();
        eq(t.balanceOf(alice), 1_000_000e18 - 1000e18 + b, "paid out");
    }

    function testRewardsSplitByShare() public {
        vm.prank(alice); r.stake(1000e18);
        vm.prank(bob); r.stake(3000e18);
        vm.warp(block.timestamp + 8 hours); r.rebase();
        near(r.balanceOf(alice), 1003e18, 1e6, "a");
        near(r.balanceOf(bob), 3009e18, 1e6, "b");
    }

    function testRewardCappedByInventoryAndSolvent() public {
        BaseOHMReserve r2 = new BaseOHMReserve(IERC20(address(t)), treasury, 5000);
        t.transfer(address(r2), 1e18); // tiny inventory
        vm.prank(alice); t.approve(address(r2), type(uint256).max);
        vm.prank(alice); r2.stake(1000e18);
        vm.warp(block.timestamp + 80 hours); r2.rebase();
        require(t.balanceOf(address(r2)) >= r2.staked(), "solvent");
        near(r2.balanceOf(alice), 1001e18, 1e6, "capped at 1");
        vm.prank(alice); r2.unstakeAll();
    }

    function testOwnerCannotTakeStakes() public {
        vm.prank(alice); r.stake(1000e18);
        uint256 f = r.free();
        vm.expectRevert(bytes("not free"));
        r.withdrawFree(address(this), f + 1);
        r.withdrawFree(address(this), f);
        eq(r.free(), 0, "drained inventory only");
        vm.warp(block.timestamp + 8 hours);
        vm.prank(alice); r.unstakeAll();
        eq(t.balanceOf(alice), 1_000_000e18, "alice whole");
    }

    function testNonOwnerBlocked() public {
        vm.prank(alice); vm.expectRevert(bytes("owner")); r.setRate(1);
        vm.prank(alice); vm.expectRevert(bytes("owner")); r.withdrawFree(alice, 1);
        vm.expectRevert(bytes("rate")); r.setRate(5001);
    }

    function testBondVestsAndPaysTreasury() public {
        r.setBondTerms(true, 1_000_000e18, 1000, 5 days, 100_000e18); // 1 ETH = 1M bOHM, 10% off
        vm.deal(bob, 1 ether);
        vm.prank(bob); r.bond{value: 0.05 ether}(0);
        eq(treasury.balance, 0.05 ether, "eth to treasury");
        uint256 payout = 0.05 ether * r.bondPrice() / 1e18;
        near(payout, 55_555e18, 1e18, "discounted");
        eq(r.bondOwed(), payout, "owed");
        vm.warp(block.timestamp + 2.5 days);
        near(r.claimable(bob), payout / 2, 1e15, "half");
        uint256 before = t.balanceOf(bob);
        vm.prank(bob); r.claim();
        vm.warp(block.timestamp + 10 days);
        vm.prank(bob); r.claim();
        eq(t.balanceOf(bob) - before, payout, "full");
        eq(r.bondOwed(), 0, "settled");
    }

    function testBondGuards() public {
        vm.deal(bob, 10 ether);
        vm.prank(bob); vm.expectRevert(bytes("closed")); r.bond{value: 1 ether}(0);
        r.setBondTerms(true, 1_000_000e18, 1000, 5 days, 100_000e18);
        vm.prank(bob); vm.expectRevert(bytes("max payout")); r.bond{value: 1 ether}(0);
        vm.prank(bob); vm.expectRevert(bytes("slippage")); r.bond{value: 0.01 ether}(1_000_000e18);
        vm.warp(block.timestamp + 2 days);
        vm.prank(bob); vm.expectRevert(bytes("stale price")); r.bond{value: 0.01 ether}(0);
    }

    function testBondOwedNotWithdrawable() public {
        r.setBondTerms(true, 1_000_000e18, 0, 5 days, 10_000_000e18);
        vm.deal(bob, 10 ether);
        vm.prank(bob); r.bond{value: 9 ether}(0);
        eq(r.free(), 1_000_000e18, "inventory reserved");
        r.withdrawFree(address(this), r.free());
        vm.prank(bob); vm.expectRevert(bytes("capacity")); r.bond{value: 0.001 ether}(0);
        vm.warp(block.timestamp + 6 days);
        vm.prank(bob); r.claim();
        eq(t.balanceOf(bob), 1_000_000e18 + 9_000_000e18, "bonder paid");
    }

    function testHoldStopsRewardSniping() public {
        uint256 t0 = r.nextEpoch(); // absolute times: via-ir may cache block.timestamp across warps
        vm.warp(t0 - 1); // one second before the rebase
        vm.prank(alice); r.stake(1000e18);
        vm.warp(t0); r.rebase();
        eq(r.epochNumber(), 1, "rebased");
        vm.prank(alice); vm.expectRevert(bytes("held")); r.unstakeAll();
        vm.prank(alice); vm.expectRevert(bytes("held")); r.unstake(1e18);
        vm.warp(t0 + 8 hours - 1);
        vm.prank(alice); r.unstakeAll();
        near(t.balanceOf(alice), 1_000_003e18, 1e6, "exactly one epoch for one epoch held");
    }

    function testStrangerCannotExtendHold() public {
        vm.prank(alice); r.stake(1000e18);
        uint256 h = r.heldUntil(alice);
        vm.warp(block.timestamp + 1 hours);
        vm.prank(bob); r.stake(1e18);
        eq(r.heldUntil(alice), h, "only your own stake moves your hold");
    }

    function testFuzzSolvency(uint96 a, uint96 b, uint32 dt) public {
        uint256 sa = uint256(a) % 999_000e18 + 1e18;
        uint256 sb = uint256(b) % 999_000e18 + 1e18;
        vm.prank(alice); r.stake(sa);
        vm.warp(block.timestamp + uint256(dt) % 30 days);
        vm.prank(bob); r.stake(sb);
        vm.warp(block.timestamp + 9 days);
        r.rebase();
        require(t.balanceOf(address(r)) >= r.staked() + r.bondOwed(), "solvent");
        vm.prank(alice); r.unstakeAll();
        vm.prank(bob); r.unstakeAll();
        require(t.balanceOf(alice) >= 1_000_000e18 && t.balanceOf(bob) >= 1_000_000e18, "no loss");
    }
}
