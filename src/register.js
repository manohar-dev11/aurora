import { REST, Routes } from 'discord.js';
import { ConfigurationError, discordConfig } from './config.js';
import { loadCommands } from './load-commands.js';

try {
  const { token, clientId, guildId } = discordConfig();
  const commands = await loadCommands();
  const rest = new REST({ version: '10', retries: 1, timeout: 10_000 }).setToken(token);
  const route = Routes.applicationGuildCommands(clientId, guildId);
  for (const { data } of commands.values()) {
    await rest.post(route, { body: data.toJSON() });
  }

  const registered = await rest.get(route);
  const names = registered.filter(command => command.type === 1 && commands.has(command.name))
    .map(command => command.name).sort();
  if (names.length !== commands.size) throw new Error('Guild command verification failed.');
  console.log(`Verified in the test server: ${names.map(name => `/${name}`).join(', ')}`);
} catch (error) {
  if (error instanceof ConfigurationError) console.error(error.message);
  else console.error('Could not register or verify the test-server commands.', error.status ?? error.code ?? error.name);
  process.exitCode = 1;
}
