const test = require('node:test');
const assert = require('node:assert');
const db = require('../database');
const shifts = require('../services/shifts');
const gw = require('../services/giveaways');
const { canUse } = require('../services/permissions');
const { validateCommand } = require('../integrations/erlc');
const { load, json } = require('../handlers/commands');

db.init(':memory:');
const H = 3600000;

test('every requested command is registered', () => {
  const { keys } = load();
  for (const k of ['911 calls', '911 panel', '911 report', 'add', 'appeal', 'ban member', 'ban global', 'application-add',
    'application-list', 'application-panel', 'application-remove', 'erlc', 'giveaway create', 'giveaway end', 'giveaway reroll',
    'information-panel', 'infract add', 'infract give', 'infract revoke', 'infract verbal', 'infract view', 'interview-pass',
    'ra', 'ra-admin', 'say', 'session-low', 'session-start', 'shift active', 'shift break', 'shift end', 'shift leaderboard',
    'shift panel']) assert.ok(keys.includes(k), k);
  assert.ok(json().some((c) => c.name === 'call911'));
});

test('break time is excluded from shifts', () => {
  shifts.start('g', 'u', 0);
  assert.throws(() => shifts.start('g', 'u', 1));
  shifts.toggleBreak('g', 'u', H);
  shifts.toggleBreak('g', 'u', 2 * H);
  assert.strictEqual(shifts.end('g', 'u', 3 * H).total, 2 * H);
  assert.strictEqual(shifts.leaderboard('g', 'all-time')[0].total, 2 * H);
});

test('giveaway entries are unique and checked', () => {
  db.run("INSERT INTO giveaways (id,guild_id,prize,winner_count,ends_at) VALUES (1,'g','x',1,?)", Date.now() + H);
  const member = { id: 'u', joinedTimestamp: 0, user: { createdTimestamp: 0 }, roles: { cache: new Map() } };
  gw.enter(gw.fetch(1, 'g'), member);
  assert.throws(() => gw.enter(gw.fetch(1, 'g'), member), /already/);
});

test('command overrides never lower a sensitive floor', () => {
  db.run("INSERT INTO command_roles VALUES ('g','ra-admin','r')");
  const member = { id: 'm', guild: { id: 'g', ownerId: 'o' }, permissions: { has: () => false }, roles: { cache: new Map([['r', 1]]) } };
  assert.strictEqual(canUse(member, 'ra-admin', 'management', 'management'), false);
  assert.strictEqual(canUse({ ...member, id: 'o' }, 'ra-admin', 'management', 'management'), true);
});

test('ER:LC commands are validated', () => {
  assert.strictEqual(validateCommand('h hi'), ':h hi');
  assert.throws(() => validateCommand(':h a\n:shutdown'));
});
