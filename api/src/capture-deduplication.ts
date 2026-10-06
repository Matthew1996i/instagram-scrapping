import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';

const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
function canonical(value:unknown):unknown {
  if(Array.isArray(value))return value.map(canonical).sort((a,b)=>compare(JSON.stringify(a),JSON.stringify(b)));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>key!=='fetchedAt').sort(([a],[b])=>compare(a,b)).map(([key,item])=>[key,canonical(item)]));
  return value;
}
export function captureHash(payload:unknown):string {return createHash('sha256').update(JSON.stringify(canonical(payload))).digest('hex');}

export async function backfillCaptureHashes(client:PoolClient):Promise<number> {
  let merged=0;
  for(;;){
    const rows=(await client.query('SELECT id,kind,source,payload,captured_at,first_captured_at FROM capture_events WHERE content_hash IS NULL LIMIT 100')).rows;
    if(!rows.length)break;
    for(const row of rows){
      const hash=captureHash(row.payload);
      const match=(await client.query('SELECT id FROM capture_events WHERE kind=$1 AND source=$2 AND content_hash=$3',[row.kind,row.source,hash])).rows[0];
      if(!match){await client.query('UPDATE capture_events SET content_hash=$2 WHERE id=$1',[row.id,hash]);continue;}
      await client.query(`UPDATE capture_events SET payload=CASE WHEN captured_at<$2 THEN $3 ELSE payload END,
        captured_at=GREATEST(captured_at,$2),first_captured_at=LEAST(first_captured_at,$4) WHERE id=$1`,[match.id,row.captured_at,JSON.stringify(row.payload),row.first_captured_at]);
      await client.query(`INSERT INTO media_metrics(event_id,shortcode,captured_at,like_count,comment_count,share_count,view_count,play_count,save_count,repost_count,last_seen)
        SELECT $1,shortcode,captured_at,like_count,comment_count,share_count,view_count,play_count,save_count,repost_count,last_seen FROM media_metrics WHERE event_id=$2
        ON CONFLICT(event_id,shortcode) DO UPDATE SET captured_at=LEAST(media_metrics.captured_at,EXCLUDED.captured_at),last_seen=GREATEST(media_metrics.last_seen,EXCLUDED.last_seen)`,[match.id,row.id]);
      await client.query('DELETE FROM media_metrics WHERE event_id=$1',[row.id]);
      await client.query('DELETE FROM capture_events WHERE id=$1',[row.id]);merged++;
    }
  }
  await client.query('ALTER TABLE capture_events ALTER COLUMN content_hash SET NOT NULL; ALTER TABLE capture_events ALTER COLUMN first_captured_at SET NOT NULL');
  return merged;
}
