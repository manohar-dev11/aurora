import { randomUUID } from 'node:crypto';
import {
  AttachmentBuilder, ContainerBuilder, escapeMarkdown, MediaGalleryBuilder, MediaGalleryItemBuilder,
  MessageFlags, PermissionFlagsBits, SeparatorBuilder, TextDisplayBuilder,
} from 'discord.js';
import { createFavorites } from './favorites.js';
import { auroraPurple, durationLabel, playbackStatus, renderMusicCard } from './music-card.js';
import { controlMenu, playerButtonRows, playerControlPrefix, playerControls, runPlayerControl } from './player-controls.js';
import { createPlayerMessageStore } from './player-message-store.js';
import { cleanTrackTitle, musicReply } from './presentation.js';
import { MusicError, requireVoice } from './voice.js';

function canAttach(channel) {
  const member = channel.guild?.members?.me;
  return (member && channel.permissionsFor?.(member)?.has(PermissionFlagsBits.AttachFiles)) ?? true;
}

function panelSignature(state, controls, attach) {
  return JSON.stringify([{ ...state, position: Math.floor(state.position / 10_000) }, controls, attach]);
}

async function clearSavedMessage(entry, guildId, messageStore) {
  if (entry.loaded) return;
  const stored = await messageStore.load(guildId);
  if (stored) {
    try {
      const channel = stored.channelId === entry.channel.id ? entry.channel : await entry.channel.client.channels.fetch(stored.channelId);
      if (channel?.guildId === guildId) await channel.messages.delete(stored.messageId);
    } catch (error) {
      if (error.code !== 10008 && error.code !== 10003) {
        console.warn('Could not delete the saved Aurora player message.', error.code ?? error.status ?? error.name, error.message);
      }
    }
    await messageStore.remove(guildId);
  }
  entry.loaded = true;
}

function label(value, fallback = null) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 240) : fallback;
}

function trackKey(track) {
  return track?.userData?.requestId ?? track?.encoded ?? track?.info?.identifier ?? track;
}

function trackDetails(track) {
  if (!track?.info) return null;
  const { info, pluginInfo } = track;
  const duration = info.duration ?? info.length;
  return {
    title: cleanTrackTitle(info.title), artist: label(info.author),
    album: label(info.albumName ?? pluginInfo?.albumName ?? pluginInfo?.album?.name),
    duration: !info.isStream && Number.isFinite(duration) && duration > 0 ? duration : 0,
    stream: Boolean(info.isStream), artwork: info.artworkUrl,
    identifier: info.identifier, source: info.sourceName,
  };
}

function playerSnapshot(player, online = false) {
  const current = trackDetails(player?.queue.current);
  const reportedPosition = current && Number.isFinite(player.lastPosition) ? Math.max(0, player.lastPosition) : 0;
  return {
    current,
    previous: trackDetails(player?.queue.previous[0]),
    next: trackDetails(player?.queue.tracks[0]),
    position: current?.duration ? Math.min(reportedPosition, current.duration) : reportedPosition,
    volume: Number.isFinite(player?.volume) ? player.volume : null,
    online: Boolean(online), connected: Boolean(player?.connected),
    paused: Boolean(player?.paused), playing: Boolean(player?.playing),
  };
}

async function panelPayload(entry, state, controls, attach, render) {
  const filename = `aurora-now-playing-${randomUUID()}.png`;
  const card = attach ? await render(state, {
    useArtworkAccent: process.env.AURORA_ARTWORK_ACCENT?.toLowerCase() === 'true',
  }).catch(() => null) : null;
  const title = state.current?.title ?? 'Nothing playing';
  const artist = state.current?.artist;
  const status = playbackStatus(state);
  const duration = state.current?.stream ? 'live' : state.current?.duration ? durationLabel(state.current.duration) : '—';
  const metadata = [title, artist, state.current?.album].filter(Boolean).join(' · ');
  const summary = `${status} · ${metadata} · ${durationLabel(state.position)} / ${duration}`;
  const container = new ContainerBuilder().setAccentColor(Number.parseInt((card?.accent ?? auroraPurple).slice(1), 16));
  if (card) {
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(`attachment://${filename}`).setDescription(`${summary} · Volume ${state.volume ?? '—'}%`),
    ));
  } else {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `**Aurora Music**\n${escapeMarkdown(summary)}\nVolume: ${state.volume ?? '—'}%\nPrevious: ${escapeMarkdown(state.previous?.title ?? 'None')}\nUp next: ${escapeMarkdown(state.next?.title ?? 'None')}`,
    ));
  }
  container.addSeparatorComponents(new SeparatorBuilder());
  container.addActionRowComponents(...playerButtonRows(entry.channel, controls, entry.id));
  return {
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [], repliedUser: false },
    components: [container],
    files: card ? [new AttachmentBuilder(card.image, { name: filename })] : [],
  };
}

export function createPlayerPanels({
  manager, commands, serialize, render = renderMusicCard, toggleFavorite = createFavorites(), refreshMs = 3_000,
  messageStore = createPlayerMessageStore(),
}) {
  const entries = new Map();
  const menuSessions = new WeakMap();
  const trackStarts = new WeakMap();
  let closing = false;

  async function removeMessage(entry) {
    if (!entry.message) return;
    await entry.message.delete().catch(error => {
      if (error.code !== 10008) throw error;
    });
    entry.message = null;
    entry.signature = null;
    entry.shownStart = null;
    entry.id = randomUUID();
  }

  function refresh(guildId) {
    const entry = entries.get(guildId);
    if (closing || !entry) return;
    if (entry.pending) return entry.pending;
    if (Date.now() < entry.nextAttempt) return;
    const player = manager.getPlayer(guildId);
    const online = manager.useable && player?.node.connected;
    const state = playerSnapshot(player, online);
    const start = player && trackStarts.get(player);
    const clear = !state.current && (!player || entry.ended);
    if (!state.current && (!clear || !entry.message)) return;
    if (state.current && entry.shownStart && start?.key !== trackKey(player.queue.current)) return;
    const controls = playerControls(player, online);
    if (!clear && entry.shownStart === start && entry.signature === panelSignature(state, controls, canAttach(entry.channel))) return;

    const revision = entry.revision;
    entry.nextAttempt = Date.now() + refreshMs;
    entry.pending = (async () => {
      await clearSavedMessage(entry, guildId, messageStore);
      if (closing || revision !== entry.revision) return;
      if (clear) {
        await removeMessage(entry);
        await messageStore.remove(guildId);
        return;
      }
      const replace = Boolean(entry.message && entry.shownStart && start && entry.shownStart !== start);
      const panelId = replace ? randomUUID() : entry.id;
      const requestedChannel = player.queue.current?.userData?.textChannelId;
      const channel = requestedChannel && requestedChannel !== entry.channel.id
        ? await entry.channel.client.channels.fetch(requestedChannel) : entry.channel;
      if (!channel?.isSendable() || (channel.guildId && channel.guildId !== guildId)) throw new Error('The requested player channel is unavailable.');
      const attach = canAttach(channel);
      const payload = await panelPayload({ channel, id: panelId }, state, controls, attach, render);
      if (closing || revision !== entry.revision) return;
      if (replace) {
        await removeMessage(entry);
        if (closing || revision !== entry.revision) return;
        entry.id = panelId;
      }
      if (entry.message) entry.message = await entry.message.edit({ ...payload, attachments: [] });
      else {
        entry.message = await channel.send(payload);
        entry.channel = channel;
        entry.recorded = false;
      }
      entry.shownStart = start;
      if (!entry.recorded) {
        await messageStore.save(guildId, entry.message);
        entry.recorded = true;
      }
      entry.signature = panelSignature(state, controls, attach);
    })().catch(error => {
      if (error.code === 10008 && entry.message) {
        entry.message = null;
        entry.signature = null;
        entry.shownStart = null;
        entry.id = randomUUID();
      } else {
        entry.nextAttempt = Date.now() + 30_000;
        console.warn('Could not update the Aurora player message.', error.code ?? error.status ?? error.name, error.message);
      }
    }).finally(() => {
      entry.pending = null;
      if (revision !== entry.revision) void refresh(guildId);
    });
    return entry.pending;
  }

  const timer = setInterval(() => {
    for (const guildId of entries.keys()) void refresh(guildId);
  }, 1_000).unref();

  function transition(player, ended) {
    const entry = entries.get(player.guildId);
    if (!entry) return;
    const active = manager.getPlayer(player.guildId);
    if (active && active !== player) return;
    entry.ended = ended;
    entry.revision++;
    entry.nextAttempt = 0;
    void refresh(player.guildId);
  }

  function onTrackStart(player, track, event) {
    const key = trackKey(track ?? player.queue.current);
    const previous = trackStarts.get(player);
    if (previous && ((event && previous.event === event) || (!previous.ended && previous.key === key))) return;
    trackStarts.set(player, { event, key, ended: false });
    transition(player, false);
  }

  function onTrackEnd(player, track, event) {
    const start = trackStarts.get(player);
    if (start && start.key === trackKey(event?.track ?? track)) start.ended = true;
  }

  const onPlaybackEnd = (player, track, event) => {
    onTrackEnd(player, track, event);
    transition(player, true);
  };
  manager.on('trackStart', onTrackStart);
  manager.on('trackEnd', onTrackEnd);
  manager.on('queueEnd', onPlaybackEnd);
  manager.on('playerDestroy', onPlaybackEnd);

  function open(channel, guildId) {
    if (closing || !channel?.isSendable()) return;
    if (!entries.has(guildId)) {
      entries.set(guildId, { channel, id: randomUUID(), message: null, signature: null, nextAttempt: 0,
        pending: null, loaded: false, recorded: false, revision: 0, shownStart: null, ended: false });
    }
    return refresh(guildId);
  }

  async function handle(interaction) {
    const [, panelId, action, session] = interaction.customId.split(':');
    const entry = entries.get(interaction.guildId);
    const isMenu = interaction.isStringSelectMenu();
    const privateReply = action === 'queue' || action === 'favorites';
    const openingMenu = !isMenu && (action === 'volume' || action === 'filters');
    const expired = () => {
      const player = manager.getPlayer(interaction.guildId);
      return closing || !entry?.message || entry.id !== panelId
        || (entry.shownStart && (entry.shownStart !== trackStarts.get(player) || entry.shownStart.key !== trackKey(player?.queue.current)))
        || (!isMenu && entry.message.id !== interaction.message.id);
    };
    try {
      if (expired() || !interaction.inCachedGuild()) throw new MusicError('This player panel has expired. Use `/play` to open the current player.');
      if (isMenu && action !== 'volume' && action !== 'filters') throw new MusicError('This menu is unavailable.');
      if (openingMenu) {
        const player = manager.getPlayer(interaction.guildId);
        const control = playerControls(player, manager.useable && player?.node.connected).find(item => item.action === action);
        if (!control?.enabled) throw new MusicError('This control is unavailable for the current player.');
        requireVoice(interaction, player);
        if (!menuSessions.has(player)) menuSessions.set(player, randomUUID().slice(0, 12));
        await interaction.reply(controlMenu(interaction, action, player, panelId, menuSessions.get(player)));
        return;
      }

      if (privateReply) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      else await interaction.deferUpdate();
      const result = await serialize(() => {
        if (expired()) throw new MusicError('This player panel has expired. Use the latest card.');
        const player = manager.getPlayer(interaction.guildId);
        if (isMenu && (!session || menuSessions.get(player) !== session)) throw new MusicError('This menu has expired. Open a new menu from the player.');
        return runPlayerControl({
          source: interaction, action, value: isMenu ? interaction.values[0] : undefined,
          player, manager, commands, toggleFavorite,
        });
      });
      if (privateReply) await interaction.editReply(result);
      if (isMenu) await interaction.editReply({ components: [new TextDisplayBuilder().setContent(result)] });
      void refresh(interaction.guildId);
    } catch (error) {
      const expected = error instanceof MusicError;
      if (!expected) console.warn(`Aurora player control ${action} failed.`);
      const tone = expected ? 'warning' : 'error';
      const payload = musicReply(interaction, {
        title: 'Player control unavailable', icon: tone, tone,
        description: expected ? error.message : 'Try again in a moment.',
      });
      const ephemeral = { ...payload, flags: MessageFlags.Ephemeral };
      if (privateReply && interaction.deferred) await interaction.editReply(payload).catch(() => {});
      else if (interaction.deferred || interaction.replied) await interaction.followUp(ephemeral).catch(() => {});
      else await interaction.reply(ephemeral).catch(() => {});
    }
  }

  async function close() {
    closing = true;
    clearInterval(timer);
    manager.off('trackStart', onTrackStart);
    manager.off('trackEnd', onTrackEnd);
    manager.off('queueEnd', onPlaybackEnd);
    manager.off('playerDestroy', onPlaybackEnd);
    await Promise.allSettled([...entries.values()].map(async entry => {
      await entry.pending;
      if (!entry.message) return;
      const payload = await panelPayload(entry, playerSnapshot(null), playerControls(null, false), false, render);
      await entry.message.edit({ ...payload, attachments: [] });
    }));
  }

  return { open, handle, close };
}
