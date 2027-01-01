import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { Events } from 'discord.js';
import { attachVoiceStatus } from '../src/voice-status.js';

const { emojis } = JSON.parse(await readFile(new URL('../aurora-emojis.json', import.meta.url), 'utf8'));
const playing = emojis.find(emoji => emoji.name === 'aurora_playing');

function fixture(customEmoji) {
  const statuses = [];
  const client = Object.assign(new EventEmitter(), { user: { id: 'bot' } });
  if (customEmoji) client.application = { emojis: { cache: new Map([[playing.id, { toString: () => playing.discordMarkup }]]) } };
  const guild = { id: 'guild', members: { me: { voice: { channel: null } } } };
  const channel = { id: 'voice', client, guild,
    async setStatus(status) { this.status = status; statuses.push(status); } };
  client.guilds = { cache: new Map([[guild.id, guild]]) };
  const manager = new EventEmitter();
  const player = { guildId: guild.id, voiceChannelId: channel.id };
  const clear = attachVoiceStatus(client, manager);
  function join() {
    guild.members.me.voice.channel = channel;
    client.emit(Events.VoiceStateUpdate, { channelId: null }, { id: 'bot', guild, channelId: channel.id });
  }
  return { manager, player, statuses, clear, join };
}

test('uses Aurora’s animated emoji, the clean title, and clears on an empty queue', async () => {
  const { manager, player, statuses, join } = fixture(true);
  join();
  const track = { info: { title: 'Night Drive (Official Video) | Artist' } };
  manager.emit('trackStart', player, track);
  manager.emit('trackStart', player, track);
  await setImmediate();
  assert.deepEqual(statuses, [`${playing.discordMarkup} Night Drive`]);
  manager.emit('trackStart', player, { info: { title: 'New Song - Lyrical' } });
  await setImmediate();
  manager.emit('queueEnd', player);
  await setImmediate();
  assert.deepEqual(statuses, [`${playing.discordMarkup} Night Drive`, `${playing.discordMarkup} New Song`, null]);
});

test('waits for the voice join, falls back to Unicode, and clears before leaving', async () => {
  const { manager, player, statuses, clear, join } = fixture(false);
  manager.emit('trackStart', player, { info: { title: 'Track [Official Music Video]' } });
  await setImmediate();
  assert.deepEqual(statuses, []);
  join();
  await setImmediate();
  await clear(player.guildId);
  manager.emit('playerDestroy', player);
  await setImmediate();
  assert.deepEqual(statuses, [`${playing.unicodeFallback} Track`, null]);
});
