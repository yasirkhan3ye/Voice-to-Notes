const TTS_CACHE_NAME = 'voice-to-notes-tts-v1';
const MAX_CACHED_CLIPS = 40;

async function buildCacheRequest(key: string): Promise<Request> {
  const safeUrl = `https://tts-cache.local/${encodeURIComponent(key)}`;
  return new Request(safeUrl);
}

export async function getCachedAudioBlob(cacheKey: string): Promise<Blob | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(TTS_CACHE_NAME);
    const req = await buildCacheRequest(cacheKey);
    const res = await cache.match(req);
    if (!res) return null;
    return await res.blob();
  } catch {
    return null;
  }
}

export async function putCachedAudioBlob(cacheKey: string, blob: Blob): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const cache = await caches.open(TTS_CACHE_NAME);
    const req = await buildCacheRequest(cacheKey);
    await cache.put(
      req,
      new Response(blob, {
        headers: {
          'Content-Type': blob.type || 'audio/wav',
        },
      })
    );
    const keys = await cache.keys();
    if (keys.length > MAX_CACHED_CLIPS) {
      const toDelete = keys.slice(0, keys.length - MAX_CACHED_CLIPS);
      await Promise.all(toDelete.map((k) => cache.delete(k)));
    }
  } catch {
    // ignore storage quota errors
  }
}

export async function clearPersistentAudioCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    await caches.delete(TTS_CACHE_NAME);
  } catch {
    // ignore errors
  }
}
