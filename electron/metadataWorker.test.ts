import { describe, expect, it, vi } from 'vitest';
import { MetadataWorkerClient, metadataWorkerConfigFromEnv, normalizeMetadataWorkerConfig, savedMetadataWorkerConfig } from './metadataWorker.js';
import { TmdbClient } from './tmdb.js';
import { TvdbClient } from './tvdb.js';
import { AniListClient } from './anilist.js';
import { createWorker } from '../worker/index.mjs';

const config = { url: 'https://metadata.test', key: 'test_fixture_worker_key_0123456789abcdef' };
const env = { MEDIA_RENAMER_WORKER_KEY: config.key, TMDB_ACCESS_TOKEN: 'server-tmdb-token', TVDB_API_KEY: 'server-tvdb-key', TVDB_SUBSCRIBER_PIN: 'server-tvdb-pin' };

describe('private Worker metadata transport', () => {
  it('validates URL/key as an atomic pair and rejects partial configuration', () => {
    expect(normalizeMetadataWorkerConfig(' https://metadata.test/ ', config.key)).toEqual(config);
    expect(savedMetadataWorkerConfig(JSON.stringify(config))).toEqual(config);
    expect(metadataWorkerConfigFromEnv()).toBeUndefined();
    expect(() => metadataWorkerConfigFromEnv(config.url)).toThrow();
    expect(() => metadataWorkerConfigFromEnv(undefined, config.key)).toThrow();
    expect(() => savedMetadataWorkerConfig('invalid')).toThrow();
    for (const url of ['http://metadata.test', 'https://user:password@metadata.test', 'https://metadata.test/path', 'https://metadata.test?key=x', 'https://metadata.test/#x', 'https://metadata.test:8080']) expect(() => normalizeMetadataWorkerConfig(url,config.key)).toThrow();
  });

  it('routes real provider clients through the Worker and preserves movie/show/episode normalization', async () => {
    const calls: string[] = [];
    const relay = createWorker(async (input: string | URL, init: RequestInit) => {
      const url = new URL(input);
      const headers = new Headers(init.headers);
      calls.push(`${url.origin}${url.pathname}`);
      expect(init.redirect).toBe('error');
      if (url.hostname === 'api.themoviedb.org') {
        expect(headers.get('authorization')).toBe('Bearer server-tmdb-token');
        if (url.pathname === '/3/search/movie') return Response.json({results:[{id:550,title:'Fight Club',release_date:'1999-01-01',overview:'Fixture',poster_path:'/fixture.jpg'}]});
        if (url.pathname === '/3/tv/42') return Response.json({id:42,name:'Fixture Show',first_air_date:'2020-01-01',overview:'Fixture',seasons:[{season_number:1,name:'Season 1',episode_count:1}],external_ids:{tvdb_id:77},images:{logos:[]}});
        if (url.pathname === '/3/tv/42/season/1') return Response.json({episodes:[{id:12,season_number:1,episode_number:1,name:'Pilot',still_path:'/fixture.jpg'}]});
      }
      if (url.hostname === 'api4.thetvdb.com') {
        if (url.pathname === '/v4/login') {
          expect(JSON.parse(String(init.body))).toEqual({apikey:'server-tvdb-key',pin:'server-tvdb-pin'});
          return Response.json({data:{token:'server-tvdb-token'}});
        }
        expect(headers.get('authorization')).toBe('Bearer server-tvdb-token');
        if (url.pathname === '/v4/series/77/episodes/official/eng') return Response.json({data:{episodes:[{id:13,seasonNumber:1,number:2,name:'TVDB Aired Episode'}]},links:{next:null}});
      }
      if (url.hostname === 'graphql.anilist.co') return Response.json({data:{Media:{title:{english:'Fixture Anime'},synonyms:['Alias']}}});
      throw new Error('Unexpected provider call');
    });
    const desktopFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      expect(new URL(request.url).origin).toEqual(config.url);
      expect(request.headers.get('authorization')).toEqual(`Bearer ${config.key}`);
      expect(new URL(request.url).search).toBe('');
      if (request.method === 'POST') {
        const body = await request.clone().text();
        expect(body).not.toMatch(/server-tmdb-token|server-tvdb-key|server-tvdb-pin|client-token|client-key/);
      }
      return relay.fetch(request,env);
    });
    const worker = new MetadataWorkerClient(config, desktopFetch);
    expect(await worker.status()).toEqual({version:1,tmdb:true,tvdb:true,anilist:true});
    // Even if a future caller supplies an upstream credential, the adapter discards it.
    const movie = new TmdbClient('client-token',worker.providerFetch('tmdb'));
    expect(await movie.searchMovies('Fight Club')).toMatchObject([{id:'550',name:'Fight Club',year:1999}]);
    expect(await movie.getShow('42')).toMatchObject({id:'42',tvdbId:'77',seasons:[{number:1,episodeCount:1}]});
    expect(await movie.getSeasonEpisodes('42',1)).toMatchObject([{id:'12',season:1,number:1,title:'Pilot'}]);
    const tvdb = new TvdbClient(undefined,undefined,worker.providerFetch('tvdb'),true);
    expect(await tvdb.getSeriesEpisodes('77')).toMatchObject([{id:'13',season:1,number:2,title:'TVDB Aired Episode'}]);
    expect(await new AniListClient(worker.providerFetch('anilist')).searchAnimeTitles('Fixture Anime')).toEqual(['Fixture Anime','Alias']);
    expect(calls.filter((path) => path.endsWith('/login'))).toHaveLength(1);
    expect(desktopFetch).toHaveBeenCalledTimes(6);
  });

  it('rejects unrelated destinations and never silently sends requests straight to a provider', async () => {
    const request = vi.fn(async () => { throw new Error('network unreachable'); });
    const worker = new MetadataWorkerClient(config,request);
    await expect(worker.providerFetch('tmdb')('https://evil.test/3/movie/1')).rejects.toThrow('Unsupported');
    await expect(worker.providerFetch('tmdb')('https://api.themoviedb.org/3/movie/1',{method:'POST'})).rejects.toThrow('Unsupported');
    expect(request).not.toHaveBeenCalled();
    await expect(new TmdbClient(undefined,worker.providerFetch('tmdb')).getMovie('1')).rejects.toThrow('Direct API fallback is disabled');
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0]).toBe(`${config.url}/api/v1/metadata`);
  });

  it('reports rejected keys, missing secrets and quota failures without revealing sent credentials', async () => {
    for (const [status, message] of [[401,'denied'],[503,'runtime secrets'],[429,'rate limit'],[502,'unavailable']] as const) {
      const worker = new MetadataWorkerClient(config,async () => Response.json({error:config.key},{status}));
      await expect(worker.status()).rejects.toThrow(message);
    }
  });
});
