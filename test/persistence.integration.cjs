// Runs inside the API image against the Compose PostgreSQL and Redis services.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs/promises');
const path=require('node:path');
const root=process.env.APP_ROOT||'/app';
const {Pool}=require(path.join(root,'node_modules/pg'));
const {Queue}=require(path.join(root,'node_modules/bullmq'));
require(path.join(root,'node_modules/reflect-metadata'));
const {DatabaseService}=require(path.join(root,'dist/database.service'));
const {QueueService}=require(path.join(root,'dist/queue.service'));
const {MonitoringService}=require(path.join(root,'dist/monitoring.service'));
const {RELATIONAL_SCHEMA}=require(path.join(root,'dist/relational-schema'));
const {parseMedia,parseComments,parseAccount}=require(path.join(root,'dist/engagement-parser'));
const {InstagramService}=require(path.join(root,'dist/instagram.service'));
const {backfillCaptureHashes}=require(path.join(root,'dist/capture-deduplication'));

test('relational projections, durable journal, Redis recovery and additive monitors', {timeout:60000}, async()=>{
 const name='instagram_test_'+randomUUID().replaceAll('-','');
 const admin=new Pool({host:process.env.POSTGRES_HOST,port:Number(process.env.POSTGRES_PORT),user:process.env.POSTGRES_USER,password:process.env.POSTGRES_PASSWORD,database:process.env.POSTGRES_DB});
 const temp=await fs.mkdtemp('/tmp/instagram-persistence-');
 process.env.POSTGRES_DB=name;process.env.DATA_FILE=path.join(temp,'no-legacy.json');process.env.CAPTURE_SPOOL_DIR=path.join(temp,'spool');
 process.env.QUEUE_NAME='test-'+randomUUID();process.env.MONITOR_PROFILES='';process.env.MONITOR_FEED='true';process.env.COLLECTION_JOB_INTERVAL_MS='20';
 let db;let worker;
 const coverage={status:'complete',collected:1,nextCursor:null,reason:null};
 const sample=code=>parseMedia({code,pk:'123456789',media_type:1,caption:{text:'Design digital #design @colleague'},
  user:{pk:'10',username:'author'},like_count:0,comment_count:2,location:{pk:'9',name:'Fixture'},
  image_versions2:{candidates:[{url:'https://example.invalid/image.jpg',width:10,height:20}]}});
 const comments=parseComments([{pk:'comment-1',text:'Parent',user:{pk:'20',username:'reader'},comment_like_count:0,child_comment_count:1,
  preview_child_comments:[{pk:'comment-2',text:'Reply',user:{pk:'10',username:'author'},comment_like_count:1}]}]);
 const fake={sessionStatus:()=>({state:'authenticated'}),
  feed:async()=>{const links=[{shortcode:'FEEDFIXTURE',type:'post',url:'https://www.instagram.com/p/FEEDFIXTURE/'}];await db.saveFeed(links);return{links};},
  profile:async username=>({username,links:[]}),
  analyze:async code=>{const m=sample(code);await db.saveMedia(m);return{media:m};},
  comments:async code=>{await db.saveComments(code,comments);return{comments};},
  likes:async code=>({shortcode:code,users:[]})};
 async function completed(q,id){for(let i=0;i<100;i++){const job=await q.get(id);if(job.state==='completed')return job;if(job.state==='failed')throw Error(job.last_error);await new Promise(r=>setTimeout(r,100));}throw Error('job_timeout');}
 try{
  await admin.query(`CREATE DATABASE "${name}"`);
  db=new DatabaseService();await db.onModuleInit();
  // Simulate existing rows from before profile URLs were added.
  await db.query('ALTER TABLE accounts DROP COLUMN url; ALTER TABLE monitored_accounts DROP COLUMN url');
  await db.query("INSERT INTO accounts(id,username) VALUES('legacy','Legacy.Profile')");
  await db.query("INSERT INTO monitored_accounts(id,username,account_id,enabled,interval_seconds,item_limit) VALUES($1,'Legacy.Profile','legacy',false,3600,5)",[randomUUID()]);
  await db.query(RELATIONAL_SCHEMA);await db.query(RELATIONAL_SCHEMA);
  assert.equal((await db.query("SELECT url FROM accounts WHERE id='legacy'")).rows[0].url,'https://www.instagram.com/legacy.profile/');
  assert.equal((await db.query("SELECT url FROM monitored_accounts WHERE username='Legacy.Profile'")).rows[0].url,'https://www.instagram.com/legacy.profile/');
  await db.query("UPDATE accounts SET username='renamed.profile' WHERE id='legacy'");
  assert.equal((await db.query("SELECT url FROM accounts WHERE id='legacy'")).rows[0].url,'https://www.instagram.com/renamed.profile/');
  const monitors=new MonitoringService(db,new QueueService(db,fake));
  const term=await monitors.saveTerm({term:'DESIGN   DIGITAL'});
  const media=sample('FIXTURE');await db.saveMedia(media);await db.saveMedia({...media,fetchedAt:new Date().toISOString()});
  await db.saveComments('FIXTURE',comments,{shortcode:'FIXTURE',comments,coverage,repliesCoverage:coverage,partial:false});
  await db.saveComments('FIXTURE',comments);
  await db.saveLikes({shortcode:'FIXTURE',users:[parseAccount({pk:'20',username:'reader'})],coverage,partial:false});
  let saved=await db.mediaSnapshot('FIXTURE');
  assert.equal(saved.author.instagram_id,'10');assert.equal(saved.comments.length,2);assert.equal(saved.comments[1].parent_id,'comment-1');
  assert.equal(saved.author.url,'https://www.instagram.com/author/');
  assert.equal(saved.comments[0].author.url,'https://www.instagram.com/reader/');
  assert.equal(saved.likes[0].url,'https://www.instagram.com/reader/');
  assert.equal(saved.comments[0].url,'https://www.instagram.com/p/FIXTURE/c/comment-1/');
  assert.equal(saved.comments[1].url,'https://www.instagram.com/p/FIXTURE/c/comment-1/r/comment-2/');
  assert.equal(saved.comments[0].post_url,'https://www.instagram.com/p/FIXTURE/');
  assert.equal(saved.comments[0].profile_url,'https://www.instagram.com/reader/');
  await db.query('ALTER TABLE comments DROP COLUMN url, DROP COLUMN post_url, DROP COLUMN profile_url');
  await db.query(RELATIONAL_SCHEMA);
  assert.deepEqual((await db.mediaSnapshot('FIXTURE')).comments.map(c=>[c.url,c.post_url,c.profile_url]),saved.comments.map(c=>[c.url,c.post_url,c.profile_url]));
  assert.equal(saved.likes[0].instagram_id,'20');assert.equal(saved.assets.length,1);assert.equal(saved.location.id,'9');
  assert.equal(saved.metrics.likeCount,0);assert.equal(saved.metrics.shareCount,null);assert.equal(saved.metricsHistory.length,1);
  assert.equal((await db.query("SELECT count(*)::integer AS n FROM capture_events WHERE kind='media' AND source='media:FIXTURE'")).rows[0].n,1);
  await db.query("INSERT INTO accounts(id,username) VALUES('username:reader','reader')");
  await db.query("UPDATE comments SET author_id='username:reader' WHERE id='comment-1'");
  await db.query("INSERT INTO post_likes(shortcode,account_id,first_seen,last_seen) VALUES('FIXTURE','username:reader',now(),now())");
  await db.saveLikes({shortcode:'FIXTURE',users:[parseAccount({pk:'20',username:'reader'})],coverage,partial:false});
  assert.equal((await db.query("SELECT count(*)::integer AS n FROM accounts WHERE username='reader'")).rows[0].n,1);
  assert.equal((await db.mediaSnapshot('FIXTURE')).likes.length,1);
  assert.equal((await db.mediaSnapshot('FIXTURE')).comments[0].author.instagram_id,'20');
  assert.equal(saved.terms[0].id,term.id);
  await assert.rejects(db.query(`INSERT INTO comments(id,shortcode,username,text) VALUES('orphan','MISSING','nobody','test')`));
  const fks=await db.query(`SELECT count(*)::integer AS n FROM pg_constraint WHERE contype='f' AND connamespace='public'::regnamespace`);
  assert.ok(fks.rows[0].n>=20);
  await db.onModuleDestroy();await db.onApplicationShutdown();
  await assert.rejects(db.saveMedia(sample('RECOVERED')));
  assert.ok((await fs.readdir(process.env.CAPTURE_SPOOL_DIR)).some(f=>f.endsWith('.json')));
  db=new DatabaseService();await db.onModuleInit();
  assert.ok(await db.mediaSnapshot('RECOVERED'));assert.equal((await fs.readdir(process.env.CAPTURE_SPOOL_DIR)).filter(f=>f.endsWith('.json')).length,0);
  const producer=new QueueService(db,fake);
  const accepted=await producer.enqueue('feed','', '5');assert.equal((await producer.enqueue('feed','','5')).id,accepted.id);
  // No Redis connection was required to accept the request. A new worker resumes it.
  worker=new QueueService(db,fake);worker.onApplicationBootstrap();await completed(worker,accepted.id);
  await worker.dispatch();
  for(let i=0;i<100&&!(await db.mediaSnapshot('FEEDFIXTURE'))?.media_id;i++)await new Promise(r=>setTimeout(r,100));
  assert.equal((await db.mediaSnapshot('FEEDFIXTURE')).author.instagram_id,'10');
  await worker.onModuleDestroy();worker=undefined;
  const waiting=await producer.enqueue('comments','FIXTURE','5');
  const redis=new Queue(process.env.QUEUE_NAME,{connection:{host:process.env.REDIS_HOST,port:Number(process.env.REDIS_PORT)}});
  await redis.add('collect',{id:waiting.id},{jobId:waiting.id});
  await redis.obliterate({force:true});await redis.close();
  worker=new QueueService(db,fake);worker.onApplicationBootstrap();await completed(worker,waiting.id);
  await worker.onModuleDestroy();worker=undefined;
  const monitorService=new MonitoringService(db,producer);
  const accountMonitor=await monitorService.saveAccount({username:'fixture_account',limit:5});
  assert.equal(accountMonitor.url,'https://www.instagram.com/fixture_account/');
  assert.ok(accountMonitor.account_id);
  assert.equal((await monitorService.accounts()).find(a=>a.id===accountMonitor.id).url,accountMonitor.url);
  const profileLink={shortcode:'PROFILEFIXTURE',type:'post',url:'https://www.instagram.com/p/PROFILEFIXTURE/'};
  const searchLink={shortcode:'SEARCHFIXTURE',type:'post',url:'https://www.instagram.com/p/SEARCHFIXTURE/'};
  await db.captureLinks([profileLink],'profile:fixture_account');
  await db.captureLinks([searchLink],`term:${term.id}`);
  const profileOrigin=(await db.mediaSnapshot('PROFILEFIXTURE')).sources[0];
  assert.equal(profileOrigin.source_type,'profile');assert.equal(profileOrigin.monitor_account_id,accountMonitor.id);
  assert.equal(profileOrigin.profile_account_id,accountMonitor.account_id);assert.equal(profileOrigin.profile_url,accountMonitor.url);
  const searchSnapshot=await db.mediaSnapshot('SEARCHFIXTURE');
  assert.equal(searchSnapshot.sources[0].source_type,'term');assert.equal(searchSnapshot.sources[0].term_id,term.id);
  assert.equal(searchSnapshot.sources[0].term,'DESIGN   DIGITAL');assert.ok(searchSnapshot.sources[0].term_url.startsWith('https://www.instagram.com/'));
  assert.equal(searchSnapshot.terms[0].matched_by_search,true);assert.equal(searchSnapshot.terms[0].matched_by_caption,false);
  await db.captureLinks([{shortcode:'FIXTURE',type:'post',url:'https://www.instagram.com/p/FIXTURE/'}],'profile:fixture_account');
  await db.captureLinks([{shortcode:'FIXTURE',type:'post',url:'https://www.instagram.com/p/FIXTURE/'}],`term:${term.id}`);
  const page1=await monitorService.monitorComments('profile',accountMonitor.id,'1');
  assert.equal(page1.items.length,1);assert.equal(page1.nextOffset,1);assert.ok(page1.items[0].comment_url);assert.ok(page1.items[0].author_url);assert.ok(page1.items[0].post_url);
  const page2=await monitorService.monitorComments('profile',accountMonitor.id,'1','1');
  assert.notEqual(page1.items[0].id,page2.items[0].id);assert.equal(page2.nextOffset,null);
  assert.equal((await monitorService.monitorComments('term',term.id)).items.length,2);
  assert.equal((await monitorService.accountPosts(accountMonitor.id)).length,2);
  await assert.rejects(db.query("INSERT INTO post_sources(shortcode,source,first_seen,last_seen) VALUES('FIXTURE','term:missing',now(),now())"));
  await monitorService.saveFeed({enabled:true,limit:5});await monitorService.schedule();
  const queued=await db.query("SELECT kind FROM collection_jobs WHERE state='queued'");
  assert.ok(queued.rows.some(j=>j.kind==='feed'));assert.ok(queued.rows.some(j=>j.kind==='profile'));
  assert.ok(queued.rows.some(j=>j.kind==='term'));
  const termResults=await monitorService.termPosts(term.id);
  assert.equal(termResults.length,4);
  assert.deepEqual(termResults.find(p=>p.shortcode==='SEARCHFIXTURE').match_types,['search']);
  const hashtag=await monitorService.saveHashtag({hashtag:'design'});
  assert.equal(hashtag.search_type,'hashtag');assert.equal(hashtag.url,'https://www.instagram.com/explore/tags/design/');
  assert.equal((await monitorService.monitorComments('term',hashtag.id)).items.length,2);
  const geo=code=>parseMedia({code,media_type:1,caption:{text:'Country fixture'},user:{pk:'900',username:'geo_author'},location:{pk:'location-'+code,name:code,country_code:code==='GEOINDIA'?'IN':code==='GEOBRAZIL'?'BR':code==='GEOUSA'?'US':undefined}});
  for(const code of ['GEOINDIA','GEOBRAZIL','GEOUSA','GEOUNKNOWN'])await db.saveMedia(geo(code));
  assert.equal((await db.geography('GEOINDIA')).status,'excluded');
  assert.equal((await db.geography('GEOBRAZIL')).status,'allowed');assert.equal((await db.geography('GEOUSA')).status,'allowed');
  assert.equal((await db.geography('GEOUNKNOWN')).status,'unconfirmed');
  assert.deepEqual(await db.visibleLinks([{shortcode:'GEOINDIA'},{shortcode:'GEOBRAZIL'},{shortcode:'GEOUNKNOWN'}]),[{shortcode:'GEOBRAZIL'},{shortcode:'GEOUNKNOWN'}]);
  await db.query("UPDATE captured_posts SET first_seen=(SELECT applies_from-interval '1 day' FROM geographic_settings) WHERE shortcode='GEOINDIA'");
  await db.saveMedia(geo('GEOINDIA'));assert.equal((await db.geography('GEOINDIA')).status,'legacy');
  // Excluded posts must not request any comments or likers from Instagram.
  await db.query("UPDATE captured_posts SET first_seen=now()+interval '1 minute' WHERE shortcode='GEOINDIA'");
  await db.saveMedia(geo('GEOINDIA'));
  const scraper=new InstagramService(db);
  assert.equal((await scraper.collectComments(null,undefined,'GEOINDIA',1000)).comments.length,0);
  assert.equal((await scraper.collectLikes(null,undefined,'GEOINDIA',1000,null)).users.length,0);
  // Legacy duplicate capture payloads can be arrays; pg must receive JSON, not SQL arrays.
  const migration=await db.pool.connect();
  try {
    await migration.query('ALTER TABLE capture_events ALTER COLUMN content_hash DROP NOT NULL');
    const legacy=[{shortcode:'FIXTURE',type:'post',url:'https://www.instagram.com/p/FIXTURE/'}];
    for(let i=0;i<2;i++)await migration.query("INSERT INTO capture_events(id,kind,source,captured_at,first_captured_at,payload) VALUES($1,'links','legacy-array',now(),now(),$2)",[randomUUID(),JSON.stringify(legacy)]);
    assert.equal(await backfillCaptureHashes(migration),1);
    assert.equal((await migration.query("SELECT count(*)::int AS n FROM capture_events WHERE source='legacy-array'")).rows[0].n,1);
  } finally {migration.release();}
  const cleanup=new Queue(process.env.QUEUE_NAME,{connection:{host:process.env.REDIS_HOST,port:Number(process.env.REDIS_PORT)}});
  await cleanup.obliterate({force:true});await cleanup.close();
 }finally{
  if(worker)await worker.onModuleDestroy();if(db){await db.onModuleDestroy().catch(()=>{});await db.onApplicationShutdown().catch(()=>{});}
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);await admin.end();await fs.rm(temp,{recursive:true,force:true});
 }
});
