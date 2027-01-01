// Private, read-only metadata relay. No media files, persistent state, or caller-supplied origins.
const TMDB = 'https://api.themoviedb.org/3';
const TVDB = 'https://api4.thetvdb.com/v4';
const ANILIST = 'https://graphql.anilist.co';
const ANIME_QUERY = 'query ($search: String) { Media(search: $search, type: ANIME) { title { romaji english native } synonyms } }';
const KEY = /^[A-Za-z0-9_-]{32,128}$/;
const ID = '[1-9][0-9]{0,11}';
const MAX_REQUEST = 4096;
const MAX_RESPONSE = 8 * 1024 * 1024;
const json = (value, status = 200) => Response.json(value, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
const error = (status, message) => json({ error: message }, status);
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => object(value) && Object.keys(value).every((key) => keys.includes(key));
const title = (value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 200 && !/[\x00-\x1f\x7f]/.test(value);
const lang = (value) => typeof value === 'string' && /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(value);
const year = (value) => typeof value === 'string' && /^\d{4}$/.test(value);
const page = (value) => typeof value === 'string' && /^(?:[0-9]|[1-9][0-9])$/.test(value);
const match = (path, pattern) => new RegExp(`^${pattern}$`).test(path);

function queryFor(provider, path, params) {
  if (!object(params)) return null;
  let permitted;
  if (provider === 'tmdb') {
    if (path === '/search/tv' || path === '/search/movie') {
      const yearKey = path === '/search/tv' ? 'first_air_date_year' : 'year';
      if (!title(params.query) || params.include_adult !== 'false' || (params[yearKey] !== undefined && !year(params[yearKey]))) return null;
      permitted = ['query', 'include_adult', yearKey];
    } else if (match(path, `/find/(?:tt[0-9]{1,12}|${ID})`)) {
      if (params.external_source !== (path.startsWith('/find/tt') ? 'imdb_id' : 'tvdb_id')) return null;
      permitted = ['external_source'];
    } else if (match(path, `/(?:movie|tv)/${ID}`)) {
      if (Object.keys(params).length && (!['external_ids,images','external_ids,images,credits'].includes(params.append_to_response) || params.include_image_language !== 'en,null')) return null;
      permitted = ['append_to_response', 'include_image_language'];
    } else if (match(path, `/tv/${ID}/season/(?:0|[1-9][0-9]{0,2})`)) permitted = [];
  } else if (provider === 'tvdb') {
    if (path === '/search') {
      if (!title(params.query) || params.type !== 'series' || params.limit !== '5' || !lang(params.language)) return null;
      permitted = ['query', 'type', 'limit', 'language'];
    } else if (match(path, `/series/${ID}/extended`) || match(path, `/series/${ID}/translations/[a-z]{2,3}(?:-[A-Za-z]{2,4})?`)) permitted = [];
    else if (match(path, `/series/${ID}/episodes/official/[a-z]{2,3}(?:-[A-Za-z]{2,4})?`)) {
      if (!page(params.page)) return null;
      permitted = ['page'];
    }
  }
  if (!permitted || !exact(params, permitted) || Object.values(params).some((v) => typeof v !== 'string')) return null;
  return new URLSearchParams(params);
}

async function limitedBody(body, max) {
  if (!body) return '';
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0, text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > max) throw new Error('Body too large');
      text += decoder.decode(value, { stream: true });
    }
  } catch (reason) {
    await reader.cancel().catch(() => {});
    throw reason;
  } finally { reader.releaseLock(); }
}

async function secureEquals(left, right) {
  if (!KEY.test(left) || !KEY.test(right)) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([left, right].map((key) => crypto.subtle.digest('SHA-256', encoder.encode(key))));
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let different = 0;
  for (let i = 0; i < x.length; i++) different |= x[i] ^ y[i];
  return different === 0;
}

export function createWorker(fetcher = fetch) {
  // Only a short-lived provider login token is retained in memory. Never retain queries/results.
  let session;
  async function tvdbToken(env) {
    if (session?.key === env.TVDB_API_KEY && session.pin === env.TVDB_SUBSCRIBER_PIN && session.until > Date.now()) return session.promise;
    const entry = { key: env.TVDB_API_KEY, pin: env.TVDB_SUBSCRIBER_PIN, until: Date.now() + 20 * 60 * 1000 };
    entry.promise = (async () => {
      const response = await upstream(`${TVDB}/login`, { method: 'POST', body: JSON.stringify({ apikey: env.TVDB_API_KEY, ...(env.TVDB_SUBSCRIBER_PIN ? { pin: env.TVDB_SUBSCRIBER_PIN } : {}) }), headers: { 'content-type': 'application/json', accept: 'application/json' } });
      if (!response.ok) throw new Error('TVDB login failed');
      const data = JSON.parse(await limitedBody(response.body, MAX_REQUEST));
      if (typeof data?.data?.token !== 'string' || !data.data.token) throw new Error('TVDB login failed');
      return data.data.token;
    })();
    session = entry;
    try { return await entry.promise; } catch (reason) { if (session === entry) session = undefined; throw reason; }
  }
  const upstream = (url, init) => fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(12_000) });
  async function sendUpstream(url, init) {
    const response = await upstream(url, init);
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      // No upstream error payloads, credentials, or headers cross the trust boundary.
      return error([400, 404, 429].includes(response.status) ? response.status : 502, 'Metadata provider request failed.');
    }
    if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) return error(502, 'Invalid metadata provider response.');
    const data = JSON.parse(await limitedBody(response.body, MAX_RESPONSE));
    return json(data);
  }
  return {
    async fetch(request, env) {
      try {
        const url = new URL(request.url);
        if (url.search || !['/api/v1/status','/api/v1/metadata'].includes(url.pathname)) return error(404, 'Not found.');
        if (!KEY.test(env.MEDIA_RENAMER_WORKER_KEY ?? '')) return error(503, 'Worker access is not configured.');
        const auth = request.headers.get('authorization') ?? '';
        if (!auth.startsWith('Bearer ') || !await secureEquals(auth.slice(7), env.MEDIA_RENAMER_WORKER_KEY)) return error(401, 'Worker access denied.');
        if (url.pathname === '/api/v1/status') {
          if (request.method !== 'GET') return error(405, 'Method not allowed.');
          return json({ version: 1, tmdb: Boolean(env.TMDB_ACCESS_TOKEN), tvdb: Boolean(env.TVDB_API_KEY), anilist: true });
        }
        if (request.method !== 'POST') return error(405, 'Method not allowed.');
        if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return error(415, 'JSON required.');
        if (Number(request.headers.get('content-length')) > MAX_REQUEST) return error(413, 'Request too large.');
        let data;
        try { data = JSON.parse(await limitedBody(request.body, MAX_REQUEST)); } catch { return error(400, 'Invalid metadata request.'); }
        if (exact(data, ['provider','search']) && data.provider === 'anilist' && title(data.search)) {
          return await sendUpstream(ANILIST, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ query: ANIME_QUERY, variables: { search: data.search } }) });
        }
        if (!exact(data, ['provider','path','params']) || typeof data.path !== 'string' || data.path.length > 120) return error(400, 'Invalid metadata request.');
        const params = queryFor(data.provider, data.path, data.params);
        if (!params) return error(400, 'Unsupported metadata operation.');
        if (data.provider === 'tmdb') {
          if (!env.TMDB_ACCESS_TOKEN) return error(503, 'TMDB is not configured.');
          return await sendUpstream(`${TMDB}${data.path}?${params}`, { headers: { accept: 'application/json', authorization: `Bearer ${env.TMDB_ACCESS_TOKEN}` } });
        }
        if (!env.TVDB_API_KEY) return error(503, 'TVDB is not configured.');
        const endpoint = `${TVDB}${data.path}?${params}`;
        const token = await tvdbToken(env);
        let response = await upstream(endpoint, { headers: { accept: 'application/json', authorization: `Bearer ${token}` } });
        if (response.status === 401) {
          await response.body?.cancel().catch(() => {});
          const previous = session;
          if (previous && await previous.promise.catch(() => undefined) === token && session === previous) session = undefined;
          response = await upstream(endpoint, { headers: { accept: 'application/json', authorization: `Bearer ${await tvdbToken(env)}` } });
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          return error([400,404,429].includes(response.status) ? response.status : 502, 'Metadata provider request failed.');
        }
        if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) return error(502, 'Invalid metadata provider response.');
        return json(JSON.parse(await limitedBody(response.body, MAX_RESPONSE)));
      } catch { return error(502, 'Metadata provider unavailable.'); }
    }
  };
}
export default createWorker();
