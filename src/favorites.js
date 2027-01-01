import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export function createFavorites(path = resolve('.aurora/favorites.json')) {
  let records;

  return async function toggleFavorite(userId, track) {
    if (!records) {
      const contents = await readFile(path, 'utf8').catch(error => {
        if (error.code === 'ENOENT') return '[]';
        throw error;
      });
      records = new Map(JSON.parse(contents));
    }
    const existing = records.get(userId) ?? [];
    const saved = !existing.some(item => item.id === track.id);
    const favorites = saved ? [track, ...existing] : existing.filter(item => item.id !== track.id);
    const updated = new Map(records);
    if (favorites.length) updated.set(userId, favorites);
    else updated.delete(userId);
    await mkdir(dirname(path), { recursive: true });
    const temporaryPath = `${path}.tmp`;
    await writeFile(temporaryPath, JSON.stringify([...updated]), { mode: 0o600 });
    await rename(temporaryPath, path);
    records = updated;
    return { saved, favorites };
  };
}
