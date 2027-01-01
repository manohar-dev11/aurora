import { SlashCommandBuilder } from 'discord.js';
import { musicReply } from '../presentation.js';
import { MusicError, requireVoice } from '../voice.js';

export const data = new SlashCommandBuilder().setName('stop')
  .setDescription('Stop playback, clear the queue, and leave voice');

export async function execute(interaction, manager) {
  const player = manager.getPlayer(interaction.guildId);
  if (!player) throw new MusicError('There is no active player.');
  requireVoice(interaction, player);
  await player.destroy();
  return musicReply(interaction, { title: 'Playback stopped', description: 'Cleared the queue and left voice.', icon: 'stop' });
}
