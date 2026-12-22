const db = require('../database');
const giveaways = require('./giveaways');
const ra = require('./ra');
const logger = require('../utils/logger');

let timer;
let busy = false;

/** Deadlines live in the database, so anything that expired while offline is handled on the next tick. */
async function tick(client) {
  if (busy) return;
  busy = true;
  try {
    for (const g of db.all("SELECT * FROM giveaways WHERE status='active' AND ends_at<=?", Date.now())) {
      const guild = client.guilds.cache.get(g.guild_id);
      if (guild) await giveaways.end(guild, g.id, client.user.id).catch((e) => logger.error('Giveaway end failed', e));
    }
    for (const r of db.all("SELECT * FROM ra_requests WHERE status='active' AND ends_at<=?", Date.now())) {
      const guild = client.guilds.cache.get(r.guild_id);
      if (guild) await ra.finish(guild, r, client.user.id, 'Duration completed').catch((e) => logger.error('RA expiry failed', e));
    }
  } finally {
    busy = false;
  }
}

function start(client) { tick(client); timer = setInterval(() => tick(client), 15000); }
const stop = () => clearInterval(timer);

module.exports = { start, stop, tick };
