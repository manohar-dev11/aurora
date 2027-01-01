import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export function createPlayerMessageStore(directory = resolve('.aurora', 'panels')) {
  function recordPath(guildId) {
    if (!/^\d{17,20}$/.test(guildId)) throw new Error('Invalid player server ID.');
    return join(directory, `${guildId}.json`);
  }

  return {
    async load(guildId) {
      const value = await readFile(recordPath(guildId), 'utf8').catch(error => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      return value && JSON.parse(value);
    },
    async save(guildId, message) {
      const path = recordPath(guildId);
      const record = { channelId: message.channelId, messageId: message.id };
      await mkdir(directory, { recursive: true });
      await writeFile(`${path}.tmp`, JSON.stringify(record), { mode: 0o600 });
      await rename(`${path}.tmp`, path);
    },
    async remove(guildId) {
      await unlink(recordPath(guildId)).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
    },
  };
}
