import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractMedia, parseAccount, parseComments, parseMedia } from '../src/engagement-parser';
import { normalizeTerm } from '../src/capture-projection';

test('keeps zero distinct from unavailable metrics and extracts normalized content only', () => {
  const media=parseMedia({code:'ABC',pk:'9007199254740995',media_type:8,caption:{text:'New #Design from @Creator'},
    user:{pk:'22',username:'Creator',full_name:'Creator',is_verified:true},like_count:0,comment_count:8,
    media_repost_count:2,ig_play_count:4356,
    carousel_media:[{pk:'1',media_type:1,image_versions2:{candidates:[{url:'https://example.invalid/photo.jpg',width:100,height:200}]}},
      {pk:'2',media_type:2,video_versions:[{url:'https://example.invalid/video.mp4'}],video_duration:12}],
    csrftoken:'do-not-store',sessionid:'do-not-store'});
  assert.equal(media?.metrics?.likeCount,0);assert.equal(media?.metrics?.shareCount,null);
  assert.equal(media?.metrics?.repostCount,2);assert.equal(media?.metrics?.playCount,4356);
  assert.equal(media?.owner?.instagramId,'22');assert.equal(media?.mediaId,'9007199254740995');
  assert.equal(media?.owner?.url,'https://www.instagram.com/creator/');
  assert.deepEqual(media?.hashtags,['design']);assert.deepEqual(media?.mentions,['creator']);
  assert.equal(media?.assets?.length,2);assert.equal(media?.assets?.[1].type,'video');
  assert.ok(!JSON.stringify(media).includes('do-not-store'));
});

test('extracts comments and replies with author IDs and does not invent hidden like counts', () => {
  const comments=parseComments([{pk:'1',text:'A',user:{pk:'2',username:'commenter'},child_comment_count:1,
    preview_child_comments:[{pk:'3',text:'Reply',comment_like_count:0,user:{pk:'4',username:'reply_user'}}]},
    {pk:'1',text:'A',user:{pk:'2',username:'commenter'}}, {pk:'3',text:'Reply'}], 'ABC');
  assert.equal(comments.length,2);assert.equal(comments.find(c=>c.id==='3')?.parentId,'1');
  assert.equal(comments.find(c=>c.id==='1')?.likeCount,null);assert.equal(comments.find(c=>c.id==='3')?.likeCount,0);
  assert.equal(comments.find(c=>c.id==='1')?.replyCount,1);
  assert.equal(comments.find(c=>c.id==='3')?.author?.url,'https://www.instagram.com/reply_user/');
  assert.equal(comments.find(c=>c.id==='1')?.url,'https://www.instagram.com/p/ABC/c/1/');
  assert.equal(comments.find(c=>c.id==='3')?.url,'https://www.instagram.com/p/ABC/c/1/r/3/');
  assert.equal(comments.find(c=>c.id==='3')?.postUrl,'https://www.instagram.com/p/ABC/');
  assert.equal(comments.find(c=>c.id==='3')?.profileUrl,'https://www.instagram.com/reply_user/');
  assert.equal(parseAccount({username:'user',pk:9007199254740996})?.instagramId,null);
});

test('scopes nested media to the requested shortcode and rejects unsafe URLs', () => {
  const result=extractMedia({data:{items:[{code:'AAA',image_versions2:{candidates:[{url:'javascript:alert(1)'}]}},
    {code:'BBB',like_count:5}]}},'AAA');
  assert.equal(result.length,1);assert.equal(result[0].imageUrl,null);
  assert.equal(normalizeTerm('  Ｄｅｓｉｇｎ   DIGITAL '),'design digital');
});

test('does not turn API error codes into captured publications', () => {
  assert.deepEqual(extractMedia({status:'fail',error:{code:'rate_limited',message:'Unavailable'}}),[]);
});
