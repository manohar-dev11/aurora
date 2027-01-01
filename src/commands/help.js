import { escapeMarkdown, SlashCommandBuilder } from 'discord.js';
import { musicReply } from '../presentation.js';

export const data = new SlashCommandBuilder().setName('help').setDescription('Show how to use Aurora’s music commands');

export async function execute(source, _manager, { prefix, messageContent }) {
  const text = messageContent
    ? `Use the **${escapeMarkdown(prefix)}** prefix, for example **${escapeMarkdown(`${prefix}play`)}**.`
    : 'Mention me and type `play <search or link>`.';
  return musicReply(source, {
    title: 'Aurora Music', icon: 'help', description: 'Join a voice channel and use `/play` to open the player panel.',
    fields: [
      { name: 'Playback', value: '`/play <search or link>` — Add a track\n`/skip` — Skip the current track\n`/stop` — Clear the queue and leave voice', inline: true },
      { name: 'Queue and help', value: '`/queue` — View the track list\n`/help` — View this guide', inline: true },
      { name: 'Text commands', value: text },
    ],
  });
}
