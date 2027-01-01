import { readFileSync } from 'node:fs';
import { PermissionFlagsBits } from 'discord.js';

const { emojis } = JSON.parse(readFileSync(new URL('../aurora-emojis.json', import.meta.url), 'utf8'));
const catalog = new Map(emojis.map(emoji => [emoji.name, emoji]));

function canUseGuildEmoji(emoji) {
  if (!emoji || emoji.available === false) return false;
  const roles = emoji.roles.cache;
  return roles.size === 0 || roles.some(role => emoji.guild.members.me?.roles.cache.has(role.id));
}

export function resolveEmoji(context, name) {
  const entry = catalog.get(`aurora_${name}`);
  if (!entry) return '';

  const { client, guild } = context;
  const applicationEmoji = client?.application?.emojis?.cache.get(entry.id);
  if (applicationEmoji) return applicationEmoji.toString();

  const guildEmoji = guild?.emojis?.cache.get(entry.id);
  if (canUseGuildEmoji(guildEmoji)) return guildEmoji.toString();

  const botMember = guild?.members?.me;
  const channel = context.channel ?? context;
  const permissions = context.appPermissions ?? (botMember && channel.permissionsFor?.(botMember));
  if (permissions?.has(PermissionFlagsBits.UseExternalEmojis)) {
    const externalEmoji = client?.emojis?.cache.get(entry.id);
    if (canUseGuildEmoji(externalEmoji)) return externalEmoji.toString();
  }
  return entry.unicodeFallback || '';
}

export function withEmoji(context, name, content) {
  const emoji = resolveEmoji(context, name);
  return emoji ? `${emoji} ${content}` : content;
}
