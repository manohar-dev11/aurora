import { SlashCommandBuilder } from 'discord.js';
import { musicReply, trackName } from '../presentation.js';
import { MusicError, requireVoice } from '../voice.js';

export const data = new SlashCommandBuilder().setName('skip').setDescription('Skip the current track');

export async function execute(interaction, manager) {
  const player = manager.getPlayer(interaction.guildId);
  if (!player?.queue.current) throw new MusicError('Nothing is playing.');
  requireVoice(interaction, player);
  const track = player.queue.current;
  if (player.queue.tracks.length) await player.skip();
  else await player.stopPlaying(false, false);
  return musicReply(interaction, { title: 'Track skipped', description: `**${trackName(track)}**`, icon: 'next' });
}
