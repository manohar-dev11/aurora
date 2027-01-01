import { SlashCommandBuilder } from 'discord.js';
import { openQueue } from '../queue-view.js';

export const data = new SlashCommandBuilder().setName('queue').setDescription('Show the current track and what is next');

export async function execute(source, manager) {
  return openQueue(source, manager);
}
