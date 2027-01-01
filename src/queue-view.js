import { randomUUID } from 'node:crypto';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, escapeMarkdown, MessageFlags,
  resolvePartialEmoji, SeparatorBuilder, TextDisplayBuilder,
} from 'discord.js';
import { resolveEmoji, withEmoji } from './emojis.js';
import { auroraPurple, durationLabel } from './music-card.js';
import { cleanTrackTitle } from './presentation.js';
import { MusicError, requireVoice } from './voice.js';

export const queueControlPrefix = 'aurora-queue:';
const pageSize = 10;
const viewLifetime = 15 * 60_000;
const viewsByManager = new WeakMap();
const allowedMentions = { parse: [], repliedUser: false };

function trackDuration(track) {
  const length = track?.info?.duration ?? track?.info?.length;
  return !track?.info?.isStream && Number.isFinite(length) && length > 0 ? length : 0;
}

function trackLine(track) {
  const characters = Array.from(cleanTrackTitle(track.info?.title));
  const short = characters.length > 45 ? `${characters.slice(0, 44).join('').trimEnd()}…` : characters.join('');
  const text = escapeMarkdown(short, { maskedLink: false }).replace(/\[|\]/g, '\\$&');
  const length = trackDuration(track);
  const duration = track.info?.isStream ? 'LIVE' : length ? durationLabel(length) : '—';
  const { uri, sourceName, identifier } = track.info ?? {};
  const youtubeUrl = sourceName === 'youtube' && /^[\w-]{11}$/.test(identifier)
    ? `https://www.youtube.com/watch?v=${identifier}` : null;
  let title = text;
  try {
    const url = new URL(uri || youtubeUrl);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && url.href.length <= 1_000) {
      title = `[${text}](<${url.href.replace(/[<>\\]/g, encodeURIComponent)}>)`;
    }
  } catch {
    // The queue can contain tracks with no public link.
  }
  return `${title} · \`${duration}\``;
}

function button(source, view, action, label, icon, disabled = false, style = ButtonStyle.Secondary) {
  const component = new ButtonBuilder().setLabel(label).setStyle(style).setDisabled(disabled)
    .setCustomId(`${queueControlPrefix}${view.id}:${view.revision}:${action}`);
  const emoji = resolvePartialEmoji(resolveEmoji(source, icon));
  if (emoji) component.setEmoji(emoji);
  return component;
}

function text(content) {
  return new TextDisplayBuilder().setContent(content);
}

function renderQueue(source, view, player, notice) {
  const upcoming = player?.queue.tracks ?? [];
  const count = upcoming.length;
  const pages = Math.max(1, Math.ceil(count / pageSize));
  view.page = Math.max(0, Math.min(view.page, pages - 1));
  const start = view.page * pageSize;
  const total = durationLabel(upcoming.reduce((sum, track) => sum + trackDuration(track), 0));
  const unknown = upcoming.some(track => !trackDuration(track));
  const heading = withEmoji(source, 'queue', 'Playback queue');
  const current = player?.queue.current;
  const container = new ContainerBuilder().setAccentColor(Number.parseInt(auroraPurple.slice(1), 16))
    .addTextDisplayComponents(text(`## ${heading}\n**${count} upcoming ${count === 1 ? 'track' : 'tracks'}** · ${total}${unknown ? ' known' : ' total'}`))
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(text(`**Now Playing**\n${current ? trackLine(current) : 'Nothing is playing.'}`))
    .addSeparatorComponents(new SeparatorBuilder());

  const lines = upcoming.slice(start, start + pageSize).map((track, index) => `${start + index + 1}\\. ${trackLine(track)}`);
  let section = '**Up next**';
  for (const line of lines) {
    if (section.length + line.length > 3_500) {
      container.addTextDisplayComponents(text(section));
      section = line;
    } else section += `\n${line}`;
  }
  container.addTextDisplayComponents(text(lines.length ? section : '**Up next**\nThe queue is empty.'));
  if (notice) container.addTextDisplayComponents(text(notice));

  const controls = view.confirmation
    ? [button(source, view, 'confirm', 'Clear upcoming', 'stop', false, ButtonStyle.Danger),
      button(source, view, 'cancel', 'Cancel', 'back')]
    : [button(source, view, 'previous', 'Previous', 'previous', view.page === 0),
      button(source, view, 'next', 'Next', 'next', view.page + 1 >= pages),
      button(source, view, 'shuffle', 'Shuffle', 'shuffle', count < 2 || !player?.voiceChannelId),
      button(source, view, 'clear', 'Clear', 'stop', !count || !player?.voiceChannelId, ButtonStyle.Danger)];
  if (view.confirmation) {
    container.addTextDisplayComponents(text('**Clear the upcoming queue?** The current track will keep playing.'));
  } else if (pages > 1) {
    container.addTextDisplayComponents(text(`-# Page ${view.page + 1} of ${pages}`));
  }
  container.addActionRowComponents(new ActionRowBuilder().addComponents(controls));
  return { components: [container], allowedMentions };
}

export function openQueue(source, manager) {
  let views = viewsByManager.get(manager);
  if (!views) {
    views = new Map();
    viewsByManager.set(manager, views);
  }
  const now = Date.now();
  for (const [id, view] of views) if (view.expires <= now) views.delete(id);
  if (views.size >= 128) views.delete(views.keys().next().value);
  const player = manager.getPlayer(source.guildId);
  const view = { id: randomUUID(), guildId: source.guildId, player, page: 0, revision: 0, expires: now + viewLifetime };
  views.set(view.id, view);
  return { ...renderQueue(source, view, player), flags: MessageFlags.IsComponentsV2 };
}

export async function handleQueueButton(interaction, manager, serialize) {
  try {
    await interaction.deferUpdate();
    const payload = await serialize(async () => {
      const [, id, revision, action] = interaction.customId.split(':');
      const view = viewsByManager.get(manager)?.get(id);
      const player = manager.getPlayer(interaction.guildId);
      if (!view || view.guildId !== interaction.guildId || view.expires <= Date.now()
          || String(view.revision) !== revision || view.player !== player
          || (view.messageId && view.messageId !== interaction.message.id)) {
        throw new MusicError('This queue card is out of date. Open `/queue` or use the Queue button again.');
      }
      const upcoming = player?.queue.tracks ?? [];
      const confirmation = view.confirmation;
      const expired = confirmation && confirmation.expires <= Date.now();
      if (!expired && ['shuffle', 'clear', 'confirm'].includes(action)) {
        if (!player?.voiceChannelId) throw new MusicError('There is no active voice channel for this queue.');
        requireVoice(interaction, player);
      }

      let notice;
      if (expired) {
        view.confirmation = null;
        notice = 'Confirmation expired. Choose Clear to try again.';
      } else if (action === 'confirm' || action === 'cancel') {
        if (confirmation?.userId !== interaction.user.id) throw new MusicError('Only the person who requested Clear can answer this confirmation.');
        view.confirmation = null;
        if (action === 'confirm') {
          if (upcoming.length !== confirmation.tracks.length
              || upcoming.some((track, index) => confirmation.tracks[index] !== track)) {
            notice = 'The queue changed. Review it and choose Clear again.';
          } else {
            await player.queue.splice(0, upcoming.length);
            notice = 'Upcoming tracks cleared.';
          }
        }
      } else if (action === 'clear' && upcoming.length) {
        view.confirmation = { userId: interaction.user.id, tracks: [...upcoming], expires: Date.now() + 30_000 };
      } else if (action === 'shuffle' && upcoming.length > 1) {
        await player.queue.shuffle();
      } else if (action === 'previous' || action === 'next') {
        view.page += action === 'previous' ? -1 : 1;
      }
      view.messageId = interaction.message.id;
      view.revision++;
      return renderQueue(interaction, view, player, notice);
    });
    await interaction.editReply(payload);
  } catch (error) {
    const expected = error instanceof MusicError;
    if (!expected) console.warn('Could not update the Aurora queue.', error.code ?? error.name);
    const response = {
      content: expected ? error.message : 'Could not update the queue. Open `/queue` and try again.',
      flags: MessageFlags.Ephemeral, allowedMentions,
    };
    if (interaction.deferred) await interaction.followUp(response).catch(() => {});
    else await interaction.reply(response).catch(() => {});
  }
}
