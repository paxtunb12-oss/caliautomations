const { Events } = require('discord.js');
const { enforce } = require('../services/globalbans');
const logger = require('../utils/logger');

module.exports = {
  name: Events.GuildMemberAdd,
  execute: (member) => enforce(member).catch((e) => logger.error('Global ban enforcement failed', e)),
};
