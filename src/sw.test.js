import { describe, it, expect, vi, afterEach } from 'vitest';

const CACHE_NAME = 'fractious-test123';
const ASSETS = ['./assets/index-abc.js', './assets/index-abc.css'];

async function setupSw({ cacheKeys = [CACHE_NAME] } = {}) {
  const listeners = new Map();
  const cache = {
    add: vi.fn().mockResolvedValue(undefined),
    addAll: vi.fn().mockResolvedValue(undefined),
    match: vi.fn().mockResolvedValue(undefined),
  };
  const cachesMock = {
    open: vi.fn().mockResolvedValue(cache),
    keys: vi.fn().mockResolvedValue(cacheKeys),
    delete: vi.fn().mockResolvedValue(true),
  };
  const swSelf = {
    location: new URL('https://fractious.example/sw.js'),
    addEventListener: (type, fn) => listeners.set(type, fn),
    skipWaiting: vi.fn().mockResolvedValue(undefined),
    clients: { claim: vi.fn().mockResolvedValue(undefined) },
  };
  const fetchMock = vi.fn();

  vi.stubGlobal('__CACHE_NAME__', CACHE_NAME);
  vi.stubGlobal('__ASSETS__', ASSETS);
  vi.stubGlobal('self', swSelf);
  vi.stubGlobal('caches', cachesMock);
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal(
    'Request',
    class {
      constructor(url, init = {}) {
        this.url = url;
        this.cache = init.cache;
      }
    },
  );

  await import('./sw.js');

  const dispatch = async (type, eventExtras = {}) => {
    let settled;
    const event = {
      waitUntil: (p) => {
        settled = p;
      },
      respondWith: (p) => {
        settled = p;
      },
      ...eventExtras,
    };
    listeners.get(type)?.(event);
    return settled;
  };

  return { cache, cachesMock, swSelf, fetchMock, dispatch };
}

describe('sw.js', () => {
  afterEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('precaches the app shell with reload and assets on install, then skips waiting', async () => {
    const { cache, cachesMock, swSelf, dispatch } = await setupSw();
    await dispatch('install');

    expect(cachesMock.open).toHaveBeenCalledWith(CACHE_NAME);
    expect(cache.add).toHaveBeenCalledTimes(1);
    const shellReq = cache.add.mock.calls[0][0];
    expect(shellReq.url).toBe('https://fractious.example/index.html');
    expect(shellReq.cache).toBe('reload');
    expect(cache.addAll).toHaveBeenCalledWith(ASSETS);
    expect(swSelf.skipWaiting).toHaveBeenCalledTimes(1);
  });

  it('deletes stale caches on activate and claims clients', async () => {
    const { cachesMock, swSelf, dispatch } = await setupSw({
      cacheKeys: ['workbox-precache-v2-old', 'fractious-old999', CACHE_NAME],
    });
    await dispatch('activate');

    expect(cachesMock.delete).toHaveBeenCalledWith('workbox-precache-v2-old');
    expect(cachesMock.delete).toHaveBeenCalledWith('fractious-old999');
    expect(cachesMock.delete).not.toHaveBeenCalledWith(CACHE_NAME);
    expect(swSelf.clients.claim).toHaveBeenCalledTimes(1);
  });

  it('uses NetworkFirst with cached shell fallback for navigation requests', async () => {
    const { cache, fetchMock, dispatch } = await setupSw();
    const okRes = new Response('fresh', { status: 200 });
    fetchMock.mockResolvedValueOnce(okRes);

    const navReq = {
      method: 'GET',
      mode: 'navigate',
      url: 'https://fractious.example/?x=-1',
    };
    expect(await dispatch('fetch', { request: navReq })).toBe(okRes);

    const shellRes = new Response('cached-shell', { status: 200 });
    cache.match.mockResolvedValueOnce(shellRes);
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(await dispatch('fetch', { request: navReq })).toBe(shellRes);

    cache.match.mockResolvedValueOnce(shellRes);
    fetchMock.mockResolvedValueOnce(new Response('err', { status: 500 }));
    expect(await dispatch('fetch', { request: navReq })).toBe(shellRes);
  });

  it('uses CacheFirst for precached assets and falls back to network on miss', async () => {
    const { cache, fetchMock, dispatch } = await setupSw();
    const assetReq = {
      method: 'GET',
      mode: 'no-cors',
      url: 'https://fractious.example/assets/index-abc.js',
    };

    const cachedAsset = new Response('cached-js', { status: 200 });
    cache.match.mockResolvedValueOnce(cachedAsset);
    expect(await dispatch('fetch', { request: assetReq })).toBe(cachedAsset);
    expect(fetchMock).not.toHaveBeenCalled();

    const networkAsset = new Response('net-js', { status: 200 });
    cache.match.mockResolvedValueOnce(undefined);
    fetchMock.mockResolvedValueOnce(networkAsset);
    expect(await dispatch('fetch', { request: assetReq })).toBe(networkAsset);
    expect(fetchMock).toHaveBeenCalledWith(assetReq);
  });

  it('ignores non-GET, cross-origin, and non-precached requests', async () => {
    const { dispatch } = await setupSw();

    const cases = [
      { method: 'POST', mode: 'cors', url: 'https://fractious.example/' },
      {
        method: 'GET',
        mode: 'navigate',
        url: 'https://other.example/index.html',
      },
      {
        method: 'GET',
        mode: 'no-cors',
        url: 'https://fractious.example/img/icon-144x144.png',
      },
    ];
    for (const request of cases) {
      expect(await dispatch('fetch', { request })).toBeUndefined();
    }
  });
});
