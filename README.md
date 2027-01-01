# Aurora

Aurora is my Discord music bot. I wanted a player that was easy to use in a busy voice channel, so the main controls sit right below the now-playing card. The queue stays in a separate view that you can page through without interrupting playback.

## Commands

| Command | What it does |
| --- | --- |
| `/play <search or link>` | Play a YouTube result, video, or playlist. |
| `/queue` | See what's playing and browse the upcoming tracks. |
| `/skip` | Skip the current track. |
| `/stop` | Clear playback and leave voice. |
| `/help` | See the commands and how to use them. |

The same commands work with `!` when Message Content Intent is enabled. Mention Aurora for a quick reminder. You can change the prefix with `DEFAULT_PREFIX`.

## Run it locally

You need Node.js 22.20 or newer, Java 17 or newer, and a Discord bot in a server you can test in. Invite it with the `bot` and `applications.commands` scopes. Give it permission to send messages, connect, and speak. **Attach Files** enables the player artwork, and **Set Voice Channel Status** lets it show the current track in voice.

1. Download [Lavalink 4.3.0](https://github.com/lavalink-devs/Lavalink/releases/tag/4.3.0) and put `Lavalink.jar` in `lavalink/`.
2. Copy `.env.example` to `.env` and `lavalink/application.example.yml` to `lavalink/application.yml`.
3. In `.env`, enter your bot token, application ID, test server ID, and a Lavalink password. The example connects to Lavalink on localhost.

Install dependencies and register slash commands in your test server.

```sh
npm ci
npm run register
```

Start Lavalink with `npm run lavalink` in one terminal. Once it is ready, start Aurora with `npm start` in another. In PowerShell, use `npm.cmd` if `npm` is blocked by your execution policy.

## Player and queue

The player shows artwork, progress, volume, playback history, and the next track. The queue lists ten tracks per page. Shuffle and Clear operate on upcoming tracks and require you to be in Aurora's voice channel. Clear asks for confirmation.

Favorites are saved locally in `.aurora/`. The card uses purple by default. Set `AURORA_ARTWORK_ACCENT=true` to use a color sampled from the artwork.

Run the local tests with `npm test`.
