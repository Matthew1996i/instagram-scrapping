import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Point = [number, number];
type Country = {code:string;name:string;geometry:{type:'Polygon'|'MultiPolygon';coordinates:Point[][]|Point[][][]}};
const countries:Country[]=JSON.parse(readFileSync(resolve(__dirname,'../resources/countries.json'),'utf8'));
export const countryCatalog=[...new Map(countries.map(c=>[c.code,{code:c.code,name:c.name}])).values()];
const codes=new Set(countryCatalog.map(c=>c.code));
const polygons=countries.flatMap(c=>(c.geometry.type==='Polygon'?[c.geometry.coordinates as Point[][]]:c.geometry.coordinates as Point[][][]).map(rings=>{
  const outer=rings[0];return {code:c.code,rings,minX:Math.min(...outer.map(p=>p[0])),maxX:Math.max(...outer.map(p=>p[0])),minY:Math.min(...outer.map(p=>p[1])),maxY:Math.max(...outer.map(p=>p[1]))};
}));
function inside(point:Point,ring:Point[]):boolean {
  let result=false;const [x,y]=point;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [xi,yi]=ring[i], [xj,yj]=ring[j];
    if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)result=!result;
  }
  return result;
}
export function locateCountry(latitude:unknown,longitude:unknown,explicit?:unknown) {
  const reported=typeof explicit==='string'&&codes.has(explicit.toUpperCase())?explicit.toUpperCase():null;
  let coordinateCountry:string|null=null;
  if(typeof latitude==='number'&&Number.isFinite(latitude)&&latitude>=-90&&latitude<=90&&typeof longitude==='number'&&Number.isFinite(longitude)&&longitude>=-180&&longitude<=180){
    const matches=new Set(polygons.filter(p=>longitude>=p.minX&&longitude<=p.maxX&&latitude>=p.minY&&latitude<=p.maxY&&inside([longitude,latitude],p.rings[0])&&!p.rings.slice(1).some(r=>inside([longitude,latitude],r))).map(p=>p.code));
    if(matches.size===1)coordinateCountry=[...matches][0];
  }
  if(reported&&coordinateCountry&&reported!==coordinateCountry)return {countryCode:null,countrySource:'unconfirmed' as const};
  return {countryCode:reported||coordinateCountry,countrySource:reported?'instagram' as const:coordinateCountry?'coordinates' as const:'unconfirmed' as const};
}

export const GEOGRAPHY_SCHEMA=`
CREATE TABLE IF NOT EXISTS countries(code text PRIMARY KEY,name text NOT NULL,allow_collection boolean NOT NULL);
INSERT INTO countries(code,name,allow_collection)
 SELECT c.code,c.name,c.code IN ('BR','US') FROM jsonb_to_recordset('${JSON.stringify(countryCatalog).replaceAll("'","''")}') AS c(code text,name text)
 ON CONFLICT(code) DO NOTHING;
CREATE TABLE IF NOT EXISTS geographic_settings(id boolean PRIMARY KEY DEFAULT true CHECK(id),enabled boolean NOT NULL DEFAULT true,
 collect_unconfirmed boolean NOT NULL DEFAULT true,applies_from timestamptz NOT NULL DEFAULT now());
INSERT INTO geographic_settings(id) VALUES(true) ON CONFLICT DO NOTHING;
ALTER TABLE locations ADD COLUMN IF NOT EXISTS url text GENERATED ALWAYS AS ('https://www.instagram.com/explore/locations/'||id||'/') STORED;
ALTER TABLE locations ADD COLUMN IF NOT EXISTS country_code text REFERENCES countries(code);
ALTER TABLE locations ADD COLUMN IF NOT EXISTS country_source text NOT NULL DEFAULT 'unconfirmed';
ALTER TABLE captured_posts ADD COLUMN IF NOT EXISTS geographic_status text NOT NULL DEFAULT 'legacy'
 CHECK(geographic_status IN ('legacy','pending','allowed','excluded','unconfirmed'));
ALTER TABLE captured_posts ALTER COLUMN geographic_status SET DEFAULT 'pending';
ALTER TABLE captured_posts ADD COLUMN IF NOT EXISTS country_code text REFERENCES countries(code);
ALTER TABLE captured_posts ADD COLUMN IF NOT EXISTS geographic_reason text;
ALTER TABLE captured_posts ADD COLUMN IF NOT EXISTS geography_checked_at timestamptz;
`;
