import { Events } from 'discord.js';
import { withEmoji } from './emojis.js';
import { cleanTrackTitle } from './presentation.js';

export function attachVoiceStatus(client, manager) {
  const active = new Map();
  const applied = new Map();
  const pending = new Map();

  function sync(guildId) {
    const operation = (pending.get(guildId) ?? Promise.resolve()).then(async () => {
      const channel = client.guilds.cache.get(guildId)?.members.me?.voice.channel;
      const playing = active.get(guildId);
      const previous = applied.get(guildId);
      const destination = playing && channel?.id === playing.player.voiceChannelId && typeof channel?.setStatus === 'function'
        ? channel : null;

      if (previous && previous.channel.id !== destination?.id) {
        applied.delete(guildId);
        try {
          if (!previous.channel.status || previous.channel.status === previous.text) await previous.channel.setStatus(null);
        } catch (error) {
          console.warn('Could not clear the Aurora voice status.', error.code ?? error.name);
        }
      }
      if (!destination) return;

      const text = withEmoji(destination, 'playing', playing.title).slice(0, 500).replace(/[\uD800-\uDBFF]$/u, '');
      if (previous?.channel.id === destination.id && previous.text === text) return;
      await destination.setStatus(text);
      applied.set(guildId, { channel: destination, text });
    }).catch(error => {
      console.warn('Could not update the Aurora voice status.', error.code ?? error.name);
    }).finally(() => {
      if (pending.get(guildId) === operation) pending.delete(guildId);
    });
    pending.set(guildId, operation);
    return operation;
  }

  function clear(guildId) {
    active.delete(guildId);
    return sync(guildId);
  }

  manager.on('trackStart', (player, track) => {
    if (!track) return;
    active.set(player.guildId, { player, title: cleanTrackTitle(track.info?.title) });
    void sync(player.guildId);
  });

  function onEnd(player) {
    if (active.get(player.guildId)?.player === player) void clear(player.guildId);
  }

  manager.on('queueEnd', onEnd);
  manager.on('playerDestroy', onEnd);
  client.on(Events.VoiceStateUpdate, (previous, current) => {
    if (current.id !== client.user?.id || previous.channelId === current.channelId) return;
    const guildId = current.guild.id;
    if (!current.channelId && (active.has(guildId) || applied.has(guildId))) void clear(guildId);
    else if (active.has(guildId)) void sync(guildId);
  });

  return clear;
}
