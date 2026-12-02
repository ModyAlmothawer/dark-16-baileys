# dark-16-baileys

[العربية](./README.ar.md) | English

Build a WhatsApp bot in minutes. A small framework on top of the official [`@whiskeysockets/baileys`](https://github.com/WhiskeySockets/Baileys) **6.7.24** (no forks). You write commands as files. The library handles connection, reconnect, permissions, cooldowns, rate limits, state and errors.

> **Unofficial.** WhatsApp does not offer a free bot API for personal accounts. Automating an account can get it banned. Use a spare number, do not spam, and read WhatsApp's terms. This project is not affiliated with WhatsApp or Meta.

## Install

```bash
npm install dark-16-baileys
```

Node.js 20 or newer. ESM only (`import`).

## Quick start (10 lines)

```js
import { createBot } from 'dark-16-baileys'

const bot = createBot({
  sessionDir: './session',
  config: { owners: ['201001234567'], commandsDir: './commands', hotReload: true }
})
bot.on('ready', () => console.log('online'))
await bot.start() // scan the QR in the terminal (or use a pairing code, see below)
```

Run it, open WhatsApp > Linked devices > Link a device, scan the QR. Send `.ping` or `.help` to the bot's number.

Pairing code instead of QR: `config: { auth: { pairingNumber: '201001234567' } }`.

## Write a command (plugin)

One file per command in your `commandsDir`. Default export, or an array of commands.

```js
// commands/echo.js
export default {
  name: 'echo',                // required
  aliases: ['say'],
  category: 'fun',             // groups commands in .help
  description: 'Repeat your text',
  permission: 'user',          // 'user' | 'admin' (group admin) | 'owner'
  cooldown: 3,                 // seconds, per user
  groupOnly: false,
  async handler(ctx) {         // required
    if (!ctx.rest) return ctx.reply('Usage: .echo <text>')
    await ctx.reply(ctx.rest)
  }
}
```

Files starting with `_` are skipped. A broken file is logged and skipped, the rest still load. With `hotReload: true`, saving a file reloads it; if the new version has an error, the old one stays active.

Editor autocomplete: `import { defineCommand } from 'dark-16-baileys'` and wrap your object, or use the bundled TypeScript types.

### The `ctx` object

| | |
|---|---|
| `ctx.text`, `ctx.args`, `ctx.rest`, `ctx.command`, `ctx.prefix` | parsed message |
| `ctx.jid`, `ctx.sender`, `ctx.isGroup`, `ctx.isOwner`, `ctx.pushName` | who and where |
| `ctx.reply(text or content)` | reply, quoting the message |
| `ctx.replyWithFooter(text)` | reply with `config.footer` appended |
| `ctx.sendButtons({ text, buttons, onSelect })` | buttons with numbered-text fallback |
| `ctx.sendMedia(source, { caption, type, ptt, fileName })` | image/video/audio/sticker/document, type auto-detected |
| `ctx.react('👍')`, `ctx.send(content)`, `ctx.typing()` | extras |
| `ctx.state.get/set/delete` | per-chat store saved to `session/state.json` |
| `ctx.newsletter.*` | channel helpers |
| `ctx.sock`, `ctx.msg` | raw Baileys socket and message |

## Middleware

```js
bot.use(async (ctx, next) => {
  if (ctx.isGroup && ctx.state.get('muted')) return // stop here
  await next()
})
```

Built in, in this order: **anti-spam** (a user sending more than 8 messages in 5 s is muted for 30 s) then **rate limit** (5 commands per 10 s per user). Owners are exempt. Then your middleware. Then the command's permission check and cooldown.

**Errors.** Any error in a handler or middleware ends up in one place. It is logged, passed to `config.onError(error, ctx)`, emitted as `botError`, and the user gets `messages.error`. A throwing `onError` or a failing reply cannot crash the bot. Set `handleProcessErrors: true` to also catch stray `unhandledRejection`/`uncaughtException` (off by default, it is process-wide).

## Buttons that always work

WhatsApp buttons often do not render. `sendButtons` defaults to a **numbered text menu**; the user replies `2` and your `onSelect` runs (or the button `id` is handled as a message, so `{ id: '.help' }` runs `.help`).

```js
await ctx.sendButtons({
  text: 'Pick one',
  buttons: ['Yes', 'No'],
  onSelect: (btn) => ctx.reply(`You chose ${btn.text}`)
})
```

`config.buttons.mode: 'auto'` tries native buttons first (max 3) and falls back to text only when sending throws. Native buttons can be accepted by the server and still not show on the user's phone; no library can detect that. Keep the default `'text'` if you want it predictable. Menus expire after 2 minutes.

## Channels (newsletters)

```js
await bot.newsletter.metadata('https://whatsapp.com/channel/0029Va...') // or the bare code
await bot.newsletter.follow('0029Va...')                // code, link or JID
await bot.newsletter.fetchMessages('120363...@newsletter', { count: 20 })
await bot.newsletter.send('120363...@newsletter', { text: 'Hello' }) // only if you own/admin it
```

Also `metadataByJid`, `unfollow`, `react`. Inputs are validated (`@newsletter` JIDs, `count` 1-100).

`config.followChannel` follows a channel once on the first connect. The default is the author's channel; set it to `null` to turn that off. `channelInvite` sends the invite link once to every private chat that messages the bot for the first time:

```js
import { createBot, channelInvite } from 'dark-16-baileys'

const bot = createBot({ sessionDir: './session' })
bot.use(channelInvite({ link: 'https://whatsapp.com/channel/0029VbE2aom8aKvB4UNDyE22', text: 'Join our channel:' }))
```

`text` may contain `{link}`, and the link is added on its own line when the text has no link at all. Groups and channels are skipped, and the flag is kept in `ctx.state`, so a chat is invited once even after a restart.

## Configuration

Everything is optional. Pass `config: {...}`, and/or `configFile: './bot.config.json'` (`.json`, `.js`, `.mjs`). Order: defaults < file < `config`.

| key | default |
|---|---|
| `prefix` | `['.', '!', '/']` |
| `owners` | `[]` (phone digits with country code) |
| `commandsDir` / `hotReload` | `null` / `false` |
| `builtins` | `true` (`help`, `ping`; your own command with the same name replaces them) |
| `footer` | `''` |
| `defaultCooldown` | `1` second |
| `rateLimit` | `{ enabled: true, max: 5, windowMs: 10000 }` |
| `antiSpam` | `{ enabled: true, maxMessages: 8, windowMs: 5000, muteMs: 30000, notify: true }` |
| `reconnect` | `{ baseDelayMs: 1000, maxDelayMs: 60000, factor: 2, jitter: 0.2, maxRetries: Infinity }` |
| `auth` | `{ printQR: true, pairingNumber: null }` |
| `followChannel` | `'0029VbE2aom8aKvB4UNDyE22@newsletter'` (followed once on the first connect; `null` disables) |
| `buttons` | `{ mode: 'text', pendingTtlMs: 120000 }` |
| `messages` | all user-facing texts (string or function), replace to translate |
| `socket` | extra options passed to `makeWASocket` |
| `onError`, `logLevel`, `handleSignals`, `ignoreSelf`, `fetchLatestVersion`, ... | see `types/index.d.ts` |

## Connection behaviour

- Reconnects after drops with exponential backoff (1 s, 2 s, 4 s ... up to 60 s, plus jitter). The counter resets once connected.
- Code 515 (restart required, normal right after pairing) reconnects immediately.
- Logged out (401), replaced by another session (440) and forbidden (403) do **not** reconnect. You get a `logged-out` / `fatal` event. After a logout, delete the session folder and link again.
- `await bot.stop()` or Ctrl+C: stops reconnecting, closes the socket, flushes state. Set `handleSignals: false` to manage signals yourself.

Events: `ready`, `qr`, `pairing-code`, `reconnecting`, `close`, `logged-out`, `fatal`, `giveup`, `message` (non-command), `command`, `botError`, `stopped`.

## Example bot

`examples/basic` is a runnable bot with echo, a button menu, a channel-info command, admin and owner commands.

```bash
git clone <your repo> && cd dark-16-baileys && npm install
OWNER_NUMBER=201001234567 npm run example
```

## Tests

`npm test` runs against mocked sockets only. No test imports a real connection or touches a WhatsApp account. `npm run typecheck` checks the typings.

## Publish (for the maintainer)

1. Check the name is free: `npm view dark-16-baileys` (a 404 means free). The name is lowercase in `package.json` ("Dark-16-baileys" in prose is fine).
2. Put your real GitHub URL in `repository`, `bugs`, `homepage` (replace `ModyAlmothawer`). Check `author` and `LICENSE`.
3. `npm install && npm test && npm run typecheck`
4. `npm pack --dry-run` and confirm only `src/`, `types/`, `README*.md`, `LICENSE`, `CHANGELOG.md` and `package.json` are listed.
5. `npm login` (turn on 2FA on npm first).
6. `npm publish --access public` (the first publish of a new name must be done by you; `prepublishOnly` runs the tests again).
7. Tag it: `git tag v0.1.0 && git push --tags`. For later versions use `npm version patch|minor` before publishing.

To use another name later, change `name` in `package.json`, the `import` lines in the READMEs and the example, and the GitHub URL placeholders. Nothing in `src/` depends on the name (the default browser label in `src/config.js` does, change it too).

## What v0.1 does not do yet

See the last section of [README.ar.md](./README.ar.md) in Arabic. In English: it was only tested against mocked sockets, never against a live WhatsApp account, so real-world behaviour (QR/pairing flow, reconnect after real drops, group admin lookups, native buttons, channel calls) follows the Baileys 6.7.24 types and source but is not proven. Group admin and owner checks rely on phone-number JIDs; accounts that WhatsApp exposes only as LID may not match until you add the LID digits to `owners`. State is a single JSON file (fine for small bots, not for heavy write loads or several processes). Rate limits and cooldowns live in memory and reset on restart. There is no database adapter, no i18n helper beyond the `messages` setting, no multi-account mode, no incoming media download helper, no list/poll/carousel helpers, no CommonJS build, and no sticker/audio conversion (that needs ffmpeg). Baileys itself tracks WhatsApp's protocol and can break when WhatsApp changes it.

## License

MIT
