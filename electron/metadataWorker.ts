export interface MetadataWorkerConfig {
  url: string;
  key: string;
}

export interface MetadataWorkerStatus {
  version: 1;
  tmdb: boolean;
  tvdb: boolean;
  anilist: boolean;
}

export function normalizeMetadataWorkerConfig(url: unknown, key: unknown): MetadataWorkerConfig {
  if (typeof url !== 'string' || typeof key !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(key.trim())) {
    throw new Error('Enter the HTTPS Worker URL and a private access key (32–128 URL-safe characters).');
  }
  let parsed: URL;
  try { parsed = new URL(url.trim()); } catch { throw new Error('Invalid Metadata Worker URL.'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.port) {
    throw new Error('Use the HTTPS Worker origin only (no path, query, or credentials).');
  }
  return { url: parsed.origin, key: key.trim() };
}

export function metadataWorkerConfigFromEnv(url?: string, key?: string): MetadataWorkerConfig | undefined {
  if (!url && !key) return undefined;
  return normalizeMetadataWorkerConfig(url, key);
}

export function savedMetadataWorkerConfig(raw: string): MetadataWorkerConfig {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error('Saved Metadata Worker configuration is invalid.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Saved Metadata Worker configuration is invalid.');
  const input = value as Record<string, unknown>;
  return normalizeMetadataWorkerConfig(input.url, input.key);
}

export class MetadataWorkerClient {
  constructor(private readonly config: MetadataWorkerConfig, private readonly fetcher: typeof fetch = fetch) {}

  private async request(path: '/api/v1/status' | '/api/v1/metadata', body?: object): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetcher(`${this.config.url}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { accept: 'application/json', authorization: `Bearer ${this.config.key}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(body ? 45_000 : 8_000),
        redirect: 'error',
      });
    } catch { throw new Error('Metadata Worker is unreachable. Direct API fallback is disabled while Worker mode is active.'); }
    if (response.status === 401 || response.status === 403) throw new Error('Metadata Worker denied access. Check the private Worker key in Preferences > API keys.');
    if (response.status === 503) throw new Error('Metadata Worker or provider credentials are not configured. Check Cloudflare runtime secrets.');
    if (response.status === 429) throw new Error('Metadata Worker or provider rate limit reached. Try again later.');
    if (response.status >= 500) throw new Error('Metadata Worker provider is unavailable. Try again later.');
    return response;
  }

  async status(): Promise<MetadataWorkerStatus> {
    const response = await this.request('/api/v1/status');
    if (!response.ok) throw new Error('Metadata Worker status request failed. Check the Worker URL.');
    let value: Partial<MetadataWorkerStatus> | null;
    try { value = await response.json() as Partial<MetadataWorkerStatus> | null; } catch { throw new Error('Metadata Worker status response is invalid.'); }
    if (!value || value.version !== 1 || typeof value.tmdb !== 'boolean' || typeof value.tvdb !== 'boolean' || typeof value.anilist !== 'boolean') throw new Error('Metadata Worker status response is invalid.');
    return { version: 1, tmdb: value.tmdb, tvdb: value.tvdb, anilist: value.anilist };
  }

  // Adapt existing provider clients without changing their normalization, matching or cache logic.
  providerFetch(provider: 'tmdb' | 'tvdb' | 'anilist'): typeof fetch {
    return async (input, init) => {
      if (input instanceof Request) throw new Error('Unsupported metadata request.');
      const url = new URL(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (provider === 'anilist') {
        if (url.origin !== 'https://graphql.anilist.co' || url.pathname !== '/' || url.search || method !== 'POST' || typeof init?.body !== 'string') throw new Error('Unsupported AniList metadata request.');
        const value = JSON.parse(init.body) as { variables?: { search?: unknown } };
        if (typeof value.variables?.search !== 'string') throw new Error('Unsupported AniList metadata query.');
        return this.request('/api/v1/metadata', { provider, search: value.variables.search });
      }
      const host = provider === 'tmdb' ? 'https://api.themoviedb.org' : 'https://api4.thetvdb.com';
      const prefix = provider === 'tmdb' ? '/3' : '/v4';
      if (url.origin !== host || !url.pathname.startsWith(`${prefix}/`) || url.username || url.password || url.hash || method !== 'GET' || init?.body != null) throw new Error('Unsupported metadata request.');
      const params = Object.fromEntries(url.searchParams);
      if (Object.keys(params).length !== Array.from(url.searchParams).length) throw new Error('Duplicate metadata parameter.');
      // Deliberately discard original headers; provider credentials never leave for the Worker.
      return this.request('/api/v1/metadata', { provider, path: url.pathname.slice(prefix.length), params });
    };
  }
}
