"""Build annual coverage-area watch, MCD and Day 1 outlook counts from IEM."""
import csv
import datetime as dt
import io
import json
import pathlib
import re
import struct
import time
import urllib.parse
import urllib.request
import zipfile
import update_warning_history as geo

ROOT = pathlib.Path(__file__).resolve().parent.parent
RISK = ['MRGL','SLGT','ENH','MDT','HIGH']
BASE = 'https://mesonet.agron.iastate.edu/cgi-bin/request/gis/'
def download(endpoint, start, end, **params):
    query=urllib.parse.urlencode(dict(sts=start.strftime('%Y-%m-%dT%H:%MZ'),ets=end.strftime('%Y-%m-%dT%H:%MZ'),**params))
    for attempt in range(3):
        try:
            with urllib.request.urlopen(BASE+endpoint+'?'+query,timeout=180) as r: return r.read()
        except Exception:
            if attempt==2: raise
            time.sleep(3*(attempt+1))

def shapefile_rows(blob):
    """Read standard ESRI polygon shapefile + DBF in a ZIP without extra dependencies."""
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        dbf=z.read(next(n for n in z.namelist() if n.endswith('.dbf')))
        shp=z.read(next(n for n in z.namelist() if n.endswith('.shp')))
    n,header,record=struct.unpack_from('<IHH',dbf,4)
    fields=[]; offset=1
    for i in range(32,header-1,32):
        name=dbf[i:i+11].split(b'\0')[0].decode('ascii').upper()
        width=dbf[i+16]; fields.append((name,offset,width)); offset+=width
    pos=100
    for i in range(n):
        raw=dbf[header+i*record:header+(i+1)*record]
        attrs={k:raw[o:o+w].decode('utf-8',errors='replace').strip() for k,o,w in fields}
        _,length=struct.unpack_from('>ii',shp,pos); pos+=8
        content=shp[pos:pos+length*2];pos+=length*2
        typ=struct.unpack_from('<i',content)[0]
        if typ not in (5,15,25) or raw[:1]==b'*': continue
        nparts,npoints=struct.unpack_from('<ii',content,36)
        parts=list(struct.unpack_from('<'+'i'*nparts,content,44))+[npoints]
        points=list(struct.iter_unpack('<dd',content[44+nparts*4:44+nparts*4+npoints*16]))
        yield attrs,[points[a:b] for a,b in zip(parts,parts[1:]) if b-a>=3]

def coverage():
    h=(ROOT/'coverage-map.html').read_text()
    codes={state+'C'+fips[2:] for fips,state in re.findall(r'data-fips="(\d{5})" data-county="[^"]+" data-state="([A-Z]{2})"',h)}
    return codes,geo.counties()

def covered(parts, counties):
    rings=[list(map(lambda p:geo.project(*p),ring)) for ring in parts]
    rb=[(geo.bounds(r),r) for r in rings]
    for box,c in counties:
        candidates=[r for b,r in rb if geo.overlaps(b,box)]
        if not candidates: continue
        # Even-odd containment respects interior holes; crossing a ring boundary counts.
        if sum(geo.inside(c[0],r) for r in rings)%2: return True
        for r in candidates:
            if geo.inside(r[0],c): return True
            for p,q in zip(r,r[1:]+r[:1]):
                if not geo.overlaps(geo.bounds([p,q]),box):continue
                for a,b in zip(c,c[1:]+c[:1]):
                    if not geo.overlaps(geo.bounds([p,q]),geo.bounds([a,b])):continue
                    def cross(a,b,c):return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
                    if cross(p,q,a)*cross(p,q,b)<=0 and cross(a,b,p)*cross(a,b,q)<=0:return True
    return False

def watch_records(blob, year, codes):
    rows=csv.DictReader(io.StringIO(blob.decode('utf-8-sig')))
    if not {'ugc','eventid','phenomena','vtec_year'}.issubset(rows.fieldnames or []):raise ValueError('Invalid watch CSV')
    out={}
    for r in rows:
        if r['ugc'] in codes and r['phenomena'] in ('TO','SV') and r['vtec_year']==str(year) and r['significance']=='A':
            out[r['phenomena']+'-'+r['eventid']]={'type':r['phenomena'],'number':int(r['eventid'])}
    return out

def severe_mcd(concern):
    # Count only SPC discussions explicitly labeled severe potential.
    return concern.upper().strip().startswith('SEVERE POTENTIAL')

def mcd_records(blob, year, counties):
    records={}
    headings={}
    for a,rings in shapefile_rows(blob):
        if a.get('YEAR')!=str(year) and not a.get('ISSUE','').startswith(str(year)):continue
        if covered(rings,counties):
            concern=a.get('CONCERN',''); headings[concern]=headings.get(concern,0)+1
            if severe_mcd(concern):records[a['NUM']]={'number':int(float(a['NUM'])),'issue':a['ISSUE'],'concern':concern}
    return records,headings

def outlook_records(blob,year,counties):
    records={}
    for a,rings in shapefile_rows(blob):
        risk=a.get('THRESHOLD')
        if a.get('CATEGORY')!='CATEGORICAL' or risk not in RISK:continue
        date=a.get('EXPIRE','')[:8]  # Day 1 valid until 12Z next day; attribute to preceding convective day.
        try:day=(dt.datetime.strptime(date,'%Y%m%d').date()-dt.timedelta(days=1)).isoformat()
        except ValueError:continue
        if not day.startswith(str(year)):continue
        if day in records and RISK.index(records[day])>=RISK.index(risk):continue
        if covered(rings,counties):records[day]=risk
    return records

def build(year, through, watches, mcd, outlook):
    return {'year':year,'through':through,'watches':{'tornado':sum(r['type']=='TO' for r in watches.values()),'severe':sum(r['type']=='SV' for r in watches.values())},'mcd_severe':len(mcd),'outlook_days':{r:sum(x==r for x in outlook.values()) for r in RISK},'watch_records':list(watches.values()),'mcd_records':list(mcd.values()),'outlook_records':dict(sorted(outlook.items()))}

def refresh(year,now):
    start=dt.datetime(year,1,1,tzinfo=dt.timezone.utc);end=min(now,dt.datetime(year+1,1,1,12,tzinfo=dt.timezone.utc))
    codes,counties=coverage()
    watches=watch_records(download('watchwarn.py',start,end,accept='csv',location_group='states',states='GA,FL,AL',limitps=1,phenomena='TO,SV',significance='A,A'),year,codes)
    mcd,_=mcd_records(download('spc_mcd.py',start,end),year,counties)
    outlook=outlook_records(download('outlooks.py',start,end,d=1,type='C',geom='geom_layers'),year,counties)
    data=build(year,end.isoformat(),watches,mcd,outlook)
    path=ROOT/'data'/f'regional-stats-{year}.json';path.write_text(json.dumps(data,separators=(',',':'))+'\n')

if __name__=='__main__':
    now=dt.datetime.now(dt.timezone.utc)
    refresh(now.year,now)
    if now.month==1 and now.day<=7:refresh(now.year-1,now)
