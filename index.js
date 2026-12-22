const fs = require('node:fs');
const path = require('node:path');
const { Client, GatewayIntentBits } = require('discord.js');
const config = require('./config');
const db = require('./database');
const logger = require('./utils/logger');
const { load } = require('./handlers/commands');
const register = require('./handlers/register');
const scheduler = require('./services/scheduler');

async function main() {
  config.validate();
  db.init();

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
    allowedMentions: { parse: [] },
  });
  const { commands, components, keys } = load();
  Object.assign(client, { commands, components, commandKeys: keys });

  for (const file of fs.readdirSync(path.join(__dirname, 'events'))) {
    const event = require(`./events/${file}`);
    client[event.once ? 'once' : 'on'](event.name, (...args) => event.execute(...args));
  }
  client.on('error', (e) => logger.error('Client error', e));

  if (config.autoDeploy) logger.info(`Registered ${await register()} commands`);

  const shutdown = async (signal) => {
    logger.info(`${signal} received, shutting down`);
    scheduler.stop();
    await client.destroy();
    db.close();
    process.exit(0);
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (e) => logger.error('Unhandled rejection', e));

  await client.login(config.token);
}

main().catch((e) => { logger.error('Startup failed', e); process.exit(1); });
