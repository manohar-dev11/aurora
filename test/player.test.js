import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { ChannelType, Collection, MessageFlags } from 'discord.js';
import { getArtwork } from '../src/artwork-cache.js';
import { createFavorites } from '../src/favorites.js';
import { loadCommands } from '../src/load-commands.js';
import { auroraPurple, renderMusicCard } from '../src/music-card.js';
import { createPlayerPanels } from '../src/player-panel.js';
import { createPlayerMessageStore } from '../src/player-message-store.js';

const song = (identifier, title) => ({ info: { identifier, title, author: 'Artist', sourceName: 'youtube', duration: 185_000 } });

function fixture() {
  const current = song('first', 'Current track');
  const previous = song('older', 'Previous track');
  const upcoming = song('future', 'Next track');
  const fourth = song('fourth', 'Fourth track');
  const calls = [];
  const queue = {
    current, previous: [previous], tracks: [upcoming, fourth],
    async shuffle() { calls.push('shuffle'); this.tracks.reverse(); },
    async shiftPrevious() { return this.previous.shift(); },
    async add(track, index) { this.tracks.splice(index, 0, track); },
  };
  const player = {
    queue, guildId: 'guild', voiceChannelId: 'voice', connected: true, playing: true, paused: false,
    repeatMode: 'off', lastPosition: 10_000, volume: 75,
    node: { connected: true, info: { filters: ['equalizer'] } },
    filterManager: { setEQ: async eq => calls.push(['filters', eq]) },
    async pause() { calls.push('pause'); this.paused = true; this.playing = false; },
    async resume() { calls.push('resume'); this.paused = false; this.playing = true; },
    async play(options) { calls.push(['previous', options]); queue.current = options.clientTrack; this.lastPosition = 0; },
    async skip() { calls.push('next'); queue.current = queue.tracks.shift(); },
    async setRepeatMode(mode) { calls.push(['repeat', mode]); this.repeatMode = mode; },
    async setVolume(level) { calls.push(['volume', level]); this.volume = level; },
    async destroy() { calls.push('stop'); manager.getPlayer = () => null; },
  };
  const manager = Object.assign(new EventEmitter(), { useable: true, getPlayer: () => player });
  return { manager, player, current, previous, upcoming, calls };
}

function interaction(customId, message) {
  const replies = [];
  return {
    customId, message, replies, guildId: 'guild', user: { id: 'listener' },
    member: { voice: { channel: { id: 'voice', type: ChannelType.GuildVoice } } },
    inCachedGuild: () => true,
    isStringSelectMenu() { return Boolean(this.values); },
    async deferReply() { this.deferred = true; },
    async deferUpdate() { this.deferred = true; },
    async editReply(value) { replies.push(value); },
    async reply(value) { this.replied = true; replies.push(value); },
    async followUp(value) { replies.push(value); },
  };
}

test('renders high-resolution artwork, an artwork accent, long titles, and an empty card', async () => {
  const image = createCanvas(750, 750);
  const ctx = image.getContext('2d');
  ctx.fillStyle = '#f01050';
  ctx.fillRect(0, 0, 750, 750);
  const state = { current: { title: 'A very long track title '.repeat(12), artist: 'Artist', album: 'Album', duration: 185_000 },
    previous: null, next: null, position: 23_000, volume: 75, online: true, connected: true, playing: true };
  const loadArtwork = async track => track ? image : null;
  const card = await renderMusicCard(state, { loadArtwork, useArtworkAccent: true });
  const png = await loadImage(card.image);
  assert.equal(png.width, 1200);
  assert.equal(png.height, 690);
  assert.notEqual(card.accent, auroraPurple);
  const defaultCard = await renderMusicCard(state, { loadArtwork });
  assert.equal(defaultCard.accent, auroraPurple);
  assert.notDeepEqual(defaultCard.image, card.image);
  const empty = await renderMusicCard({ ...state, current: null, position: 0, volume: null }, { loadArtwork });
  assert.notDeepEqual(empty.image, card.image);
});

test('deduplicates artwork requests and falls back from missing high resolution artwork', async t => {
  const canvas = createCanvas(500, 500);
  const png = await canvas.encode('png');
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    return url.endsWith('maxresdefault.jpg')
      ? new Response(null, { status: 404 })
      : new Response(png, { headers: { 'Content-Type': 'image/png' } });
  });
  const track = { source: 'youtube', identifier: 'fixture001A' };
  const [first, second] = await Promise.all([getArtwork(track), getArtwork(track)]);
  assert.equal(first, second);
  assert.equal(first.width, 500);
  assert.equal(await getArtwork(track), first);
  assert.deepEqual(requests.map(url => url.split('/').at(-1)), ['maxresdefault.jpg', 'hqdefault.jpg']);
  assert.equal(await getArtwork({ artwork: 'http://localhost/private' }), null);
  assert.equal(requests.length, 2);
});

test('text play skips films, jukeboxes, and tracks over 15 minutes while direct links remain intact', async () => {
  const { manager, player } = fixture();
  const { execute } = (await loadCommands()).get('play');
  const source = interaction('', null);
  const movie = song('movie', 'Example Full Movie');
  const jukebox = song('jukebox', 'Favorite Hits — Juke Box');
  const long = song('long', 'Extended edition');
  long.info.duration = 900_001;
  const playable = song('playable', 'Song | Official Video');
  playable.info.duration = 900_000;
  const directUrl = 'https://www.youtube.com/watch?v=example';
  movie.info.uri = directUrl;
  const selections = [];
  player.queue.add = async tracks => selections.push(tracks);
  player.node.search = async query => query.query === directUrl
    ? { loadType: 'track', tracks: [movie] }
    : { loadType: 'search', tracks: [movie, jukebox, long, playable] };
  await execute(source, manager, { query: 'a song' });
  await execute(source, manager, { query: directUrl });
  assert.deepEqual(selections, [[playable], [movie]]);
  assert.equal(movie.info.uri, directUrl);
  player.node.search = async () => ({ loadType: 'search', tracks: [movie, jukebox, long] });
  await assert.rejects(execute(source, manager, { query: 'other song' }), /No playable YouTube results/);
});

test('edits a single real Components V2 layout and dispatches every button and menu', async t => {
  const { manager, player, current, previous, calls } = fixture();
  const commands = await loadCommands();
  const catalog = JSON.parse(await readFile(new URL('../aurora-emojis.json', import.meta.url), 'utf8')).emojis;
  const client = { application: { emojis: { cache: new Collection(catalog.map(emoji => [emoji.id, { toString: () => emoji.discordMarkup }])) } } };
  const renders = [];
  const saves = [];
  const panels = createPlayerPanels({
    manager, commands, refreshMs: 0, serialize: operation => operation(),
    messageStore: { load: async () => null, save: async () => {}, remove: async () => {} },
    render: async state => { renders.push(state); return { accent: auroraPurple, image: Buffer.from('fixture') }; },
    toggleFavorite: async (user, track) => { saves.push([user, track]); return { saved: true, favorites: [track] }; },
  });
  t.after(() => panels.close());
  const sends = [];
  const edits = [];
  let deleted = false;
  const message = { id: 'message', async edit(payload) { edits.push(payload); return this; }, async delete() { deleted = true; } };
  const channel = { client, isSendable: () => true, async send(payload) { sends.push(payload); return message; } };
  await Promise.all([panels.open(channel, 'guild'), panels.open(channel, 'guild')]);
  assert.equal(sends.length, 1);
  assert.equal(sends[0].flags, MessageFlags.IsComponentsV2);
  assert.match(sends[0].files[0].name, /^aurora-now-playing-.+\.png$/);
  const container = sends[0].components[0].toJSON();
  const buttons = container.components.filter(component => component.type === 1).flatMap(row => row.components);
  assert.equal(buttons.length, 10);
  assert.ok(buttons.every(button => button.emoji.id && !button.disabled));
  const click = async action => {
    const source = interaction(buttons.find(button => button.custom_id.endsWith(`:${action}`)).custom_id, message);
    await panels.handle(source);
    return source;
  };
  const select = async (action, choice) => {
    const button = await click(action);
    const menu = button.replies[0].components[1].toJSON().components[0];
    assert.ok(menu.options.some(option => option.value === choice));
    const source = interaction(menu.custom_id, { id: 'ephemeral' });
    source.values = [choice];
    await panels.handle(source);
    return source;
  };

  await click('shuffle');
  await click('previous');
  assert.equal(player.queue.current, previous);
  assert.equal(player.queue.tracks[0], current);
  await click('pause');
  await click('pause');
  await click('next');
  await click('repeat');
  await click('repeat');
  await click('repeat');
  assert.equal(player.repeatMode, 'off');
  const favorite = await click('favorites');
  assert.equal(saves[0][0], 'listener');
  assert.match(favorite.replies[0].embeds[0].toJSON().title, /Saved/);
  const queue = await click('queue');
  assert.equal(queue.replies[0].flags, MessageFlags.IsComponentsV2);
  assert.match(queue.replies[0].components[0].toJSON().components[0].content, /Playback queue/);
  const volume = await select('volume', '50');
  assert.equal(player.volume, 50);
  assert.match(volume.replies[0].components[0].toJSON().content, /50%/);
  const filter = await select('filters', 'bass');
  assert.match(filter.replies[0].components[0].toJSON().content, /Bass lift/);
  await select('filters', 'off');
  assert.equal(calls.find(call => call[0] === 'filters')[1].length, 15);
  assert.ok(calls.findLast(call => call[0] === 'filters')[1].every(band => band.gain === 0));
  assert.ok(['shuffle', 'pause', 'resume', 'next'].every(action => calls.includes(action)));

  const wrongChannel = interaction(buttons.find(button => button.custom_id.endsWith(':stop')).custom_id, message);
  wrongChannel.member.voice.channel.id = 'somewhere-else';
  await panels.handle(wrongChannel);
  assert.match(wrongChannel.replies[0].embeds[0].toJSON().description, /Join my voice channel/);
  assert.equal(calls.includes('stop'), false);
  const outdatedMessage = interaction(buttons[0].custom_id, { id: 'old-message' });
  await panels.handle(outdatedMessage);
  assert.match(outdatedMessage.replies[0].embeds[0].toJSON().description, /expired/);

  player.lastPosition = 24_000;
  await delay(1_100);
  assert.equal(renders.at(-1).position, 24_000);
  assert.equal(sends.length, 1);
  assert.ok(edits.every(payload => payload.attachments.length === 0));
  const oldVolumeMenu = (await click('volume')).replies[0].components[1].toJSON().components[0];
  await click('stop');
  await panels.open(channel, 'guild');
  assert.ok(calls.includes('stop'));
  assert.equal(deleted, true);
  const lateSelection = interaction(oldVolumeMenu.custom_id, { id: 'ephemeral' });
  lateSelection.values = ['50'];
  await panels.handle(lateSelection);
  assert.match(lateSelection.replies[0].embeds[0].toJSON().description, /expired/);
});

test('replaces the card on confirmed track starts and removes it when the queue ends', async t => {
  const { manager, player } = fixture();
  const operations = [];
  const messages = [];
  const decks = [];
  const channel = { isSendable: () => true, async send(payload) {
    const id = `message-${messages.length + 1}`;
    const message = { id, async edit() { operations.push(`edit ${id}`); return this; }, async delete() { operations.push(`delete ${id}`); } };
    messages.push(message);
    operations.push(`send ${id}`);
    decks.push(payload);
    return message;
  } };
  const panels = createPlayerPanels({ manager, commands: await loadCommands(), serialize: operation => operation(),
    messageStore: { load: async () => null, save: async () => {}, remove: async () => {} },
    render: async () => ({ accent: auroraPurple, image: Buffer.from('fixture') }),
  });
  t.after(() => panels.close());

  const firstStart = {};
  manager.emit('trackStart', player, player.queue.current, {});
  await panels.open(channel, player.guildId);
  manager.emit('trackStart', player, player.queue.current, firstStart);
  await panels.open(channel, player.guildId);
  assert.deepEqual(operations, ['send message-1']);

  const skip = decks[0].components[0].toJSON().components.filter(part => part.type === 1)
    .flatMap(row => row.components).find(button => button.custom_id.endsWith(':next'));
  await panels.handle(interaction(skip.custom_id, messages[0]));
  assert.deepEqual(operations, ['send message-1'], 'A skip must wait for Lavalink to start the next track');
  manager.emit('trackStart', player, player.queue.current, {});
  await panels.open(channel, player.guildId);
  assert.deepEqual(operations, ['send message-1', 'delete message-1', 'send message-2']);
  assert.match(decks[1].components[0].toJSON().components[0].items[0].description, /Next track/);
  assert.notEqual(decks[0].files[0].name, decks[1].files[0].name);

  player.queue.current = player.queue.tracks.shift();
  manager.emit('trackStart', player, player.queue.current, {});
  await panels.open(channel, player.guildId);
  assert.deepEqual(operations.slice(-2), ['delete message-2', 'send message-3']);
  const oldControl = interaction(skip.custom_id, messages[0]);
  await panels.handle(oldControl);
  assert.match(oldControl.replies[0].embeds[0].toJSON().description, /expired/);

  player.queue.current = null;
  manager.emit('queueEnd', player);
  await panels.open(channel, player.guildId);
  assert.equal(operations.at(-1), 'delete message-3');
  assert.equal(messages.length, 3);
});

for (const oldMessageExists of [true, false]) test(`posts a fresh card after restart when the saved card ${oldMessageExists ? 'still exists' : 'was deleted'}`, async t => {
  const { manager, player } = fixture();
  const guildId = '123456789012345678';
  const directory = await mkdtemp(join(tmpdir(), 'aurora-panel-'));
  const favoritesPath = join(directory, 'favorites.json');
  t.after(async () => {
    await unlink(join(directory, `${guildId}.json`));
    await unlink(favoritesPath);
    await rmdir(directory);
  });

  const stored = createPlayerMessageStore(directory);
  const edits = [];
  const operations = [];
  const message = { id: 'new-message', channelId: 'new-channel', async edit(payload) { edits.push(payload); return this; } };
  await stored.save(guildId, { id: 'saved-message', channelId: 'old-channel' });
  const oldChannel = { guildId, messages: { async delete(id) {
    operations.push(`delete ${id}`);
    if (!oldMessageExists) throw Object.assign(new Error('Unknown Message'), { code: 10008 });
  } } };
  player.guildId = guildId;
  player.queue.current.info.title = 'Current Track (Official Video) | Artist';
  player.queue.current.info.uri = 'https://www.youtube.com/watch?v=example';
  const channel = {
    id: 'new-channel', guildId, guild: { members: { me: {} } },
    client: { channels: { fetch: async id => { assert.equal(id, 'old-channel'); return oldChannel; } } },
    permissionsFor: () => ({ has: () => false }), isSendable: () => true,
    send: async payload => { operations.push('send new-message'); edits.push(payload); return message; },
  };
  const panels = createPlayerPanels({ manager, commands: await loadCommands(), serialize: operation => operation(),
    messageStore: createPlayerMessageStore(directory), render: async () => assert.fail('No artwork should be rendered') });
  t.after(() => panels.close());
  const opened = panels.open(channel, guildId);
  manager.emit('trackStart', player, player.queue.current, {});
  manager.emit('trackStart', player, player.queue.current, {});
  await opened;
  await panels.open(channel, guildId);
  assert.deepEqual(operations, ['delete saved-message', 'send new-message']);
  assert.deepEqual(await stored.load(guildId), { channelId: 'new-channel', messageId: 'new-message' });
  assert.equal(edits.length, 1);
  assert.equal(edits[0].files.length, 0);
  const container = edits[0].components[0].toJSON();
  assert.match(container.components[0].content, /Current Track/);
  assert.doesNotMatch(container.components[0].content, /Official Video|Album unavailable/);
  assert.equal(player.queue.current.info.uri, 'https://www.youtube.com/watch?v=example');
  assert.equal(container.components.filter(component => component.type === 1).length, 2);
  player.lastPosition += 11_000;
  await panels.open(channel, guildId);
  assert.equal(edits.length, 1, 'Position updates must obey the regeneration interval');

  const favorite = { id: 'youtube:favorite', title: 'Personal favorite' };
  assert.equal((await createFavorites(favoritesPath)('user', favorite)).saved, true);
  const removed = await createFavorites(favoritesPath)('user', favorite);
  assert.equal(removed.saved, false);
  assert.deepEqual(removed.favorites, []);
});
