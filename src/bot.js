import { ApplicationFlagsBitField, Events, MessageFlags, REST, Routes } from 'discord.js';
import { createMusicClient } from './client.js';
import { ConfigurationError, discordConfig } from './config.js';
import { loadCommands } from './load-commands.js';
import { parseMessageCommand } from './message-command.js';
import { playerControlPrefix } from './player-controls.js';
import { createPlayerPanels } from './player-panel.js';
import { musicReply } from './presentation.js';
import { handleQueueButton, queueControlPrefix } from './queue-view.js';
import { MusicError } from './voice.js';

async function canReadMessageContent(token) {
  try {
    const rest = new REST({ version: '10', retries: 0, timeout: 5_000 }).setToken(token);
    const application = await rest.get(Routes.oauth2CurrentApplication());
    return new ApplicationFlagsBitField(application.flags).any(['GatewayMessageContent', 'GatewayMessageContentLimited']);
  } catch {
    return false;
  }
}

async function main() {
  const { token, clientId, guildId, prefix } = discordConfig();
  const commands = await loadCommands();
  const messageContent = await canReadMessageContent(token);
  const { client, manager } = createMusicClient({ messageContent });
  let pendingCommand = Promise.resolve();
  let closing = false;
  const panels = createPlayerPanels({ manager, commands, serialize });

  function serialize(operation) {
    const result = pendingCommand.then(operation);
    pendingCommand = result.catch(() => {});
    return result;
  }

  async function runCommand(source, command, query) {
    try {
      const reply = await serialize(() => command.execute(source, manager, { query, prefix, messageContent }));
      if (command.data.name === 'play') void panels.open(source.channel, source.guildId);
      return reply;
    } catch (error) {
      const expected = error instanceof MusicError;
      if (!expected) console.warn(`Command ${command.data.name} failed.`);
      const message = expected ? error.message : 'The command failed. Try again in a moment.';
      const tone = expected ? 'warning' : 'error';
      return musicReply(source, { title: 'Command unavailable', description: message, icon: tone, tone });
    }
  }

  async function shutdown(exitCode) {
    if (closing) return;
    closing = true;
    const deadline = setTimeout(() => process.exit(1), 5_000);
    await Promise.allSettled([...manager.players.values()].map(player => player.destroy()));
    await panels.close();
    await client.destroy();
    clearTimeout(deadline);
    process.exit(exitCode);
  }

  client.once(Events.ClientReady, async readyClient => {
    if (readyClient.user.id !== clientId || !readyClient.guilds.cache.has(guildId)) {
      console.error('The bot identity or test-server membership does not match the configuration.');
      await shutdown(1);
      return;
    }
    void readyClient.application.emojis.fetch().catch(() => {});
    try {
      await manager.init({ id: readyClient.user.id, username: readyClient.user.username });
      console.log('Discord gateway ready for the test server.');
      if (!messageContent) console.log('Text prefix unavailable. Slash commands and bot mentions are available.');
    } catch {
      console.error('Lavalink initialization failed.');
      await shutdown(1);
    }
  });

  client.on(Events.InteractionCreate, async interaction => {
    if (closing || interaction.guildId !== guildId) return;
    if (interaction.isButton() && interaction.customId.startsWith(queueControlPrefix)) {
      await handleQueueButton(interaction, manager, serialize);
      return;
    }
    if ((interaction.isButton() || interaction.isStringSelectMenu()) && interaction.customId.startsWith(playerControlPrefix)) {
      await panels.handle(interaction);
      return;
    }
    if (!interaction.isChatInputCommand()) return;
    const command = commands.get(interaction.commandName);
    if (!command) return;

    try {
      if (!interaction.inCachedGuild()) {
        await interaction.reply({
          ...musicReply(interaction, {
            title: 'Starting up', description: 'The test server is still loading.', icon: 'loading',
          }),
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await interaction.deferReply();
      await interaction.editReply(await runCommand(interaction, command));
    } catch {
      console.warn('Could not send a slash command reply.');
    }
  });

  client.on(Events.MessageCreate, async message => {
    if (closing || message.guildId !== guildId || message.author.bot || message.webhookId) return;
    const { mentioned, name, query } = parseMessageCommand(message.content, messageContent ? prefix : null, clientId);
    const command = commands.get(name);
    if (!command && !mentioned) return;

    try {
      const content = command
        ? await runCommand(message, command, query)
        : musicReply(message, {
          title: 'Aurora Music', icon: 'headphones',
          description: 'Use `/play` to add a track or `/help` to see all commands.',
        });
      await message.reply(content);
    } catch {
      console.warn('Could not send a text command or mention reply.');
    }
  });

  process.once('SIGINT', () => void shutdown(0));
  process.once('SIGTERM', () => void shutdown(0));
  try {
    await client.login(token);
  } catch (error) {
    console.error('Discord login failed.', error.status ?? error.code ?? error.name);
    await shutdown(1);
  }
}

main().catch(error => {
  console.error(error instanceof ConfigurationError ? error.message : 'Bot startup failed.');
  process.exit(1);
});
