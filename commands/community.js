const { SlashCommandBuilder, StringSelectMenuBuilder, ChannelType, PermissionFlagsBits: P } = require('discord.js');
const db = require('../database');
const erlc = require('../integrations/erlc');
const { memberRank, rank } = require('../services/permissions');
const { audit } = require('../services/logs');
const { embed, row, reply, UserError, EPHEMERAL } = require('../utils/ui');

const say = {
  data: new SlashCommandBuilder().setName('say').setDescription('Send a message as the bot')
    .addStringOption((o) => o.setName('message').setDescription('Use \\n for new lines').setRequired(true).setMaxLength(2000))
    .addChannelOption((o) => o.setName('channel').setDescription('Channel').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .addBooleanOption((o) => o.setName('mass_mentions').setDescription('Allow @everyone and @here (Management)')),
  level: 'administration',
  cooldown: 5,
  async execute(i) {
    const content = i.options.getString('message').replaceAll('\\n', '\n');
    const channel = i.options.getChannel('channel') || i.channel;
    const mass = i.options.getBoolean('mass_mentions') === true;
    const perms = channel.permissionsFor(i.member);
    if (!perms?.has([P.ViewChannel, P.SendMessages])) throw new UserError('You cannot send messages in that channel yourself.');
    if (mass && (memberRank(i.member) < rank('management') || !perms.has(P.MentionEveryone))) throw new UserError('Mass mentions require Management and the Mention Everyone permission.');
    const roles = [...content.matchAll(/<@&(\d+)>/g)].map((m) => m[1])
      .filter((id) => i.guild.roles.cache.get(id)?.mentionable || perms.has(P.MentionEveryone));
    await i.deferReply({ flags: EPHEMERAL });
    const msg = await channel.send({ content, allowedMentions: { parse: mass ? ['users', 'everyone'] : ['users'], roles: [...new Set(roles)].slice(0, 100) } });
    await audit(i.guild, 'admin', i.user.id, 'Say command used', `${msg.url}\n${content.slice(0, 500)}`);
    await i.editReply('Message sent.');
  },
};

function session(name, title, description, color) {
  return {
    data: new SlashCommandBuilder().setName(name).setDescription(description)
      .addStringOption((o) => o.setName('notes').setDescription('Extra details').setMaxLength(500))
      .addBooleanOption((o) => o.setName('ping').setDescription('Ping the session role')),
    level: 'moderation',
    cooldown: 60,
    async execute(i) {
      await i.deferReply({ flags: EPHEMERAL });
      let players = null;
      if (erlc.isConfigured(i.guildId)) {
        try { const s = await erlc.getServer(i.guildId); players = `${s.CurrentPlayers}/${s.MaxPlayers}`; } catch { /* announcement still works without live count */ }
      }
      const s = (k, fallback) => db.getSetting(i.guildId, k) || fallback;
      const notes = i.options.getString('notes');
      const fields = [['Host', `<@${i.user.id}>`, true], ['Server', s('server_name', i.guild.name), true], ['Join code', s('join_code', 'Not set'), true]];
      if (players) fields.push(['Players in game', players, true]);
      if (notes) fields.push(['Details', notes]);
      const channelId = db.getSetting(i.guildId, 'channel_sessions') || i.channelId;
      const channel = await i.guild.channels.fetch(channelId);
      const role = i.options.getBoolean('ping') ? db.getSetting(i.guildId, 'role_session') : null;
      await channel.send({ content: role ? `<@&${role}>` : undefined, allowedMentions: { roles: role ? [role] : [] },
        embeds: [embed(title, s(`${name}_message`, name === 'session-start' ? 'A California roleplay session is now starting. Join us.' : 'Our session is low on players. Join and help fill the server.'), color, fields)] });
      db.run('INSERT INTO sessions (guild_id,host_id,kind,details,created_at) VALUES (?,?,?,?,?)', i.guildId, i.user.id, name, notes, Date.now());
      await audit(i.guild, 'sessions', i.user.id, title, `Announced in <#${channelId}>`);
      await i.editReply('Announcement posted.');
    },
  };
}

const info = {
  data: new SlashCommandBuilder().setName('information-panel').setDescription('Post the information panel'),
  level: 'management',
  async execute(i) {
    const sections = db.all('SELECT title FROM info_sections WHERE guild_id=? ORDER BY rowid LIMIT 25', i.guildId);
    if (!sections.length) throw new UserError('Add content first with `/config info-section`.');
    await i.deferReply({ flags: EPHEMERAL });
    const menu = new StringSelectMenuBuilder().setCustomId('info:pick').setPlaceholder('Choose a section')
      .addOptions(sections.map((s) => ({ label: s.title, value: s.title })));
    const msg = await i.channel.send({ embeds: [embed(`${db.getSetting(i.guildId, 'server_name') || i.guild.name} Information`, db.getSetting(i.guildId, 'info_intro') || 'Select a topic below to learn more about our community.')], components: [row(menu)] });
    db.run('INSERT OR REPLACE INTO panels VALUES (?,?,?,?,?)', msg.id, i.guildId, i.channelId, 'information', Date.now());
    await i.editReply('Panel posted.');
  },
  components: {
    async info(i) {
      const s = db.get('SELECT * FROM info_sections WHERE guild_id=? AND title=?', i.guildId, i.values[0]);
      if (!s) throw new UserError('That section no longer exists.');
      return reply(i, s.title, s.body);
    },
  },
};

module.exports = [say, info,
  session('session-start', 'Session Started', 'Start a roleplay session', 'success'),
  session('session-low', 'Low Player Count', 'Post a low-player announcement', 'warning')];
