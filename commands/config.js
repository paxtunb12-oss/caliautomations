const { SlashCommandBuilder, ChannelType } = require('discord.js');
const db = require('../database');
const config = require('../config');
const { memberRank, rank } = require('../services/permissions');
const { audit } = require('../services/logs');
const { reply, modal, UserError } = require('../utils/ui');

const CHANNELS = ['applications', 'appeals', 'ra', 'reports', 'sessions', 'ticketcategory'];
const ROLES = ['staff', 'ra', 'onduty', 'session'];
const TEXTS = ['server_name', 'join_code', 'onboarding', 'info_intro', 'session-start_message', 'session-low_message'];
const choices = (list) => list.map((v) => ({ name: v, value: v }));
const str = (name, description, list) => (o) => {
  o.setName(name).setDescription(description).setRequired(true);
  return list ? o.addChoices(...choices(list)) : o;
};

module.exports = {
  data: new SlashCommandBuilder().setName('config').setDescription('Configure California Automations')
    .addSubcommand((s) => s.setName('view').setDescription('Show settings'))
    .addSubcommand((s) => s.setName('level').setDescription('Map a role to a permission level')
      .addStringOption(str('level', 'Level', config.levels.slice(1))).addRoleOption((o) => o.setName('role').setDescription('Role').setRequired(true))
      .addBooleanOption((o) => o.setName('remove').setDescription('Remove mapping')))
    .addSubcommand((s) => s.setName('command-access').setDescription('Limit a command to chosen roles')
      .addStringOption((o) => o.setName('command').setDescription('e.g. shift end').setRequired(true).setAutocomplete(true))
      .addRoleOption((o) => o.setName('role').setDescription('Leave empty to reset')))
    .addSubcommand((s) => s.setName('channel').setDescription('Set a feature channel')
      .addStringOption(str('purpose', 'Purpose', CHANNELS))
      .addChannelOption((o) => o.setName('channel').setDescription('Channel or ticket category').setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildCategory)))
    .addSubcommand((s) => s.setName('log').setDescription('Set a log channel')
      .addStringOption(str('category', 'Category', config.logCategories))
      .addChannelOption((o) => o.setName('channel').setDescription('Channel').setRequired(true).addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((s) => s.setName('role').setDescription('Set a feature role')
      .addStringOption(str('purpose', 'Purpose', ROLES)).addRoleOption((o) => o.setName('role').setDescription('Role').setRequired(true)))
    .addSubcommand((s) => s.setName('text').setDescription('Set server text').addStringOption(str('setting', 'Setting', TEXTS))
      .addStringOption((o) => o.setName('value').setDescription('Value').setRequired(true).setMaxLength(1500)))
    .addSubcommand((s) => s.setName('info-section').setDescription('Add, edit or remove an information section')
      .addStringOption((o) => o.setName('title').setDescription('Title').setRequired(true).setMaxLength(45))
      .addBooleanOption((o) => o.setName('remove').setDescription('Remove it')))
    .addSubcommand((s) => s.setName('global-bans').setDescription('Join or leave global ban sync')
      .addBooleanOption((o) => o.setName('enabled').setDescription('Participate').setRequired(true))),
  level: 'executive',
  autocomplete(i) {
    const typed = i.options.getFocused().toLowerCase();
    return i.respond(i.client.commandKeys.filter((k) => k.includes(typed)).slice(0, 25).map((k) => ({ name: k, value: k })));
  },
  async execute(i) {
    const sub = i.options.getSubcommand();
    const g = i.guildId;
    const o = i.options;
    let done;
    if (sub === 'view') {
      const lines = [
        ...db.all('SELECT * FROM level_roles WHERE guild_id=?', g).map((r) => `${r.level}: <@&${r.role_id}>`),
        ...db.all('SELECT * FROM command_roles WHERE guild_id=?', g).map((r) => `/${r.command}: <@&${r.role_id}>`),
        ...db.all('SELECT * FROM settings WHERE guild_id=?', g).map((r) => `${r.key}: ${r.key.startsWith('role_') ? `<@&${r.value}>` : r.key.startsWith('log_') || r.key.startsWith('channel_') ? `<#${r.value}>` : r.value.slice(0, 100)}`),
      ];
      return reply(i, 'Configuration', lines.join('\n') || 'Nothing configured yet.');
    }
    if (sub === 'level') {
      const level = o.getString('level');
      const role = o.getRole('role');
      if (role.id === g) throw new UserError('You cannot use @everyone.');
      if (rank(level) >= rank('executive') && memberRank(i.member) < rank('owner')) throw new UserError('Only the owner can change Executive and Owner roles.');
      if (o.getBoolean('remove')) db.run('DELETE FROM level_roles WHERE guild_id=? AND level=? AND role_id=?', g, level, role.id);
      else db.run('INSERT OR IGNORE INTO level_roles VALUES (?,?,?)', g, level, role.id);
      done = `${role.name} ${o.getBoolean('remove') ? 'removed from' : 'mapped to'} ${level}.`;
    } else if (sub === 'command-access') {
      const command = o.getString('command');
      if (!i.client.commandKeys.includes(command)) throw new UserError('Unknown command.');
      if (command.startsWith('config') && memberRank(i.member) < rank('owner')) throw new UserError('Only the owner can change access to /config.');
      const role = o.getRole('role');
      if (role) db.run('INSERT OR IGNORE INTO command_roles VALUES (?,?,?)', g, command, role.id);
      else db.run('DELETE FROM command_roles WHERE guild_id=? AND command=?', g, command);
      done = role ? `/${command} is limited to the listed roles, including ${role.name}.` : `/${command} reset to its default.`;
    } else if (sub === 'channel' || sub === 'log') {
      const key = sub === 'log' ? `log_${o.getString('category')}` : `channel_${o.getString('purpose')}`;
      const channel = o.getChannel('channel');
      if (sub === 'channel' && (o.getString('purpose') === 'ticketcategory') !== (channel.type === ChannelType.GuildCategory)) throw new UserError('Use a category for ticketcategory, and a text channel for everything else.');
      db.setSetting(g, key, channel.id);
      done = `${key} set to <#${channel.id}>.`;
    } else if (sub === 'role') {
      const role = o.getRole('role');
      if (role.managed || role.id === g) throw new UserError('That role cannot be assigned.');
      if (i.user.id !== i.guild.ownerId && role.comparePositionTo(i.member.roles.highest) >= 0) throw new UserError('That role is not below your highest role.');
      db.setSetting(g, `role_${o.getString('purpose')}`, role.id);
      done = `${o.getString('purpose')} role set to ${role.name}.`;
    } else if (sub === 'text') {
      db.setSetting(g, o.getString('setting'), o.getString('value'));
      done = `${o.getString('setting')} saved.`;
    } else if (sub === 'global-bans') {
      db.setSetting(g, 'global_bans', o.getBoolean('enabled') ? '1' : null);
      done = o.getBoolean('enabled') ? 'This server now receives global bans.' : 'This server left global ban sync. Existing bans remain.';
    } else {
      const title = o.getString('title').trim();
      if (o.getBoolean('remove')) {
        db.run('DELETE FROM info_sections WHERE guild_id=? AND title=?', g, title);
        done = `Section "${title}" removed. Repost the panel.`;
      } else {
        const existing = db.get('SELECT * FROM info_sections WHERE guild_id=? AND title=?', g, title);
        if (!existing && db.get('SELECT COUNT(*) n FROM info_sections WHERE guild_id=?', g).n >= 25) throw new UserError('The limit is 25 sections.');
        return i.showModal(modal(`config:section:${title.replaceAll(':', ' ')}`, 'Section content', [{ id: 'body', label: 'Content', long: true, max: 4000, value: existing?.body }]));
      }
    }
    await audit(i.guild, 'admin', i.user.id, 'Configuration changed', done);
    return reply(i, 'Saved', done, 'success');
  },
  components: {
    async config(i, [, title]) {
      const { assertAccess } = require('../services/permissions');
      assertAccess(i, 'config info-section', 'executive');
      db.run('INSERT INTO info_sections VALUES (?,?,?) ON CONFLICT (guild_id,title) DO UPDATE SET body=excluded.body', i.guildId, title, i.fields.getTextInputValue('body'));
      await audit(i.guild, 'admin', i.user.id, 'Information section saved', title);
      return reply(i, 'Saved', `Section "${title}" saved. Run /information-panel to post it.`, 'success');
    },
  },
};
