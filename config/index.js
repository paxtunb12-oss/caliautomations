const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);

module.exports = {
  name: 'California Automations',
  colors: { primary: 0x1f3a5f, success: 0x2e7d4f, warning: 0xc28a1b, danger: 0xa63d40 },
  token: process.env.DISCORD_TOKEN,
  clientId: process.env.CLIENT_ID,
  guildId: process.env.GUILD_ID || null,
  autoDeploy: process.env.AUTO_DEPLOY !== 'false',
  globalBanAdmins: list(process.env.GLOBAL_BAN_ADMIN_IDS),
  erlc: {
    baseUrl: 'https://api.erlc.gg',
    serverKey: process.env.ERLC_SERVER_KEY || null,
    guildId: process.env.ERLC_GUILD_ID || null,
    globalKey: process.env.ERLC_GLOBAL_KEY || null,
  },
  databasePath: process.env.DATABASE_PATH || './data/bot.db',
  logCategories: ['moderation', 'globalbans', 'applications', 'infractions', 'appeals', 'ra',
    'shifts', 'giveaways', 'erlc', 'emergency', 'sessions', 'admin'],
  // Lowest to highest
  levels: ['everyone', 'staff', 'support', 'moderation', 'administration', 'management', 'executive', 'owner'],

  validate() {
    const missing = ['DISCORD_TOKEN', 'CLIENT_ID'].filter((k) => !process.env[k]);
    if (missing.length) throw new Error(`Missing environment variables: ${missing.join(', ')}`);
    if (this.erlc.serverKey && !this.erlc.guildId) throw new Error('ERLC_GUILD_ID is required when ERLC_SERVER_KEY is set');
  },
};
