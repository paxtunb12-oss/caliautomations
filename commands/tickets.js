const { SlashCommandBuilder, ChannelType, PermissionFlagsBits: P } = require('discord.js');
const db = require('../database');
const { assertAccess } = require('../services/permissions');
const { audit } = require('../services/logs');
const { embed, button, row, modal, reply, UserError, EPHEMERAL } = require('../utils/ui');

const ALLOW = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles];
const openTicket = (channelId) => db.get("SELECT * FROM tickets WHERE channel_id=? AND status='open'", channelId);

const add = {
  data: new SlashCommandBuilder().setName('add').setDescription('Add a user or role to this ticket')
    .addMentionableOption((o) => o.setName('target').setDescription('User or role').setRequired(true)),
  level: 'support',
  async execute(i) {
    if (!openTicket(i.channelId)) throw new UserError('This command only works inside an open ticket.');
    const target = i.options.getMentionable('target');
    if (target.id === i.guild.id) throw new UserError('You cannot add @everyone to a ticket.');
    const isRole = i.guild.roles.cache.has(target.id);
    await i.deferReply();
    await i.channel.permissionOverwrites.edit(target.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true });
    await i.editReply({ embeds: [embed('Added to ticket', `${isRole ? `<@&${target.id}>` : `<@${target.id}>`} can now view and reply.`, 'success')] });
    await audit(i.guild, 'admin', i.user.id, 'Ticket access granted', `${target.id} to <#${i.channelId}>`);
  },
};

const ticket = {
  data: new SlashCommandBuilder().setName('ticket').setDescription('Support tickets')
    .addSubcommand((s) => s.setName('panel').setDescription('Post the ticket panel')),
  level: 'management',
  async execute(i) {
    await i.deferReply({ flags: EPHEMERAL });
    await i.channel.send({ embeds: [embed('Support', 'Open a private ticket with our support team.')], components: [row(button('ticket:open', 'Open Ticket', 'primary'))] });
    await i.editReply('Ticket panel posted.');
  },
  components: {
    async ticket(i, [type]) {
      if (type === 'open') return i.showModal(modal('ticket:create', 'Open a Ticket', [{ id: 'subject', label: 'How can we help?', long: true }]));
      if (type === 'create') {
        await i.deferReply({ flags: EPHEMERAL });
        const existing = db.get("SELECT * FROM tickets WHERE guild_id=? AND user_id=? AND status='open'", i.guildId, i.user.id);
        if (existing && await i.guild.channels.fetch(existing.channel_id).catch(() => null)) throw new UserError(`You already have a ticket: <#${existing.channel_id}>`);
        if (existing) db.run("UPDATE tickets SET status='closed' WHERE channel_id=?", existing.channel_id);
        const roles = db.all("SELECT role_id FROM level_roles WHERE guild_id=? AND level='support'", i.guildId);
        const channel = await i.guild.channels.create({
          name: `ticket-${i.user.username}`.slice(0, 90),
          type: ChannelType.GuildText,
          parent: db.getSetting(i.guildId, 'channel_ticketcategory') || undefined,
          permissionOverwrites: [
            { id: i.guild.id, deny: [P.ViewChannel] },
            { id: i.client.user.id, allow: [...ALLOW, P.ManageChannels] },
            { id: i.user.id, allow: ALLOW },
            ...roles.filter((r) => i.guild.roles.cache.has(r.role_id)).map((r) => ({ id: r.role_id, allow: ALLOW })),
          ],
        });
        const subject = i.fields.getTextInputValue('subject');
        db.run('INSERT INTO tickets (channel_id,guild_id,user_id,subject,created_at) VALUES (?,?,?,?,?)', channel.id, i.guildId, i.user.id, subject, Date.now());
        await channel.send({ content: `<@${i.user.id}>`, allowedMentions: { users: [i.user.id] }, embeds: [embed('Support ticket', subject)], components: [row(button('ticket:close', 'Close Ticket', 'danger'))] });
        await audit(i.guild, 'admin', i.user.id, 'Ticket opened', `<#${channel.id}>`);
        return i.editReply(`Ticket created: <#${channel.id}>`);
      }
      const t = openTicket(i.channelId);
      if (!t) throw new UserError('This ticket is already closed.');
      if (t.user_id !== i.user.id) assertAccess(i, 'add', 'support');
      db.run("UPDATE tickets SET status='closed' WHERE channel_id=?", t.channel_id);
      await i.channel.permissionOverwrites.edit(t.user_id, { ViewChannel: false });
      await reply(i, 'Ticket closed', 'The channel is kept for staff records.');
      await audit(i.guild, 'admin', i.user.id, 'Ticket closed', `<#${t.channel_id}>`);
    },
  },
};

module.exports = [add, ticket];
