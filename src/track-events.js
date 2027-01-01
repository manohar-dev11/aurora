import { musicReply, trackName } from './presentation.js';

export function attachTrackEvents(client, manager) {
  const reported = new WeakMap();

  async function notifyFailure(player, track) {
    if (!track) return;
    const requestId = track.userData?.requestId ?? track.encoded;
    if (requestId && reported.get(player) === requestId) return;
    if (requestId) reported.set(player, requestId);
    const channelId = track.userData?.textChannelId ?? player.textChannelId;
    if (!channelId) return;
    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isSendable() || channel.guildId !== player.guildId) return;
      await channel.send(musicReply(channel, {
        title: 'Playback failed', description: `Skipping **${trackName(track)}**.`, icon: 'error', tone: 'error',
      }));
    } catch {
      console.warn('Could not send the playback failure notice to Discord.');
    }
  }

  function log(event, track, detail = {}) {
    console.log(event, { track: trackName(track), ...detail });
  }

  // Read the wire events before the client advances or removes the player.
  manager.nodeManager.on('raw', (_node, payload) => {
    if (payload.op !== 'event') return;
    const player = manager.getPlayer(payload.guildId);
    const track = payload.track ?? player?.queue.current;
    switch (payload.type) {
      case 'TrackStartEvent':
        log('trackStart', track);
        break;
      case 'TrackStuckEvent':
        log('trackStuck', track, { thresholdMs: payload.thresholdMs });
        if (player) void notifyFailure(player, track);
        break;
      case 'TrackExceptionEvent':
        log('trackException', track, { severity: payload.exception?.severity });
        if (player) void notifyFailure(player, track);
        break;
      case 'TrackEndEvent':
        log('trackEnd', track, { reason: payload.reason });
        if (player && payload.reason === 'loadFailed') void notifyFailure(player, track);
        break;
    }
  });
}
