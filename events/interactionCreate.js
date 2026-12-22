const { Events } = require('discord.js');
const { canUse } = require('../services/permissions');
const { reply, UserError } = require('../utils/ui');
const logger = require('../utils/logger');

const cooldowns = new Map();

async function route(i) {
  if (!i.inCachedGuild()) {
    if (i.isRepliable()) await reply(i, 'Unavailable', 'Use this inside a server.');
    return;
  }
  const { commands, components } = i.client;
  if (i.isAutocomplete()) {
    const cmd = commands.get(i.commandName);
    const sub = i.options.getSubcommand(false);
    const key = sub ? (cmd.key?.(sub) ?? `${i.commandName} ${sub}`) : i.commandName;
    const level = typeof cmd.level === 'object' ? cmd.level[sub] : cmd.level;
    return canUse(i.member, key, level) ? cmd.autocomplete(i) : i.respond([]);
  }
  if (i.isChatInputCommand()) {
    const cmd = commands.get(i.commandName);
    if (!cmd) throw new UserError('That command is out of date. Try again shortly.');
    const sub = i.options.getSubcommand(false);
    const key = sub ? (cmd.key?.(sub) ?? `${i.commandName} ${sub}`) : i.commandName;
    const pick = (v) => (typeof v === 'object' ? v[sub] : v);
    if (!canUse(i.member, key, pick(cmd.level), pick(cmd.floor))) throw new UserError('You do not have permission to use this command.');
    if (cmd.cooldown) {
      const id = `${i.guildId}:${i.user.id}:${key}`;
      const wait = (cooldowns.get(id) || 0) - Date.now();
      if (wait > 0) throw new UserError(`Please wait ${Math.ceil(wait / 1000)}s before using this again.`);
      cooldowns.set(id, Date.now() + cmd.cooldown * 1000);
    }
    return cmd.execute(i);
  }
  if (i.isMessageComponent() || i.isModalSubmit()) {
    const [prefix, ...args] = i.customId.split(':');
    const handler = components.get(prefix);
    if (handler) return handler(i, args);
  }
}

module.exports = {
  name: Events.InteractionCreate,
  async execute(i) {
    try {
      await route(i);
    } catch (err) {
      const known = err instanceof UserError;
      if (!known) logger.error(`Interaction ${i.commandName || i.customId} failed`, err);
      if (!i.isRepliable()) return;
      const text = known ? err.message : err.code === 50013 ? 'I am missing a Discord permission for that action. Check my role and channel permissions.' : 'Something went wrong. The error has been logged.';
      try {
        if (i.deferred && !i.replied && !i.isMessageComponent()) await i.editReply({ content: text });
        else await reply(i, 'Unable to complete', text, 'danger');
      } catch (e) {
        logger.error('Could not send the error reply', e.message);
      }
    }
  },
};
