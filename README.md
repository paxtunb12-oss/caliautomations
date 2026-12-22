# California Automations

Discord management and automation bot for ER:LC roleplay communities (Node.js, discord.js v14, built-in SQLite).

## Install
1. Install Node.js 22.13 or newer.
2. In this folder: `npm install`, then `npm test`.
3. In the Discord Developer Portal create an application and bot. Under **Bot**, enable **Server Members Intent**.
4. Invite it with scopes `bot` and `applications.commands`, and permissions: View Channels, Send Messages, Embed Links, Attach Files, Read Message History, Manage Channels, Manage Roles, Ban Members, Mention Everyone.
5. Drag the bot's role above every role it must assign and every member it must ban.
6. Copy `.env.example` to `.env`, fill it in, then `npm start`.

## Environment variables
| Variable | Required | Purpose |
|---|---|---|
| DISCORD_TOKEN | yes | Bot token. Never share or commit it. |
| CLIENT_ID | yes | Application ID |
| GUILD_ID | no | Register commands to one server (instant). Empty = global. |
| AUTO_DEPLOY | no | `false` disables registration at startup |
| GLOBAL_BAN_ADMIN_IDS | for global bans | User IDs allowed to issue and lift them |
| ERLC_SERVER_KEY | for ER:LC | In game: Server Settings, ER:LC API |
| ERLC_GUILD_ID | with the key | The only Discord server that can use the key |
| ERLC_GLOBAL_KEY | no | Only for registered public ER:LC applications |
| DATABASE_PATH | no | Default `./data/bot.db` |

## Database
Nothing to set up: the SQLite file and tables are created on first start. Back up the whole `data/` folder with the bot stopped.

## Slash command deployment
Automatic on start, or run `npm run deploy`. Global bans across several servers need GUILD_ID empty so every server gets the commands. If you switch from GUILD_ID to global, old server commands may show twice until removed.

## First-time setup (server owner)
    /config level level:management role:@Management     (repeat for each level)
    /config channel purpose:applications|appeals|ra|reports|sessions|ticketcategory
    /config log category:admin channel:#logs            (fallback for all categories)
    /config role purpose:staff|ra|onduty|session
    /config text setting:server_name|join_code|onboarding|info_intro|session-start_message|session-low_message
    /config info-section title:Rules
    /config global-bans enabled:True                     (each participating server)

Levels, lowest first: everyone, staff, support, moderation, administration, management, executive, owner. A higher level includes the lower ones. Discord Administrators count as Administration until mapped higher.

`/config command-access` limits one command to chosen roles. It can never lower the Management minimum on infraction revocation or `/ra-admin`. Global bans also require the ID to be in GLOBAL_BAN_ADMIN_IDS.

## Differences from the request
- Discord does not allow `/ban` and `/ban global` together, so the local ban is `/ban member`.
- The ER:LC API reads 911 calls but cannot change them. Claim and Close record dispatch status inside the bot only.
- Added so the listed features work: `/config`, `/ticket panel`, `/ban global-remove`. Shifts start from `/shift panel`.
- Global ban confirmations expire if the bot restarts; run the command again.
- Disabled DMs never block an action.

## Structure
    index.js  deploy-commands.js  package.json  .env.example
    commands/      applications community config emergency erlc giveaway infract moderation ra shift tickets
    events/        ready interactionCreate guildMemberAdd
    handlers/      commands register
    database/      index (schema and queries)
    services/      permissions logs shifts giveaways ra globalbans scheduler
    integrations/  erlc
    utils/         ui logger
    config/        index
    test/          core.test.js

## Hosting
Use a VPS or host with a **persistent disk** and a dedicated IP (the ER:LC API does not support shared-IP services). Run exactly one instance. With PM2: `pm2 start npm --name ca-bot -- start`, then `pm2 save` and `pm2 startup`. Errors are written to `logs/error.log`.

## External integrations
- Discord API (required)
- ER:LC API v2, https://apidocs.erlc.gg (optional: `/911 calls`, `/erlc`, live player count)

## Live testing checklist
Use a test server with a second account.
- [ ] /config: map levels, channels, roles; confirm an unmapped user is refused
- [ ] /911 report: submit, claim, resolve
- [ ] /911 panel and /call911 panel: buttons work after a restart
- [ ] /911 calls and /call911 calls: make an in-game call, refresh, claim
- [ ] /ticket panel, open a ticket, /add a user and a role, close
- [ ] /application-add, /application-panel, apply with more than 5 questions
- [ ] /application-list filters, accept, /interview-pass gives roles
- [ ] /application-remove asks for confirmation
- [ ] /infract add, give, verbal, view, revoke
- [ ] /appeal as the infracted user; accept and deny
- [ ] /ban member; /ban global and global-remove across two servers
- [ ] /erlc `:h test` with a player in game; confirm it shows and is logged
- [ ] /giveaway create, enter twice (refused), end, reroll; restart past an end time
- [ ] /information-panel sections open
- [ ] /ra, approve, check the role; /ra-admin ends it
- [ ] /say: confirm @everyone is inert without mass_mentions
- [ ] /session-start and /session-low
- [ ] /shift panel: start, break, end; /shift break, end, active, leaderboard
