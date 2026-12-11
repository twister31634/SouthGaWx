"""Archive original storm-based warnings intersecting SouthGaWX county geometry."""
import datetime as dt
import json
import pathlib
import re
import time
import urllib.request
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent.parent
# Affine lon/lat alignment fitted from the existing map and Census county boundaries.
SX, OX = 170.84362337, 14885.46487193
SY, OY = -170.85636421, 5672.09215711
def project(x, y):
    return (round(SX*x+OX, 2), round(SY*y+OY, 2))

def bounds(p):
    return min(x for x,y in p), min(y for x,y in p), max(x for x,y in p), max(y for x,y in p)
def overlaps(a,b):
    return a[0]<=b[2] and a[2]>=b[0] and a[1]<=b[3] and a[3]>=b[1]
def inside(p, ring):
    x,y=p; hit=False
    for (a,b),(c,d) in zip(ring, ring[1:]+ring[:1]):
        if (b>y)!=(d>y) and x<(c-a)*(y-b)/(d-b)+a:
            hit=not hit
    return hit
def intersects(a,b):
    if not overlaps(bounds(a),bounds(b)): return False
    if inside(a[0],b) or inside(b[0],a): return True
    def cross(p,q,r): return (q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0])
    for p,q in zip(a,a[1:]+a[:1]):
        for r,s in zip(b,b[1:]+b[:1]):
            if overlaps(bounds([p,q]),bounds([r,s])) and cross(p,q,r)*cross(p,q,s)<=0 and cross(r,s,p)*cross(r,s,q)<=0:
                return True
    return False

def counties():
    html=(ROOT/'coverage-map.html').read_text()
    out=[]
    for d in re.findall(r'<path class="[^"]*" data-fips="[^"]+"[^>]* d="([^"]+)"',html):
        for sub in d.split('M')[1:]:
            ring=[tuple(map(float,p)) for p in re.findall(r'(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)',sub)]
            if len(ring)>2: out.append((bounds(ring),ring))
    if len(out)<100: raise RuntimeError('County map geometry missing')
    return out

def fetch(start,end):
    url='https://mesonet.agron.iastate.edu/geojson/sbw.geojson?'+urllib.parse.urlencode({'sts':start.isoformat(),'ets':end.isoformat(),'states':'GA,FL,AL'})
    for i in range(3):
        try:
            with urllib.request.urlopen(url,timeout=90) as r: data=json.load(r)
            if data.get('type')!='FeatureCollection': raise ValueError('Invalid archive response')
            return data['features']
        except Exception:
            if i==2: raise
            time.sleep(3*(i+1))

def convert(features, year, rings, records):
    for f in features:
        p=f['properties']; kind=p.get('phenomena')
        if kind not in ('TO','SV') or p.get('significance')!='W' or p.get('status')!='NEW': continue
        issued=p.get('issue') or p.get('polygon_begin')
        if not issued or not issued.startswith(str(year)): continue
        key=f"{year}-{p['wfo']}-{kind}-{p['eventid']}"
        geom=f.get('geometry') or {}; coords=geom.get('coordinates') or []
        if geom.get('type')=='Polygon': coords=[coords]
        elif geom.get('type')!='MultiPolygon': continue
        polys=[[ [project(*pt[:2]) for pt in ring] for ring in poly] for poly in coords if poly]
        if not any(intersects(poly[0],ring) for poly in polys if poly for box,ring in rings if overlaps(bounds(poly[0]),box)): continue
        records[key]={'id':key,'type':kind,'office':p['wfo'],'issued':issued,'expires':p.get('expire_utc') or p.get('expire'),'link':p.get('href'),'polygons':polys}
    return records

def save(year, records, complete):
    path=ROOT/'data'/f'warnings-{year}.json'; path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps({'year':year,'source':'Iowa Environmental Mesonet (NWS original issuance polygons)','through':complete,'warnings':sorted(records.values(),key=lambda r:(r['issued'],r['id']))},separators=(',',':'))+'\n')

def main():
    now=dt.datetime.now(dt.timezone.utc); year=now.year
    # Re-fetch beginning of previous month as well, so year rollover catches late archive corrections.
    start=now.replace(day=1,hour=0,minute=0,second=0,microsecond=0)
    prev=(start-dt.timedelta(days=1)).replace(day=1)
    rings=counties()
    for y in sorted({year,prev.year}):
        path=ROOT/'data'/f'warnings-{y}.json'
        previous=json.loads(path.read_text()) if path.exists() else {}
        records={r['id']:r for r in previous.get('warnings',[])}
        begin=max(prev,dt.datetime(y,1,1,tzinfo=dt.timezone.utc))
        end=min(now,dt.datetime(y+1,1,1,tzinfo=dt.timezone.utc))
        if end>begin: convert(fetch(begin,end),y,rings,records)
        save(y,records,end.isoformat())
if __name__=='__main__': main()
