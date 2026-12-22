const { SlashCommandBuilder } = require('discord.js');
const erlc = require('../integrations/erlc');
const { assertAccess, memberRank, rank } = require('../services/permissions');
const { audit } = require('../services/logs');
const { embed, EPHEMERAL, UserError } = require('../utils/ui');

// Commands that change who holds power or remove players need Management.
const SENSITIVE = [':ban', ':unban', ':admin', ':unadmin', ':mod', ':unmod', ':helper', ':unhelper', ':shutdown'];
const COMMON = [':h ', ':m ', ':pm ', ':kick ', ':ban ', ':unban ', ':jail ', ':unjail ', ':wanted ', ':unwanted ', ':pt ', ':weather ', ':time ', ':prty ', ':tp ', ':refresh ', ':respawn ', ':load ', ':heal ', ':kill ', ':startfire ', ':stopfire'];

module.exports = {
  data: new SlashCommandBuilder().setName('erlc').setDescription('Run a command on the ER:LC server')
    .addStringOption((o) => o.setName('command').setDescription('For example :h Hello').setRequired(true).setMaxLength(500).setAutocomplete(true)),
  level: 'administration',
  cooldown: 5,
  autocomplete(i) {
    const typed = i.options.getFocused().toLowerCase();
    const hits = COMMON.filter((c) => c.startsWith(typed)).slice(0, 25);
    return i.respond(hits.map((c) => ({ name: c.trim(), value: c })));
  },
  async execute(i) {
    const command = erlc.validateCommand(i.options.getString('command'));
    const verb = command.split(' ')[0].toLowerCase();
    if (SENSITIVE.includes(verb) && memberRank(i.member) < rank('management')) throw new UserError(`\`${verb}\` requires Management.`);
    assertAccess(i, 'erlc', 'administration');
    await i.deferReply({ flags: EPHEMERAL });
    try {
      const result = await erlc.runCommand(i.guildId, command);
      await audit(i.guild, 'erlc', i.user.id, 'ER:LC command executed', `\`${command}\``);
      await i.editReply({ embeds: [embed('Command sent', `\`${command}\`\nAPI response: ${result.message || 'Success'}`, 'success')] });
    } catch (err) {
      await audit(i.guild, 'erlc', i.user.id, 'ER:LC command failed', `\`${command}\`\n${err.message}`);
      throw err;
    }
  },
};
