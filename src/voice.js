import { ChannelType, PermissionFlagsBits } from 'discord.js';

export class MusicError extends Error {}

export function requireVoice(interaction, player) {
  const channel = interaction.member?.voice.channel;
  if (channel?.type !== ChannelType.GuildVoice) {
    throw new MusicError('Join a voice channel first.');
  }
  if (player?.voiceChannelId && player.voiceChannelId !== channel.id) {
    throw new MusicError('Join my voice channel to control playback.');
  }
  return channel;
}

export function canJoin(channel) {
  return channel.joinable && channel.permissionsFor(channel.guild.members.me)?.has(PermissionFlagsBits.Speak);
}
