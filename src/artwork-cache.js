import { loadImage } from '@napi-rs/canvas';

const hosts = new Set(['i.ytimg.com', 'img.youtube.com', 'i1.ytimg.com', 'i2.ytimg.com', 'i3.ytimg.com', 'i4.ytimg.com']);
const cache = new Map();
const maximumBytes = 5 * 1024 * 1024;

async function download(url) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(2_500) });
  const type = response.headers.get('content-type')?.split(';')[0];
  if (!response.ok || !['image/jpeg', 'image/png', 'image/webp'].includes(type)
      || Number(response.headers.get('content-length')) > maximumBytes || !response.body) {
    await response.body?.cancel();
    return null;
  }

  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > maximumBytes) return null;
    chunks.push(chunk);
  }
  const image = await loadImage(Buffer.concat(chunks));
  return image.width > 0 && image.height > 0 && image.width <= 2048 && image.height <= 2048 ? image : null;
}

function artworkUrls(track) {
  const urls = [];
  if (track?.source === 'youtube' && /^[\w-]{11}$/.test(track.identifier)) {
    urls.push({ url: `https://i.ytimg.com/vi/${track.identifier}/maxresdefault.jpg`, minimumWidth: 640 });
  }
  try {
    const url = new URL(track?.artwork);
    if (url.protocol === 'https:' && !url.port && !url.username && !url.password && hosts.has(url.hostname)) {
      urls.push({ url: url.href, minimumWidth: 0 });
    }
  } catch {
    // Tracks can legitimately have no artwork URL.
  }
  if (urls[0]?.minimumWidth) urls.push({ url: `https://i.ytimg.com/vi/${track.identifier}/hqdefault.jpg`, minimumWidth: 0 });
  return urls;
}

export async function getArtwork(track) {
  const urls = artworkUrls(track);
  if (!urls.length) return null;
  const key = urls.map(({ url }) => url).join('|');
  const existing = cache.get(key);
  cache.delete(key);
  if (existing && existing.expires > Date.now()) {
    cache.set(key, existing);
    return existing.image;
  }

  const entry = { expires: Date.now() + 30 * 60_000 };
  entry.image = (async () => {
    for (const { url, minimumWidth } of urls) {
      const image = await download(url).catch(() => null);
      if (image && image.width >= minimumWidth) return image;
    }
    entry.expires = Date.now() + 2 * 60_000;
    return null;
  })();
  cache.set(key, entry);
  if (cache.size > 16) cache.delete(cache.keys().next().value);
  return entry.image;
}
