export class ConfigurationError extends Error {}

function required(name) {
  const value = process.env[name];
  if (!value?.trim()) throw new ConfigurationError(`${name} is required.`);
  return value;
}

function snowflake(name) {
  const value = required(name).trim();
  if (!/^\d{17,20}$/.test(value)) throw new ConfigurationError(`${name} must be a Discord ID.`);
  return value;
}

export function discordConfig() {
  return {
    token: required('DISCORD_TOKEN').trim(),
    clientId: snowflake('DISCORD_CLIENT_ID'),
    guildId: snowflake('DISCORD_DEV_GUILD_ID'),
    prefix: process.env.DEFAULT_PREFIX?.trim() || '!',
  };
}

export function lavalinkConfig() {
  const port = Number(process.env.LAVALINK_PORT || 2333);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigurationError('LAVALINK_PORT must be a valid TCP port.');
  }
  const secure = (process.env.LAVALINK_SECURE || 'false').trim().toLowerCase();
  if (secure !== 'true' && secure !== 'false') {
    throw new ConfigurationError('LAVALINK_SECURE must be true or false.');
  }
  return {
    host: process.env.LAVALINK_HOST || '127.0.0.1',
    port,
    secure: secure === 'true',
    authorization: required('LAVALINK_PASSWORD'),
    id: process.env.LAVALINK_ID || 'local',
  };
}
