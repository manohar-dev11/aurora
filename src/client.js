import { Client, Events, GatewayIntentBits } from 'discord.js';
import { LavalinkManager } from 'lavalink-client';
import { lavalinkConfig } from './config.js';
import { attachTrackEvents } from './track-events.js';
import { attachVoiceStatus } from './voice-status.js';

export function createMusicClient({ messageContent = false } = {}) {
  const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildExpressions, GatewayIntentBits.GuildMessages];
  if (messageContent) intents.push(GatewayIntentBits.MessageContent);
  const client = new Client({
    intents,
    allowedMentions: { parse: [], repliedUser: false },
  });
  const manager = new LavalinkManager({
    nodes: [lavalinkConfig()],
    sendToShard: async (guildId, payload) => {
      if (payload.op === 4 && payload.d.channel_id === null) await clearVoiceStatus(guildId);
      return client.guilds.cache.get(guildId)?.shard.send(payload);
    },
    autoSkip: true,
    catchLifeCycleRejections: true,
    playerOptions: {
      defaultSearchPlatform: 'ytsearch',
      maxErrorsPerTime: { threshold: 0 },
      onEmptyQueue: { destroyAfterMs: 30_000 },
    },
  });
  const clearVoiceStatus = attachVoiceStatus(client, manager);

  const pendingVoiceServers = new WeakMap();
  async function forwardPacket(packet) {
    const player = manager.getPlayer(packet.d?.guild_id);
    if (packet.t === 'VOICE_SERVER_UPDATE' && player) {
      if (!packet.d.endpoint) {
        pendingVoiceServers.delete(player);
        return;
      }
      // The server packet can arrive before Discord provides the session ID.
      if (!player.voice?.sessionId) {
        pendingVoiceServers.set(player, packet);
        return;
      }
    }

    await manager.sendRawData(packet);
    if (packet.t !== 'VOICE_STATE_UPDATE' || !player || packet.d.user_id !== client.user?.id) return;
    const pending = pendingVoiceServers.get(player);
    pendingVoiceServers.delete(player);
    if (pending && packet.d.channel_id && manager.getPlayer(player.guildId) === player) {
      await manager.sendRawData(pending);
    }
  }

  client.on(Events.Raw, packet => {
    void forwardPacket(packet).catch(() => console.warn('Lavalink could not process a voice update.'));
  });
  client.on(Events.Error, () => console.warn('Discord client reported an error.'));
  manager.nodeManager.on('connect', () => console.log('Lavalink connected.'));
  manager.nodeManager.on('error', () => console.warn('Lavalink node reported an error.'));
  manager.nodeManager.on('disconnect', () => console.warn('Lavalink disconnected.'));
  attachTrackEvents(client, manager);
  return { client, manager };
}
