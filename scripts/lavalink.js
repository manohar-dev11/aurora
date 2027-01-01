import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const javaEnvironment = { ...process.env };
const configPath = 'lavalink/application.yml';
try {
  process.loadEnvFile('.env');
} catch {
  console.error('Lavalink requires .env in the project directory.');
  process.exit(1);
}

const jar = ['lavalink/Lavalink.jar', 'Lavalink.jar', '.lavalink/Lavalink.jar'].find(existsSync);
if (!jar) {
  console.error('Place the Lavalink 4.3.0 jar at lavalink/Lavalink.jar.');
  process.exit(1);
}

if (!existsSync(configPath)) {
  console.error('Lavalink requires lavalink/application.yml.');
  process.exit(1);
}

if (!process.env.LAVALINK_PASSWORD) {
  console.error('LAVALINK_PASSWORD is required.');
  process.exit(1);
}

const java = spawn('java', [
  '-jar', jar, `--spring.config.location=classpath:/,file:./${configPath}`,
], {
  stdio: 'inherit',
  env: {
    ...javaEnvironment,
    SERVER_PORT: process.env.LAVALINK_PORT || javaEnvironment.SERVER_PORT,
    LAVALINK_ADDRESS: process.env.LAVALINK_ADDRESS,
    LAVALINK_PASSWORD: process.env.LAVALINK_PASSWORD,
    SPOTIFY_CLIENT_ID: process.env.SPOTIFY_CLIENT_ID,
    SPOTIFY_CLIENT_SECRET: process.env.SPOTIFY_CLIENT_SECRET,
  },
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => java.kill(signal));
}
java.on('error', () => {
  console.error('Could not launch Java. Check that Java is installed and on PATH.');
  process.exitCode = 1;
});
java.on('exit', (code, signal) => {
  process.exitCode = code ?? (signal === 'SIGINT' ? 130 : 1);
});
