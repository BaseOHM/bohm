(function(){
  const $=(i)=>document.getElementById(i); let rate=0.0075,cap=Infinity;
  const f=(n)=>n>=1e9?(n/1e9).toFixed(2)+'B':n>=1e7?(n/1e6).toFixed(1)+'M':Math.round(n).toLocaleString('en-US');
  const bars=$('bars'); for(let i=0;i<60;i++)bars.appendChild(document.createElement('i'));
  function draw(){const d=+$('days').value,a=parseFloat($('amt').value.replace(/,/g,''))||0,g=(x)=>Math.min(cap,Math.pow(1+rate,x*3)),max=g(60);
    [...bars.children].forEach((b,i)=>{const day=i+1;b.style.height=g(day)/max*100+'%';b.className=day<=d?'on':'';});
    $('dl').textContent=d+(d===1?' day':' days');$('out').textContent=f(a*g(d));}
  $('days').oninput=draw;$('amt').oninput=draw;$('amt').onblur=()=>{const v=parseFloat($('amt').value.replace(/,/g,''));if(v>0)$('amt').value=v.toLocaleString('en-US');};draw();
  fetch('/api/config').then((r)=>r.json()).then((c)=>{for(const [k,v] of [['x',c.x],['gh',c.github]])document.querySelectorAll('[data-'+k+']').forEach((a)=>{if(v){a.href=v;a.hidden=false;}});}).catch(()=>{});
  $('cab').onclick=async()=>{const e=$('cab').querySelector('em');try{await navigator.clipboard.writeText($('cab').dataset.ca);e.textContent='Copied';}catch{location.href='https://basescan.org/token/'+$('cab').dataset.ca;return;}setTimeout(()=>e.textContent='Copy',1400);};
  let due=0;
  const load=()=>fetch('/api/metrics').then((r)=>r.json()).then((m)=>{if(!m.live)return;rate=m.rate;cap=m.maxGrowth||Infinity;due=Date.now()+m.nextRebaseIn*1000;
    document.querySelector('[data-apy]').textContent=f(m.apy)+'%';document.querySelector('[data-apyn]').textContent=!(m.free>0)?'Reward pool loading':'APY right now'+(m.runwayDays==null?'':', '+(m.runwayDays<1?'under 1 day':Math.floor(m.runwayDays)+' days')+' of rewards left');
    document.querySelectorAll('[data-m]').forEach((e)=>e.textContent=f(m[e.dataset.m])+' bOHM');draw();}).catch(()=>{});
  load();setInterval(load,20000);
  setInterval(()=>{if(!due)return;const s=Math.max(0,Math.floor((due-Date.now())/1000));$('next').textContent=s?'in '+Math.floor(s/3600)+':'+String(Math.floor(s%3600/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0'):'on the next call';},500);
})();
