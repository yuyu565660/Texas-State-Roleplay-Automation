# San Francisco Roleplay Automation

This is a separate Discord bot repository. It does not replace or delete files from the original San Francisco Roleplay bot.

## Requirements

- Node.js 24.x (use the same major version on your host and local machine)
- A Discord application/bot with the required intents enabled
- The repository's tracked `config.json`
- Host environment variables configured outside GitHub

## Install and run

```sh
npm install
npm start
```

The package start script runs `node start.js`, which loads `index.js`. The bot needs the full repository tree, not only the `commands/` directory: startup loads JavaScript files from `commands/` and `events/` and imports supporting modules such as `utils/persistenceManager.js`.

## Required environment variables

Set these in the hosting provider's environment settings. Do not commit a real `.env` file or any tokens/keys.

- `TOKEN` — Discord bot token (required)
- `CLIENT_ID` — Discord application ID (required by startup; may fall back to `config.json`)
- `GUILD_ID` — Discord server ID (required by startup; may fall back to `config.json`)
- `PORT` — optional HTTP listener port; defaults to `3000`
- `ERLC_SERVER_KEY` — required for vehicle, wanted, low-letter, emergency-call, livery, and team-ban monitoring
- `ERLC_GLOBAL_KEY` — additionally required for livery and team-ban command actions
- `MELONLY_API_KEY` — optional; required for Roblox-to-Discord lookup in the ER:LC security webhook
- `GROQ_API_KEY` — optional; required for the Groq-powered `/response` command

See `.env.example` for a placeholder template. Environment variables should be configured separately for each bot deployment.

## Deploy slash commands

```sh
npm run deploy
```

Run this only after configuring the correct bot token and verifying the application/server IDs. `CLIENT_ID` must identify the same Discord application that issued `TOKEN`; otherwise Discord returns error 20012. Both values can be set in the host environment, overriding `config.json`. The running bot checks the token's application ID before attempting startup deployment.

## Host setup

Configure the host to install dependencies with `npm install` and start with `npm start`. Enable automatic restart on process exit and persistent storage if the bot's data/backup files must survive restarts. Run only one instance of this bot against the same data directory; the process lock is a safeguard, not a hosting service.

## Branding validation

Run `npm run brand-check` to scan active text files and paths for outdated project branding. The archived files `database/lowLetterLogs.json` and `database/vehicleLogs.json` are intentionally excluded so historical entries keep their original wording.

## Two-bot plan

Keep this repository and the original bot repository separate. Do not copy tokens, `.env` files, private keys, or Jarvis features. When integrating the bots later, use a deliberate shared interface (for example, a scoped webhook or authenticated service) instead of having both bots independently handle the same Discord interaction.

## Verification status

A successful GitHub commit does not prove the bot is online. After deployment, check the host logs for a successful Discord login, command/event loading, and slash-command deployment. Test important commands and event flows in a test server before relying on them.
