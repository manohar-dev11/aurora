import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ChannelType, MessageFlags } from 'discord.js';
import { execute } from '../src/commands/queue.js';
import { cleanTrackTitle } from '../src/presentation.js';
import { handleQueueButton } from '../src/queue-view.js';

function track(index, title = `Track ${index} | Label`) {
  return { info: { title, uri: `https://www.youtube.com/watch?v=track${index}`, duration: 60_000 } };
}

function fixture(count) {
  const current = track(0, 'Opening (Official Video)');
  let shuffles = 0;
  const queue = { current, tracks: Array.from({ length: count }, (_, index) => track(index + 1)),
    async shuffle() { shuffles++; this.tracks.reverse(); },
    async splice(index, amount) { return this.tracks.splice(index, amount); },
  };
  const player = { queue, voiceChannelId: 'voice' };
  const manager = { getPlayer: () => player };
  const source = { guildId: 'guild' };
  return { player, manager, source, queue, current, shuffles: () => shuffles };
}

function data(payload) {
  const card = payload.components[0].toJSON();
  return {
    accent: card.accent_color,
    body: card.components.filter(component => component.type === 10).map(component => component.content).join('\n'),
    buttons: card.components.find(component => component.type === 1).components,
  };
}

async function press(payload, action, manager, { voice = 'voice', user = 'listener', message = 'queue-message', serialize = callback => callback() } = {}) {
  const id = data(payload).buttons.find(button => button.custom_id.endsWith(`:${action}`)).custom_id;
  const result = {};
  const interaction = {
    customId: id, guildId: 'guild', message: { id: message }, user: { id: user },
    member: { voice: { channel: { id: voice, type: ChannelType.GuildVoice } } },
    async deferUpdate() { this.deferred = true; },
    async editReply(value) { result.edit = value; },
    async followUp(value) { result.notice = value; },
  };
  await handleQueueButton(interaction, manager, serialize);
  return result;
}

test('the shared title cleaner removes video labels and never returns an empty title', () => {
  assert.equal(cleanTrackTitle('Opening [Full Video] | Studio'), 'Opening');
  assert.equal(cleanTrackTitle('Opening - Full Song'), 'Opening');
  assert.equal(cleanTrackTitle('Opening (Lyrical Video)'), 'Opening');
  assert.equal(cleanTrackTitle('Opening - Full Video - Artist'), 'Opening - Artist');
  assert.equal(cleanTrackTitle('Video Song: Opening'), 'Opening');
  assert.equal(cleanTrackTitle('Opening Full Video - Full Song'), 'Opening');
  assert.equal(cleanTrackTitle('Lyrical | Label'), 'Unknown track');
  assert.equal(cleanTrackTitle(' | Label'), 'Unknown track');
});

test('queue pages use V2, separate the current song, link cleaned titles, and continue numbering', async () => {
  const { source, manager, queue } = fixture(22);
  queue.tracks[0].info.title = `${'Long '.repeat(13)}(Full Video) | Studio`;
  const before = await execute(source, manager);
  assert.equal(before.flags, MessageFlags.IsComponentsV2);
  const first = data(before);
  assert.equal(first.accent, 0xaa8bff);
  assert.match(first.body, /22 upcoming tracks.*22:00 total/);
  assert.match(first.body, /Now Playing\*\*\n\[Opening\]\(<https:\/\/www.youtube.com\/watch\?v=track0>\) · `1:00`/);
  const rows = first.body.split('\n').filter(line => /^\d+\\\./.test(line));
  assert.equal(rows.length, 10);
  const firstLabel = rows[0].match(/\[(.+)\]/)[1];
  assert.ok(Array.from(firstLabel).length <= 45);
  assert.match(rows[0], /watch\?v=track1>\) · `1:00`/);
  assert.ok(first.buttons.every(button => button.emoji));
  assert.equal(first.buttons[0].disabled, true);

  const { edit: second } = await press(before, 'next', manager, { voice: 'different' });
  assert.match(data(second).body, /11\\\. \[Track 11\]/);
  assert.match(data(second).body, /20\\\. \[Track 20\]/);
  const stale = await press(before, 'next', manager);
  assert.match(stale.notice.content, /out of date/);
  const { edit: last } = await press(second, 'next', manager);
  assert.match(data(last).body, /22\\\. \[Track 22\]/);
  assert.equal(data(last).buttons[1].disabled, true);
  const { edit: middle } = await press(last, 'previous', manager);
  assert.match(data(middle).body, /Page 2 of 3/);
  const restarted = await press(middle, 'previous', { getPlayer: manager.getPlayer });
  assert.match(restarted.notice.content, /out of date/);
});

test('shuffle and confirmed clear affect only upcoming tracks and require the bot voice channel', async () => {
  const { source, manager, queue, current, shuffles } = fixture(3);
  const before = await execute(source, manager);
  const denied = await press(before, 'shuffle', manager, { voice: 'different' });
  assert.match(denied.notice.content, /Join my voice channel/);
  assert.equal(shuffles(), 0);
  const { edit: shuffled } = await press(before, 'shuffle', manager);
  assert.equal(shuffles(), 1);
  assert.match(data(shuffled).body, /1\\\. \[Track 3\]/);
  assert.equal(queue.current, current);

  assert.match((await press(shuffled, 'clear', manager, { voice: 'different' })).notice.content, /Join my voice channel/);
  const { edit: confirm } = await press(shuffled, 'clear', manager);
  assert.match(data(confirm).body, /Clear the upcoming queue\?/);
  assert.equal(queue.tracks.length, 3);
  assert.match((await press(confirm, 'confirm', manager, { user: 'another' })).notice.content, /Only the person/);
  assert.match((await press(confirm, 'confirm', manager, { voice: 'different' })).notice.content, /Join my voice channel/);
  const { edit: canceled } = await press(confirm, 'cancel', manager);
  assert.equal(queue.tracks.length, 3);
  const { edit: staleConfirm } = await press(canceled, 'clear', manager);
  queue.tracks.push(track(4));
  const { edit: changed } = await press(staleConfirm, 'confirm', manager);
  assert.match(data(changed).body, /queue changed/);
  assert.equal(queue.tracks.length, 4);
  const { edit: secondConfirm } = await press(changed, 'clear', manager);
  const { edit: cleared } = await press(secondConfirm, 'confirm', manager);
  assert.equal(queue.tracks.length, 0);
  assert.equal(queue.current, current);
  assert.match(data(cleared).body, /queue is empty/);
  assert.ok(data(cleared).buttons.every(button => button.disabled));
  const { notice } = await press(secondConfirm, 'confirm', manager);
  assert.match(notice.content, /out of date/);
});
