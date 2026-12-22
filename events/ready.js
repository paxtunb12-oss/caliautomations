const { Events } = require('discord.js');
const scheduler = require('../services/scheduler');
const logger = require('../utils/logger');

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    logger.info(`Logged in as ${client.user.tag} in ${client.guilds.cache.size} server(s)`);
    scheduler.start(client);
  },
};
