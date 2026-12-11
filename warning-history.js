(() => {
  'use strict';
  const root = document.getElementById('tae-jax-cwa-county-map');
  const el = id => document.getElementById(id);
  const year = el('history-year'), tor = el('show-tornado'), sv = el('show-severe'), chase = el('show-chases');
  const choice = el('warning-choice'), status = el('warning-status'), detail = el('warning-detail');
  const ns = 'http://www.w3.org/2000/svg';
  const layer = document.createElementNS(ns, 'g');
  layer.setAttribute('aria-label', 'Historical warning polygons');
  root.querySelector('svg').insertBefore(layer, root.querySelector('.labels'));
  let records = [], serial = 0;
  const label = r => r.type === 'TO' ? 'Tornado warning' : 'Severe thunderstorm warning';
  const fmt = value => new Date(value).toLocaleString('en-US', {timeZone:'America/New_York', dateStyle:'medium', timeStyle:'short'}) + ' ET';
  function pathData(polys) {
    return polys.map(poly => poly.map(ring => ring.map((p,i) => (i?'L':'M')+p.join(',')).join(' ')+' Z').join(' ')).join(' ');
  }
  function inspect(id) {
    choice.value = id;
    detail.replaceChildren();
    const r = records.find(x => x.id === id);
    if (r) {
      if (r.type === 'TO') tor.checked = true; else sv.checked = true;
      detail.append(document.createTextNode(label(r)+' • NWS '+r.office+' • Issued '+fmt(r.issued)+(r.expires?' • Expires '+fmt(r.expires):'')+' • '));
      if (r.link) {
        const a = document.createElement('a'); a.href = r.link; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'View archived NWS product'; detail.append(a);
      }
    }
    draw();
  }
  function draw() {
    root.classList.toggle('warning-history-hide-chases', !chase.checked);
    layer.replaceChildren();
    const active = records.filter(r => r.type === 'TO' ? tor.checked : sv.checked);
    // Yellow beneath red; selected warning drawn on top.
    active.sort((a,b) => Number(a.id===choice.value)-Number(b.id===choice.value) || (a.type==='TO'?1:0)-(b.type==='TO'?1:0));
    for (const r of active) {
      const p = document.createElementNS(ns,'path');
      p.setAttribute('d',pathData(r.polygons)); p.setAttribute('fill-rule','evenodd');
      p.setAttribute('class','warning-poly '+(r.type==='TO'?'tornado':'severe')+(r.id===choice.value?' selected':''));
      const title = document.createElementNS(ns,'title'); title.textContent = label(r)+' — '+fmt(r.issued)+' — NWS '+r.office;
      p.append(title); p.addEventListener('click',()=>inspect(r.id)); layer.append(p);
    }
  }
  async function load() {
    const token=++serial, y=year.value;
    records=[]; choice.replaceChildren(new Option('Select a historical warning','')); detail.replaceChildren();
    el('tor-total').textContent=el('sv-total').textContent='—'; draw();
    if(y==='2025'){status.textContent='Warning archive not imported for 2025.';return;}
    status.textContent='Loading historical archive…';
    // Read latest committed archive even when a scheduled automation commit does not trigger a Pages rebuild.
    const file='data/warnings-'+y+'.json';
    let data;
    for(const url of ['https://raw.githubusercontent.com/twister31634/SouthGaWx/main/'+file, file]){
      try { const resp=await fetch(url,{cache:'no-cache'}); if(!resp.ok)throw Error(resp.status); data=await resp.json(); if(data.year!==Number(y)||!Array.isArray(data.warnings))throw Error('Invalid archive'); break; }catch(e){data=null;}
    }
    if(token!==serial)return;
    if(!data){status.textContent='Warning archive temporarily unavailable. Chase history is still available.';return;}
    records=data.warnings;
    el('tor-total').textContent=records.filter(r=>r.type==='TO').length;
    el('sv-total').textContent=records.filter(r=>r.type==='SV').length;
    for(const r of [...records].reverse()) choice.add(new Option(fmt(r.issued)+' — '+label(r)+' — '+r.office,r.id));
    status.textContent=data.through?'Archive coverage through '+fmt(data.through)+'. Original warning issuances only.':'No warnings archived for this year yet.';
    draw();
  }
  [tor,sv,chase].forEach(x=>x.addEventListener('change',draw));
  choice.addEventListener('change',()=>inspect(choice.value));
  year.addEventListener('change',load); load();
  // Same-origin embedded map: expand to fit controls on desktop and mobile.
  function resize(){try{const frame=window.frameElement;if(frame)frame.style.height=Math.ceil(root.getBoundingClientRect().height+24)+'px';}catch(e){}}
  if(window.ResizeObserver)new ResizeObserver(resize).observe(root);
  window.addEventListener('load',resize);
})();