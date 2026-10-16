import test from 'node:test';
import assert from 'node:assert/strict';
import { grantedPages, type FacebookRead } from '../src/facebook-page-access';
test('resolves only Page targets granted for both required scopes', async () => {
  const paths: string[] = [];
  const read: FacebookRead = async <Result>(path: string) => {
    paths.push(path);
    return (path === 'debug_token' ? { data: { app_id: '123', is_valid: true, type: 'USER', granular_scopes: [
      { scope: 'pages_show_list', target_ids: ['44', '55'] }, { scope: 'pages_read_engagement', target_ids: ['44', '66'] },
      { scope: 'instagram_basic', target_ids: ['999'] },
    ] } } : { id: path, instagram_business_account: { id: '77', username: 'mine' } }) as Result;
  };
  assert.equal((await grantedPages(read, 'token', '123', 'secret'))[0].id, '44');
  assert.deepEqual(paths, ['debug_token', '44']);
});
test('rejects invalid or foreign-app credentials before reading any Page', async () => {
  for (const data of [{ is_valid: false, app_id: '123' }, { is_valid: true, app_id: 'other' }]) {
    const read: FacebookRead = async <Result>(path: string) => { assert.equal(path, 'debug_token'); return { data } as Result; };
    await assert.rejects(grantedPages(read, 'token', '123', 'secret'), /não pertence/);
  }
});
