import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowedUrl, selectPublicPosts, refresh, serve } from './worker.mjs';

const now = Date.parse('2026-12-12T17:00:00.000Z');
const sample = { id:'123_1', from:{id:'123'}, is_published:true, is_hidden:false, privacy:{value:'EVERYONE'},
  message:'Fixture only <b>text</b>', created_time:'2026-12-12T16:00:00.000Z',
  permalink_url:'https://www.facebook.com/Stormchasingemt/posts/pfbid123?extra=1&extra2=2',
  full_picture:'https://scontent.example.fbcdn.net/image.jpg?sig=fixture' };
const build = () => {
  const kv = new Map();
  return { FB_PAGE_ID:'123', FB_GRAPH_VERSION:'v27.0', FB_PAGE_ACCESS_TOKEN:'test-only-token',
    FB_PUBLIC_PAGE_VERIFIED:'yes', SITE_ORIGINS:'https://twister31634.github.io',
    FEED:{ get: async k => JSON.parse(kv.get(k) ?? 'null'), put: async (k,v)=>kv.set(k,v), delete:async k=>kv.delete(k) } };
};
const req = (origin = 'https://twister31634.github.io', path = '/facebook-updates', method = 'GET') =>
  new Request('https://example.workers.dev' + path, {method, headers: { Origin: origin }});
const meta = (...data) => async () => Response.json({data, paging:{next:'do not expose'}});
test('separates the Page, published flag, public visibility, hidden state and targeting', () => {
  for (const overrides of [{from:{id:'999'}},{id:'999_1'},{is_published:false},{is_hidden:true},
     {is_hidden:undefined},{privacy:undefined},{privacy:{value:'CUSTOM'}},{privacy:{value:'EVERYONE',deny:'x'}},
     {targeting:{countries:['US']}}]) assert.equal(selectPublicPosts([{...sample,...overrides}], '123', now).length,0);
  assert.equal(selectPublicPosts([sample,sample],'123',now).length,1);
});
test('URL trust boundaries and tracking stripping', () => {
  for (const bad of ['javascript:alert(1)','https://www.facebook.com.evil.test/example/posts/1',
    'https://u:p@www.facebook.com/example/posts/1','https://www.facebook.com/l.php?u=https://evil.test'])
    assert.equal(allowedUrl(bad,'post'),null);
  assert.equal(allowedUrl(sample.permalink_url,'post'),'https://www.facebook.com/Stormchasingemt/posts/pfbid123');
  assert.equal(allowedUrl('https://evil.test/image.jpg','image'),null);
});
test('unconfigured cannot read Fetch or serve a cached snapshot', async () => {
  const env = build();
  env.FB_PUBLIC_PAGE_VERIFIED = 'no';
  assert.equal(await refresh(env, () => assert.fail('must not fetch'), now),'not_configured');
  assert.equal((await serve(req(),env,now)).status,503);
});
test('uses only the published posts GET, no secret/material leakage; enforces age states', async () => {
  const env = build();
  assert.equal(await refresh(env, async (url,init) => {
    assert.equal(url.origin, 'https://graph.facebook.com');
    assert.match(url.pathname,/\/123\/published_posts$/);
    assert.equal(url.searchParams.has('access_token'),false);
    assert.equal(init.headers.Authorization,'Bearer test-only-token');
    return meta(sample)();
  },now),'updated');
  const fresh = await serve(req(),env,now);
  assert.equal(fresh.headers.get('Access-Control-Allow-Origin'),'https://twister31634.github.io');
  const data = await fresh.json();
  assert.equal(data.state,'fresh');
  assert.deepEqual(Object.keys(data.posts[0]).sort(), ['image','link','text','time']);
  assert.equal((await (await serve(req(),env,now+900_000)).json()).state,'stale');
  assert.equal((await serve(req(),env,now+3600_000)).status,503);
});
test('explicit permissions failure clears cached content; outage does not', async () => {
  const env = build();
  await refresh(env,meta(sample),now);
  await refresh(env,async()=>new Response(null,{status:503}),now);
  assert.equal((await serve(req(),env,now)).status,200);
  await refresh(env,async()=>new Response(null,{status:403}),now);
  assert.equal((await serve(req(),env,now)).status,503);
});
test('distinguishes empty from unavailable; keeps read-only endpoint and rejects other origins', async () => {
  const env = build();
  await refresh(env,meta({...sample, is_hidden:true}),now);
  assert.equal((await (await serve(req(),env,now)).json()).state,'empty');
  assert.equal((await serve(req('https://evil.test'),env,now)).status,403);
  assert.equal((await serve(req(undefined,'/admin'),env,now)).status,404);
  assert.equal((await serve(req(undefined,'/facebook-updates','POST'),env,now)).status,405);
});
