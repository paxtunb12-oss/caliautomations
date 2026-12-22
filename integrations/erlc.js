const config = require('../config');
const { UserError } = require('../utils/ui');

let blockedUntil = 0;
let commandQueue = Promise.resolve();
let lastCommand = 0;

const isConfigured = (guildId) => !!config.erlc.serverKey && config.erlc.guildId === guildId;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(guildId, path, options = {}) {
  if (!isConfigured(guildId)) throw new UserError('ER:LC is not configured for this server. Set ERLC_SERVER_KEY and ERLC_GUILD_ID, then restart the bot.');
  if (Date.now() < blockedUntil) throw new UserError(`The ER:LC API rate limit is active. Try again in ${Math.ceil((blockedUntil - Date.now()) / 1000)}s.`);
  const headers = { 'server-key': config.erlc.serverKey, Accept: 'application/json' };
  if (config.erlc.globalKey) headers.Authorization = config.erlc.globalKey;
  if (options.body) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(`${config.erlc.baseUrl}${path}`, { ...options, headers, signal: AbortSignal.timeout(15000) });
  } catch {
    throw new UserError('The ER:LC API could not be reached. A command may or may not have run; check in game before retrying.');
  }
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body;
  if (res.status === 429) {
    const wait = Number(res.headers.get('retry-after') || body.retry_after || 5);
    blockedUntil = Date.now() + wait * 1000;
    throw new UserError(`ER:LC rate limit reached. Try again in ${Math.ceil(wait)}s.`);
  }
  if (res.status === 403) throw new UserError('ER:LC rejected the server key. It may have been regenerated.');
  if (res.status === 422) throw new UserError('The private server is offline or has no players.');
  throw new UserError(`ER:LC error ${res.status}${body.code ? ` (code ${body.code})` : ''}: ${body.message || body.error || 'unknown error'}`);
}

const getServer = (guildId, include = []) =>
  request(guildId, `/v2/server${include.length ? `?${include.map((i) => `${i}=true`).join('&')}` : ''}`);

function validateCommand(input) {
  let command = String(input).trim();
  if (/[\r\n]/.test(command)) throw new UserError('Commands must be a single line.');
  if (!command.startsWith(':')) command = `:${command}`;
  if (!/^:[a-z]+( .*)?$/i.test(command) || command.length > 500) throw new UserError('That is not a valid ER:LC command.');
  return command;
}

/** Serialised so that commands are at least 5 seconds apart, matching the API's command limit. */
function runCommand(guildId, command) {
  const job = commandQueue.then(async () => {
    await sleep(Math.max(0, lastCommand + 5100 - Date.now()));
    lastCommand = Date.now();
    return request(guildId, '/v2/server/command', { method: 'POST', body: JSON.stringify({ command }) });
  });
  commandQueue = job.catch(() => {});
  return job;
}

module.exports = { isConfigured, getServer, runCommand, validateCommand };
