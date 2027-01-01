import { EmbedBuilder, escapeMarkdown, PermissionFlagsBits } from 'discord.js';
import { withEmoji } from './emojis.js';

const accent = process.env.EMBED_COLOR?.trim().match(/^(?:#|0x)?([\da-f]{6})$/i);
const colors = { info: accent ? Number.parseInt(accent[1], 16) : 0x5865f2, warning: 0xe0a432, error: 0xdd4a55 };

const VIDEO_LABEL = String.raw`(?:official\s+(?:music\s+)?video|(?:official\s+)?(?:lyrical|lyric)(?:\s+video)?|official\s+audio|full\s+(?:video(?:\s+song)?|song)|video\s+song)`;
const bracketedVideoLabel = new RegExp(String.raw`\(\s*${VIDEO_LABEL}\s*\)|\[\s*${VIDEO_LABEL}\s*\]`, 'gi');
const separatedVideoLabel = new RegExp(String.raw`\s*[-–—:]\s*${VIDEO_LABEL}\s*(?=[-–—:])`, 'gi');
const trailingVideoLabel = new RegExp(String.raw`(?:(?:^|\s+|\s*[-–—:]+\s*)${VIDEO_LABEL}\s*)+$`, 'i');
const leadingVideoLabel = new RegExp(String.raw`^${VIDEO_LABEL}\s*[-–—:]+\s*`, 'i');

export function cleanTrackTitle(original) {
  if (typeof original !== 'string') return 'Unknown track';
  const title = original.split('|', 1)[0].trim().replace(bracketedVideoLabel, ' ')
    .replace(separatedVideoLabel, ' ').replace(leadingVideoLabel, '').replace(trailingVideoLabel, '')
    .replace(/[\s\-–—:[(]+$/, '').replace(/\s+/g, ' ').trim();
  return title ? Array.from(title).slice(0, 240).join('') : 'Unknown track';
}

export function musicReply(source, { title, description, icon, tone = 'info', fields = [] }) {
  const body = withEmoji(source, icon, description);
  const member = source.guild?.members?.me;
  const channel = source.channel ?? source;
  const permissions = source.appPermissions ?? (member && channel.permissionsFor?.(member));
  const allowedMentions = { parse: [], repliedUser: false };

  if (permissions && !permissions.has(PermissionFlagsBits.EmbedLinks)) {
    const sections = fields.map(({ name, value }) => `**${name}**\n${value}`);
    return { content: [`**${title}**`, body, ...sections].join('\n\n'), allowedMentions };
  }

  const embed = new EmbedBuilder().setColor(colors[tone]).setTitle(title).setDescription(body);
  if (fields.length) embed.addFields(fields);
  return { embeds: [embed], allowedMentions };
}

export function trackName(track) {
  const title = (track?.info?.title || 'Unknown track').replace(/\s+/g, ' ').trim();
  return escapeMarkdown(title.length > 100 ? `${title.slice(0, 99)}…` : title);
}
