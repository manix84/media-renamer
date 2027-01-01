import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorker } from './index.mjs';
const key = 'test_private_worker_key_0123456789abcdef';
const env = { MEDIA_RENAMER_WORKER_KEY: key, TMDB_ACCESS_TOKEN: 'tmdb-fixture', TVDB_API_KEY: 'tvdb-fixture', TVDB_SUBSCRIBER_PIN: 'pin-fixture' };
const url = 'https://renamer.example/api/v1/metadata';
const create = (data, auth = key) => new Request(url, { method: 'POST', headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' }, body: JSON.stringify(data) });
const tmdb = (path, params = {}) => ({ provider: 'tmdb', path, params });
const tvdb = (path, params = {}) => ({ provider: 'tvdb', path, params });

test('missing/weak key, wrong key and invalid routes fail closed before upstream', async () => {
  const worker = createWorker(() => { assert.fail('unexpected upstream'); });
  const data = tmdb('/movie/550');
  assert.equal((await worker.fetch(create(data), {})).status, 503);
  assert.equal((await worker.fetch(create(data), {...env, MEDIA_RENAMER_WORKER_KEY: 'weak'})).status, 503);
  assert.equal((await worker.fetch(create(data, 'wrong'), env)).status, 401);
  assert.equal((await worker.fetch(new Request(`${url}?query=private`, {headers: {authorization: `Bearer ${key}`}}), env)).status, 404);
  for (const bad of [tmdb('/account'), tmdb('//evil.example'), tmdb('/movie/1/../../account'), tmdb('/movie/%2e%2e'), tmdb('/movie/1', {api_key:'fake'}), tmdb('/movie/1', {append_to_response:'account',include_image_language:'en,null'}), tmdb('/search/movie', {query:'x',include_adult:'true'}), tvdb('/login'), tvdb('/series/1/episodes/official/eng',{page:'100'}), {provider:'anilist',search:'x',query:'mutation'}, {...data, headers:{authorization:'bad'}}]) {
    assert.equal((await worker.fetch(create(bad), env)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await worker.fetch(new Request(url, {headers:{authorization:`Bearer ${key}`}}), env)).status, 405);
  assert.equal((await worker.fetch(create(tmdb('/search/movie',{query:'x'.repeat(10000),include_adult:'false'})), env)).status, 400);
});

test('status is authenticated and reports presence, never credentials', async () => {
  const worker = createWorker(() => assert.fail('status must not contact providers'));
  const request = new Request('https://renamer.example/api/v1/status', {headers:{authorization:`Bearer ${key}`}});
  assert.deepEqual(await (await worker.fetch(request, env)).json(), {version:1,tmdb:true,tvdb:true,anilist:true});
  assert.deepEqual(await (await worker.fetch(request, {MEDIA_RENAMER_WORKER_KEY:key})).json(), {version:1,tmdb:false,tvdb:false,anilist:true});
});

test('all TMDB read operations use fixed upstream, runtime token, no redirect forwarding', async () => {
  const requests = [];
  const worker = createWorker(async (input, init) => { requests.push([new URL(input), init]); return Response.json({fixture: true}, {headers:{'set-cookie':'do-not-forward','x-private':'do-not-forward'}}); });
  const cases = [tmdb('/search/tv',{query:'Test & Film',include_adult:'false',first_air_date_year:'2000'}),tmdb('/search/movie',{query:'Movie',include_adult:'false',year:'2020'}),tmdb('/find/tt0137523',{external_source:'imdb_id'}),tmdb('/find/550',{external_source:'tvdb_id'}),tmdb('/movie/550',{append_to_response:'external_ids,images,credits',include_image_language:'en,null'}),tmdb('/tv/22',{append_to_response:'external_ids,images',include_image_language:'en,null'}),tmdb('/tv/22/season/0'),tmdb('/movie/550')];
  for (const data of cases) {
    const response = await worker.fetch(create(data),env);
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(), {fixture:true});
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal(response.headers.get('set-cookie'),null);
    assert.equal(response.headers.get('x-private'),null);
    const [u, init] = requests.at(-1);
    assert.equal(u.origin,'https://api.themoviedb.org');
    assert.equal(u.pathname,`/3${data.path}`);
    assert.deepEqual(Object.fromEntries(u.searchParams),data.params);
    assert.equal(init.headers.authorization,'Bearer tmdb-fixture');
    assert.equal(init.redirect,'error');
  }
});

test('TVDB login token stays server-side, warm calls reuse it, revoked token refreshes', async () => {
  let logins = 0;
  const requests = [];
  const worker = createWorker(async (input, init) => {
    const u = new URL(input); requests.push(u.pathname);
    assert.equal(u.origin,'https://api4.thetvdb.com');
    if (u.pathname === '/v4/login') {
      logins++;
      assert.equal(init.method,'POST');
      assert.deepEqual(JSON.parse(init.body),{apikey:'tvdb-fixture',pin:'pin-fixture'});
      return Response.json({data:{token:`fixture-token-${logins}`}});
    }
    if (u.pathname.includes('/episodes/official/eng') && init.headers.authorization === 'Bearer fixture-token-1') return new Response(null,{status:401});
    assert.match(init.headers.authorization,/^Bearer fixture-token-[12]$/);
    return Response.json({data:{name:'Fixture'},links:{next:null}});
  });
  const results = [await worker.fetch(create(tvdb('/search',{query:'Fixture',type:'series',limit:'5',language:'eng'})),env),await worker.fetch(create(tvdb('/series/1/extended')),env)];
  assert.equal(logins,1);
  for (const r of results) { assert.equal(r.status,200); assert.doesNotMatch(await r.text(),/fixture-token|tvdb-fixture|pin-fixture/); }
  assert.equal((await worker.fetch(create(tvdb('/series/1/episodes/official/eng',{page:'0'})),env)).status,200);
  assert.equal(logins,2);
  assert.equal((await worker.fetch(create(tvdb('/series/1/translations/eng')),env)).status,200);
  assert.equal(logins,2);
  assert.ok(requests.includes('/v4/search'));
});

test('a second cold TVDB request can complete without waiting on the first login', async () => {
  let logins = 0;
  let rejectInitialLogin;
  let started;
  const firstStarted = new Promise(resolve => { started = resolve; });
  const worker = createWorker(async (input, init) => {
    if (new URL(input).pathname === '/v4/login') {
      if (++logins === 1) {
        started();
        return new Promise((_resolve, reject) => { rejectInitialLogin = reject; });
      }
      return Response.json({data:{token:'surviving-token'}});
    }
    assert.equal(init.headers.authorization,'Bearer surviving-token');
    return Response.json({data:{name:'Fixture'}});
  });
  const first = worker.fetch(create(tvdb('/series/1/extended')),env);
  await firstStarted;
  try {
    const second = await Promise.race([
      worker.fetch(create(tvdb('/series/2/extended')),env),
      new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error('Second request blocked by first login')), 500); timer.unref(); }),
    ]);
    assert.equal(second.status,200);
    assert.equal(logins,2);
  } finally { rejectInitialLogin(new Error('Originating request canceled')); }
  assert.equal((await first).status,502);
  assert.equal((await worker.fetch(create(tvdb('/series/3/extended')),env)).status,200);
  assert.equal(logins,2);
});

test('AniList uses one fixed search query; no arbitrary GraphQL or provider credentials', async () => {
  const worker = createWorker(async (input, init) => {
    assert.equal(input,'https://graphql.anilist.co');
    assert.equal(init.method,'POST');
    assert.equal(init.headers.authorization,undefined);
    assert.deepEqual(JSON.parse(init.body).variables,{search:'Test anime'});
    assert.match(JSON.parse(init.body).query,/query \(\$search: String\).*type: ANIME/);
    return Response.json({data:{Media:{title:{english:'Test anime'},synonyms:[]}}});
  });
  assert.equal((await worker.fetch(create({provider:'anilist',search:'Test anime'}),env)).status,200);
});

test('provider failure and credentials absent are sanitized; 404/429 semantics preserved', async () => {
  const data = tmdb('/movie/550');
  assert.equal((await createWorker(() => assert.fail('must not contact upstream')).fetch(create(data),{MEDIA_RENAMER_WORKER_KEY:key})).status,503);
  for (const status of [404,429,401,403,500]) {
    const worker = createWorker(async () => Response.json({message:'private upstream error and token'},{status}));
    const response = await worker.fetch(create(data),env);
    assert.equal(response.status,[404,429].includes(status)?status:502);
    assert.doesNotMatch(await response.text(),/private upstream/);
  }
  assert.equal((await createWorker(async()=>{throw new Error('secret')}).fetch(create(data),env)).status,502);
  assert.equal((await createWorker(async()=>new Response('not JSON')).fetch(create(data),env)).status,502);
});
