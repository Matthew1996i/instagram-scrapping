import {test} from 'node:test';
import assert from 'node:assert/strict';
import {captureHash} from '../src/capture-deduplication';
test('deduplicates identical observations despite timestamps, object order and response ordering',()=>{
  assert.equal(captureHash({fetchedAt:'old',users:[{id:'2',name:'B'},{id:'1',name:'A'}]}),captureHash({users:[{name:'A',id:'1'},{name:'B',id:'2'}],fetchedAt:'new'}));
  assert.notEqual(captureHash({shortcode:'ABC',likeCount:2}),captureHash({shortcode:'ABC',likeCount:3}));
  assert.notEqual(captureHash({id:'1',createdAt:'old'}),captureHash({id:'1',createdAt:'new'}));
});
