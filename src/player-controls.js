import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, resolvePartialEmoji,
  StringSelectMenuBuilder, TextDisplayBuilder,
} from 'discord.js';
import { resolveEmoji } from './emojis.js';
import { musicReply, trackName } from './presentation.js';
import { MusicError, requireVoice } from './voice.js';

export const playerControlPrefix = 'aurora-player:';
const volumeOptions = [0, 10, 25, 50, 75, 100, 125, 150];
const presets = {
  off: { label: 'Flat', gains: [] },
  bass: { label: 'Bass lift', gains: [0.22, 0.18, 0.11, 0.05] },
  vocal: { label: 'Vocal clarity', gains: [-0.08, -0.07, -0.03, 0, 0.04, 0.08, 0.12, 0.1, 0.04] },
};
const repeatModes = ['off', 'track', 'queue'];

export function playerControls(player, ready) {
  const active = Boolean(ready && player);
  const current = player?.queue.current;
  const upcoming = player?.queue.tracks.length ?? 0;
  const repeat = player?.repeatMode ?? 'off';
  const paused = Boolean(player?.paused);
  return [
    { action: 'shuffle', label: 'Shuffle', emoji: 'shuffle', enabled: active && upcoming > 1 },
    { action: 'previous', label: 'Previous', emoji: 'previous', enabled: active && Boolean(player?.queue.previous[0]) },
    { action: 'pause', label: paused ? 'Resume' : 'Pause', emoji: paused ? 'play' : 'pause',
      enabled: active && Boolean(current && (paused || player.playing)), style: ButtonStyle.Primary },
    { action: 'next', label: 'Next', emoji: 'next', enabled: active && Boolean(current && upcoming) },
    { action: 'repeat', label: `Repeat: ${repeat}`, emoji: repeat === 'track' ? 'repeat_one' : 'repeat',
      enabled: active && Boolean(current), style: repeat === 'off' ? ButtonStyle.Secondary : ButtonStyle.Primary },
    { action: 'favorites', label: 'Favorite', emoji: 'heart', enabled: Boolean(current?.info?.identifier) },
    { action: 'queue', label: 'Queue', emoji: 'queue', enabled: Boolean(current || upcoming) },
    { action: 'filters', label: 'Filters', emoji: 'filters',
      enabled: active && Boolean(current && player.node.info?.filters?.includes('equalizer')) },
    { action: 'volume', label: 'Volume', emoji: 'volume', enabled: active && Boolean(current) },
    { action: 'stop', label: 'Stop', emoji: 'stop', enabled: active, style: ButtonStyle.Danger },
  ];
}

export function playerButtonRows(channel, controls, panelId) {
  const buttons = controls.map(({ action, label, emoji, enabled, style }) => {
    const button = new ButtonBuilder().setCustomId(`${playerControlPrefix}${panelId}:${action}`)
      .setLabel(label).setStyle(style ?? ButtonStyle.Secondary).setDisabled(!enabled);
    const image = resolvePartialEmoji(resolveEmoji(channel, emoji));
    if (image) button.setEmoji(image);
    return button;
  });
  return [new ActionRowBuilder().addComponents(buttons.slice(0, 5)), new ActionRowBuilder().addComponents(buttons.slice(5))];
}

export function controlMenu(source, action, player, panelId, session) {
  const volume = action === 'volume';
  const content = volume ? `Current volume: **${player.volume}%**. Choose a level.` : 'Choose an equalizer preset.';
  const options = volume
    ? volumeOptions.map(level => ({ label: level === 0 ? 'Mute' : `${level}%`, value: String(level), default: level === player.volume }))
    : Object.entries(presets).map(([value, { label }]) => ({ label, value }));
  const menu = new StringSelectMenuBuilder().setCustomId(`${playerControlPrefix}${panelId}:${action}:${session}`)
    .setPlaceholder(volume ? 'Volume' : 'Equalizer').addOptions(options);
  return {
    flags: [MessageFlags.IsComponentsV2, MessageFlags.Ephemeral],
    components: [new TextDisplayBuilder().setContent(`${resolveEmoji(source, action)} ${content}`.trim()), new ActionRowBuilder().addComponents(menu)],
  };
}

async function playPrevious(player) {
  const current = player.queue.current;
  const previous = await player.queue.shiftPrevious();
  if (!previous) throw new MusicError('No previously played track is available.');
  try {
    await player.play({ clientTrack: previous, paused: false, position: 0 });
  } catch (error) {
    player.queue.current = current;
    player.queue.previous.unshift(previous);
    await player.queue.utils.save();
    throw error;
  }
  if (current) await player.queue.add(current, 0);
}

export async function runPlayerControl({ source, action, value, player, manager, commands, toggleFavorite }) {
  const control = playerControls(player, manager.useable && player?.node.connected).find(item => item.action === action);
  if (!control?.enabled) throw new MusicError('This control is unavailable for the current player.');
  if (action !== 'favorites' && action !== 'queue') requireVoice(source, player);

  switch (action) {
    case 'shuffle':
      await player.queue.shuffle();
      break;
    case 'previous':
      await playPrevious(player);
      break;
    case 'pause':
      await (player.paused ? player.resume() : player.pause());
      break;
    case 'next':
      await commands.get('skip').execute(source, manager);
      break;
    case 'repeat': {
      const next = (repeatModes.indexOf(player.repeatMode) + 1) % repeatModes.length;
      await player.setRepeatMode(repeatModes[next]);
      break;
    }
    case 'favorites': {
      const track = player.queue.current;
      const id = `${track.info.sourceName}:${track.info.identifier}`;
      const { saved, favorites } = await toggleFavorite(source.user.id, { id, title: track.info.title?.slice(0, 240) });
      const list = favorites.slice(0, 5).map(item => trackName({ info: item })).join('\n');
      return musicReply(source, {
        title: saved ? 'Saved to favorites' : 'Removed from favorites', description: trackName(track), icon: 'heart',
        fields: [{ name: `Your favorites · ${favorites.length}`, value: list || 'No favorites yet.' }],
      });
    }
    case 'queue':
      return commands.get('queue').execute(source, manager);
    case 'filters': {
      if (!Object.hasOwn(presets, value)) throw new MusicError('Choose a valid audio preset.');
      const { label, gains } = presets[value];
      await player.filterManager.setEQ(Array.from({ length: 15 }, (_, band) => ({ band, gain: gains[band] ?? 0 })));
      return `Equalizer set to **${label}**.`;
    }
    case 'volume': {
      const level = Number(value);
      if (!volumeOptions.some(option => String(option) === value)) throw new MusicError('Choose a valid volume level.');
      await player.setVolume(level);
      return `Volume set to **${level}%**.`;
    }
    case 'stop':
      await commands.get('stop').execute(source, manager);
      break;
  }
}
