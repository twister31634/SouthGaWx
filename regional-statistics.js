(() => {
  const root=document.getElementById('regional-statistics');
  if(!root)return;
  const select=root.querySelector('#stats-year'), status=root.querySelector('#stats-status');
  const ids=['tor-warning','sv-warning','tor-watch','sv-watch','mcd','outlook-total','MRGL','SLGT','ENH','MDT','HIGH'];
  const set=(id,value)=>{root.querySelector('[data-stat="'+id+'"]').textContent=value;};
  let serial=0;
  async function archive(file,year){
    for(const url of ['https://raw.githubusercontent.com/twister31634/SouthGaWx/main/data/'+file,'data/'+file]){
      try{const r=await fetch(url,{cache:'no-cache'});if(!r.ok)throw Error(r.status);const j=await r.json();if(j.year!==year)throw Error('Year mismatch');return j;}catch(e){}
    }
    return null;
  }
  async function render(){
    const token=++serial,y=Number(select.value);
    ids.forEach(id=>set(id,'—'));
    status.textContent='Loading annual archive…';
    const [warnings,stats]=await Promise.all([archive('warnings-'+y+'.json',y),archive('regional-stats-'+y+'.json',y)]);
    if(token!==serial)return;
    if(warnings && Array.isArray(warnings.warnings)){
      set('tor-warning',warnings.warnings.filter(x=>x.type==='TO').length);
      set('sv-warning',warnings.warnings.filter(x=>x.type==='SV').length);
    }
    if(stats && stats.watches && stats.outlook_days){
      set('tor-watch',stats.watches.tornado);set('sv-watch',stats.watches.severe);set('mcd',stats.mcd_severe);
      const risk=['MRGL','SLGT','ENH','MDT','HIGH'];risk.forEach(code=>set(code,stats.outlook_days[code]));
      set('outlook-total',risk.reduce((n,code)=>n+stats.outlook_days[code],0));
    }
    const fmt=t=>new Date(t).toLocaleDateString('en-US',{timeZone:'America/New_York',year:'numeric',month:'long',day:'numeric'});
    if(!warnings||!stats){status.textContent='Part of the archive is unavailable; missing totals are shown as dashes.';}
    else if(!warnings.through&&!stats.through){status.textContent='No data archived for this year yet.';}
    else{status.textContent='Warnings through '+(warnings.through?fmt(warnings.through):'not yet archived')+' • Watches, MCDs and outlooks through '+(stats.through?fmt(stats.through):'not yet archived')+'.';}
  }
  if(new Date().getFullYear()>=2027)select.value='2027';
  select.addEventListener('change',render);render();
})();