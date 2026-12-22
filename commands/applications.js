const { SlashCommandBuilder, StringSelectMenuBuilder } = require('discord.js');
const db = require('../database');
const { assertAccess } = require('../services/permissions');
const { audit, sendTo, dm } = require('../services/logs');
const { setRole } = require('../services/ra');
const { embed, button, row, modal, reply, stamp, cut, UserError, EPHEMERAL } = require('../utils/ui');

const PER_PAGE = 5;
const typeById = (id, g) => db.get('SELECT * FROM app_types WHERE id=? AND guild_id=?', id, g);
const questions = (id) => db.all('SELECT text FROM app_questions WHERE type_id=? ORDER BY position', id).map((q) => q.text);
const activeTypes = (g) => db.all('SELECT * FROM app_types WHERE guild_id=? AND active=1 ORDER BY name LIMIT 25', g);
const complete = (i) => {
  const t = i.options.getFocused().toLowerCase();
  return i.respond(activeTypes(i.guildId).filter((a) => a.name.toLowerCase().includes(t)).map((a) => ({ name: a.name, value: a.name })));
};

const add = {
  data: new SlashCommandBuilder().setName('application-add').setDescription('Create or update an application type')
    .addStringOption((o) => o.setName('name').setDescription('Name').setRequired(true).setMaxLength(40).setAutocomplete(true))
    .addStringOption((o) => o.setName('description').setDescription('Description').setRequired(true).setMaxLength(100))
    .addStringOption((o) => o.setName('requirements').setDescription('Requirements').setMaxLength(500))
    .addRoleOption((o) => o.setName('role').setDescription('Role granted on passing the interview')),
  level: 'management',
  autocomplete: complete,
  async execute(i) {
    const name = i.options.getString('name').trim();
    const role = i.options.getRole('role');
    const existing = db.get('SELECT * FROM app_types WHERE guild_id=? AND name=?', i.guildId, name);
    if (role && (role.managed || role.id === i.guildId)) throw new UserError('That role cannot be assigned.');
    if (role && i.user.id !== i.guild.ownerId && role.comparePositionTo(i.member.roles.highest) >= 0) throw new UserError('That role is not below your highest role.');
    if (!existing?.active && activeTypes(i.guildId).length >= 25) throw new UserError('The limit is 25 application types.');
    db.run(`INSERT INTO app_types (guild_id,name,description,requirements,role_id) VALUES (?,?,?,?,?)
      ON CONFLICT (guild_id,name) DO UPDATE SET description=excluded.description, requirements=excluded.requirements, role_id=excluded.role_id, active=1`,
    i.guildId, name, i.options.getString('description'), i.options.getString('requirements') || '', role?.id || null);
    const type = db.get('SELECT * FROM app_types WHERE guild_id=? AND name=?', i.guildId, name);
    const current = questions(type.id).join('\n');
    return i.showModal(modal(`app:questions:${type.id}`, 'Application questions', [{ id: 'q', label: 'One question per line (max 15)', long: true, max: 4000, value: current || undefined }]));
  },
};

const list = {
  data: new SlashCommandBuilder().setName('application-list').setDescription('View submitted applications')
    .addStringOption((o) => o.setName('status').setDescription('Status').addChoices(...['pending', 'accepted', 'denied', 'passed'].map((s) => ({ name: s, value: s }))))
    .addStringOption((o) => o.setName('type').setDescription('Type').setAutocomplete(true))
    .addIntegerOption((o) => o.setName('page').setDescription('Page').setMinValue(1))
    .addIntegerOption((o) => o.setName('id').setDescription('Show one application in full')),
  level: 'management',
  autocomplete: complete,
  async execute(i) {
    const id = i.options.getInteger('id');
    if (id) {
      const a = db.get("SELECT * FROM applications WHERE id=? AND guild_id=? AND status!='draft'", id, i.guildId);
      if (!a) throw new UserError('No application with that ID.');
      return i.reply({ ...review(a), flags: EPHEMERAL });
    }
    const status = i.options.getString('status');
    const type = i.options.getString('type');
    const rows = db.all(`SELECT a.*, t.name FROM applications a JOIN app_types t ON t.id=a.type_id
      WHERE a.guild_id=? AND a.status!='draft' AND (? IS NULL OR a.status=?) AND (? IS NULL OR t.name=?) ORDER BY a.id DESC`,
    i.guildId, status, status, type, type);
    const pages = Math.max(1, Math.ceil(rows.length / 15));
    const page = Math.min(i.options.getInteger('page') || 1, pages);
    const text = rows.slice((page - 1) * 15, page * 15).map((a) => `**#${a.id}** ${a.name} · <@${a.user_id}> · ${a.status} · ${stamp(a.created_at, 'd')}`).join('\n');
    return reply(i, `Applications (${rows.length}) · page ${page}/${pages}`, text || 'No matching applications.');
  },
};

function review(a) {
  const type = db.get('SELECT * FROM app_types WHERE id=?', a.type_id);
  const answers = JSON.parse(a.answers);
  // Embed total limit is 6000 characters, so long applications span several embeds/messages.
  const fields = answers.map((x, n) => [`${n + 1}. ${x.q}`, x.a]);
  const share = Math.floor(5000 / Math.max(1, fields.length));
  return {
    embeds: [embed(`Application #${a.id}: ${type.name}`, `<@${a.user_id}> · ${a.status}`, 'primary', fields.map(([q, v]) => [cut(q, 100), cut(v, Math.min(1000, share - 100))]))],
    components: a.status === 'pending' ? [row(button(`app:accept:${a.id}`, 'Accept', 'success'), button(`app:deny:${a.id}`, 'Deny', 'danger'), button(`app:full:${a.id}`, 'Full Answers'))] : [row(button(`app:full:${a.id}`, 'Full Answers'))],
  };
}

const panel = {
  data: new SlashCommandBuilder().setName('application-panel').setDescription('Post the application panel'),
  level: 'management',
  async execute(i) {
    const types = activeTypes(i.guildId);
    if (!types.length) throw new UserError('Create an application with /application-add first.');
    await i.deferReply({ flags: EPHEMERAL });
    const menu = new StringSelectMenuBuilder().setCustomId('app:start').setPlaceholder('Choose an application')
      .addOptions(types.map((t) => ({ label: t.name, description: t.description.slice(0, 100), value: String(t.id) })));
    const msg = await i.channel.send({ embeds: [embed('Staff Applications', 'Select an application below to begin. Keep your DMs open for updates.', 'primary', types.map((t) => [t.name, `${t.description}${t.requirements ? `\n**Requirements:** ${t.requirements}` : ''}`]))], components: [row(menu)] });
    db.run('INSERT OR REPLACE INTO panels VALUES (?,?,?,?,?)', msg.id, i.guildId, i.channelId, 'applications', Date.now());
    await i.editReply('Panel posted. Run this again after adding or removing types.');
  },
};

function pageView(type, answered) {
  const qs = questions(type.id);
  const page = Math.floor(answered / PER_PAGE);
  const next = qs.slice(answered, answered + PER_PAGE);
  return {
    embeds: [embed(`${type.name} · part ${page + 1} of ${Math.ceil(qs.length / PER_PAGE)}`, next.map((q, n) => `**${answered + n + 1}.** ${q}`).join('\n'))],
    components: [row(button(`app:open:${type.id}`, 'Answer these questions', 'primary'))],
    flags: EPHEMERAL,
  };
}

const draft = (typeId, userId) => db.get("SELECT * FROM applications WHERE type_id=? AND user_id=? AND status='draft'", typeId, userId);

const remove = {
  data: new SlashCommandBuilder().setName('application-remove').setDescription('Delete an application type')
    .addStringOption((o) => o.setName('name').setDescription('Name').setRequired(true).setAutocomplete(true)),
  level: 'management',
  autocomplete: complete,
  async execute(i) {
    const type = db.get('SELECT * FROM app_types WHERE guild_id=? AND name=? AND active=1', i.guildId, i.options.getString('name'));
    if (!type) throw new UserError('No application with that name.');
    return i.reply({ embeds: [embed(`Delete "${type.name}"?`, 'Past submissions are kept.', 'danger')], components: [row(button(`app:remove:${type.id}`, 'Delete', 'danger'))], flags: EPHEMERAL });
  },
};

panel.components = {
  async app(i, [action, id]) {
    if (action === 'questions') {
      assertAccess(i, 'application-add', 'management');
      const qs = i.fields.getTextInputValue('q').split('\n').map((q) => q.trim().slice(0, 250)).filter(Boolean);
      if (!qs.length || qs.length > 15) throw new UserError('Provide between 1 and 15 questions.');
      db.run('DELETE FROM app_questions WHERE type_id=?', id);
      qs.forEach((q, n) => db.run('INSERT INTO app_questions VALUES (?,?,?)', id, n, q));
      db.run("DELETE FROM applications WHERE type_id=? AND status='draft'", id);
      await audit(i.guild, 'admin', i.user.id, 'Application type saved', `${typeById(id, i.guildId).name}: ${qs.length} questions`);
      return reply(i, 'Application saved', `${qs.length} question(s) stored.`, 'success');
    }
    if (action === 'remove') {
      assertAccess(i, 'application-remove', 'management');
      db.run('UPDATE app_types SET active=0 WHERE id=? AND guild_id=?', id, i.guildId);
      db.run("DELETE FROM applications WHERE type_id=? AND status='draft'", id);
      await audit(i.guild, 'admin', i.user.id, 'Application type deleted', `Type ${id}`);
      return i.update({ embeds: [embed('Application deleted', null, 'success')], components: [] });
    }
    if (['start', 'open', 'submit'].includes(action)) {
      const type = typeById(action === 'start' ? i.values[0] : id, i.guildId);
      if (!type?.active || !questions(type.id).length) throw new UserError('That application is not available.');
      if (action === 'start') {
        const open = db.get("SELECT status FROM applications WHERE type_id=? AND user_id=? AND status IN ('pending','accepted')", type.id, i.user.id);
        if (open) throw new UserError(`You already have a ${open.status} application of this type.`);
        if (!draft(type.id, i.user.id)) db.run('INSERT INTO applications (guild_id,type_id,user_id,created_at) VALUES (?,?,?,?)', i.guildId, type.id, i.user.id, Date.now());
        return i.reply(pageView(type, JSON.parse(draft(type.id, i.user.id).answers).length));
      }
      const d = draft(type.id, i.user.id);
      if (!d) throw new UserError('This application session ended. Start again from the panel.');
      const answers = JSON.parse(d.answers);
      const qs = questions(type.id);
      const next = qs.slice(answers.length, answers.length + PER_PAGE);
      if (action === 'open') {
        return i.showModal(modal(`app:submit:${type.id}`, type.name, next.map((q, n) => ({ id: `q${n}`, label: q.length <= 45 ? q : `Question ${answers.length + n + 1}`, long: true }))));
      }
      next.forEach((q, n) => answers.push({ q, a: i.fields.getTextInputValue(`q${n}`) }));
      db.run('UPDATE applications SET answers=? WHERE id=?', JSON.stringify(answers), d.id);
      if (answers.length < qs.length) return i.reply(pageView(type, answers.length));
      await i.deferReply({ flags: EPHEMERAL });
      db.run("UPDATE applications SET status='pending', created_at=? WHERE id=?", Date.now(), d.id);
      try {
        await sendTo(i.guild, 'channel_applications', review(db.get('SELECT * FROM applications WHERE id=?', d.id)));
      } catch (e) {
        if (!(e instanceof UserError)) throw e;
      }
      await audit(i.guild, 'applications', i.user.id, 'Application submitted', `#${d.id} ${type.name}`);
      return i.editReply(`Application #${d.id} submitted.`);
    }
    assertAccess(i, 'application-list', 'management');
    const a = db.get('SELECT * FROM applications WHERE id=? AND guild_id=?', id, i.guildId);
    if (!a) throw new UserError('Application not found.');
    if (action === 'full') {
      const text = JSON.parse(a.answers).map((x, n) => `${n + 1}. ${x.q}\n${x.a}`).join('\n\n');
      return i.reply({ files: [{ attachment: Buffer.from(text), name: `application-${a.id}.txt` }], flags: EPHEMERAL });
    }
    if (a.status !== 'pending') throw new UserError('That application has already been decided.');
    if (a.user_id === i.user.id) throw new UserError('You cannot review your own application.');
    const status = action === 'accept' ? 'accepted' : 'denied';
    db.run('UPDATE applications SET status=?, decided_by=?, decided_at=? WHERE id=?', status, i.user.id, Date.now(), a.id);
    await i.update(review({ ...a, status }));
    await dm(i.client, a.user_id, { embeds: [embed(`Application #${a.id} ${status}`, status === 'accepted' ? 'Staff will contact you about your interview.' : 'Thank you for applying.', status === 'accepted' ? 'success' : 'danger')] });
    await audit(i.guild, 'applications', i.user.id, `Application ${status}`, `#${a.id} by <@${a.user_id}>`);
  },
};

const interview = {
  data: new SlashCommandBuilder().setName('interview-pass').setDescription('Pass a staff interview')
    .addUserOption((o) => o.setName('applicant').setDescription('Applicant').setRequired(true))
    .addStringOption((o) => o.setName('notes').setDescription('Notes').setMaxLength(500)),
  level: 'administration',
  async execute(i) {
    const user = i.options.getUser('applicant');
    if (user.id === i.user.id) throw new UserError('You cannot pass your own interview.');
    const a = db.get("SELECT a.*, t.name, t.role_id FROM applications a JOIN app_types t ON t.id=a.type_id WHERE a.guild_id=? AND a.user_id=? AND a.status='accepted' ORDER BY a.id DESC", i.guildId, user.id);
    if (!a) throw new UserError('That user has no accepted application awaiting an interview.');
    await i.deferReply();
    const member = await i.guild.members.fetch(user.id).catch(() => null);
    if (!member) throw new UserError('That user is not in this server.');
    const roles = [...new Set([a.role_id, db.getSetting(i.guildId, 'role_staff')].filter(Boolean))];
    if (roles.length) {
      try { await member.roles.add(roles); } catch { throw new UserError('I could not assign the roles. Put my role above them, then run this again.'); }
    }
    db.run("UPDATE applications SET status='passed', decided_by=?, decided_at=? WHERE id=?", i.user.id, Date.now(), a.id);
    db.ensureStaff(i.guildId, user.id);
    db.run("UPDATE staff_members SET status='active' WHERE guild_id=? AND user_id=?", i.guildId, user.id);
    await dm(i.client, user.id, { embeds: [embed(`Welcome to the ${i.guild.name} team`, db.getSetting(i.guildId, 'onboarding') || 'You passed your interview.', 'success')] });
    await audit(i.guild, 'applications', i.user.id, 'Interview passed', `<@${user.id}> (${a.name})${i.options.getString('notes') ? `\n${i.options.getString('notes')}` : ''}`);
    await i.editReply({ embeds: [embed('Interview passed', `<@${user.id}> is now staff (${a.name}).${roles.length ? '' : '\nNo roles are configured.'}`, 'success')] });
  },
};

module.exports = [add, list, panel, remove, interview];
