const { REST, Routes } = require('discord.js');
const config = require('../config');
const { json } = require('./commands');

async function register() {
  const rest = new REST().setToken(config.token);
  const route = config.guildId ? Routes.applicationGuildCommands(config.clientId, config.guildId) : Routes.applicationCommands(config.clientId);
  const body = json();
  await rest.put(route, { body });
  return body.length;
}

module.exports = register;
