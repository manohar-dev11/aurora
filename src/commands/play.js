import { randomUUID } from 'node:crypto';
import { SlashCommandBuilder } from 'discord.js';
import { musicReply, trackName } from '../presentation.js';
import { canJoin, MusicError, requireVoice } from '../voice.js';

const MAX_SEARCH_DURATION = 15 * 60_000;
const NON_MUSIC_TITLE = /\b(?:(?:full|complete)[\s-]+(?:movie|film)|juke[\s-]*box(?:es)?)\b/i;

export const data = new SlashCommandBuilder().setName('play')
  .setDescription('Play a YouTube result or add it to the queue')
  .addStringOption(option => option.setName('query').setDescription('YouTube search or link')
    .setRequired(true).setMaxLength(500));

export async function execute(interaction, manager, { query: requestedTrack = interaction.options?.getString('query') ?? '' } = {}) {
  const guildId = interaction.guildId;
  let player = manager.getPlayer(guildId);
  requireVoice(interaction, player);
  if (!manager.useable) throw new MusicError('The audio server is unavailable. Try again in a moment.');

  const query = requestedTrack.trim();
  if (!query) throw new MusicError('Enter a YouTube search or link.');
  if (query.length > 500) throw new MusicError('Keep the YouTube search or link to 500 characters or fewer.');
  const node = player?.node ?? manager.nodeManager.leastUsedNodes()[0];
  const result = await node.search({ query, source: 'ytsearch' }, { id: (interaction.user ?? interaction.author).id });
  if (result.loadType === 'error') throw new MusicError('YouTube could not load that request. Try again.');
  const tracks = result.tracks.filter(track => track.info.sourceName === 'youtube');
  const textSearch = result.loadType === 'search' && !/^https?:\/\//i.test(query);
  const candidate = textSearch ? tracks.find(({ info }) => {
    const duration = info.duration ?? info.length ?? 0;
    return duration <= MAX_SEARCH_DURATION && !NON_MUSIC_TITLE.test(info.title);
  }) : tracks[0];
  const selected = result.loadType === 'playlist' ? tracks : candidate ? [candidate] : [];
  if (!selected.length) throw new MusicError('No playable YouTube results found.');

  player = manager.getPlayer(guildId);
  const voice = requireVoice(interaction, player);
  const created = !player;
  if (created && !canJoin(voice)) throw new MusicError('I need permission to join and speak in that channel.');
  player ??= manager.createPlayer({
    guildId, voiceChannelId: voice.id, textChannelId: interaction.channelId, selfDeaf: true,
  });
  for (const track of selected) {
    track.userData = { ...track.userData, requestId: randomUUID(), textChannelId: interaction.channelId };
  }

  try {
    if (!player.connected) await player.connect();
    const idle = !player.playing && !player.paused && !player.queue.current;
    await player.queue.add(selected);
    if (idle) await player.play();
  } catch (error) {
    if (created) await player.destroy().catch(() => {});
    throw error;
  }

  const description = selected.length === 1 ? `**${trackName(selected[0])}**` : `${selected.length} tracks`;
  return musicReply(interaction, { title: 'Added to queue', description, icon: 'play' });
}
