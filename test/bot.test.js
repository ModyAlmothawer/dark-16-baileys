import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createBot } from '../src/index.js'
import { makeBot, makeMockSock, makeMsg, sleep } from './_helpers.js'

const OWNER = '209999999999@s.whatsapp.net'
const ADMIN = '201111111111@s.whatsapp.net'
const USER = '202222222222@s.whatsapp.net'
const GROUP = '120363111111111111@g.us'
const texts = (sock) => sock.sent.map((s) => s.content.text)

test('createBot requires sessionDir', () => {
  assert.throws(() => createBot({}), /sessionDir/)
})

test('runs a command with args, quotes the message, ignores non-commands and own messages', async () => {
  const { bot, sock } = await makeBot()
  bot.command({ name: 'echo', handler: (ctx) => ctx.reply(ctx.args.join(' ')) })
  let plain = 0
  bot.on('message', () => plain++)
  await bot.handleMessage(makeMsg('.echo hello world', { from: USER }))
  await bot.handleMessage(makeMsg('just chatting', { from: USER }))
  await bot.handleMessage(makeMsg('.echo mine', { from: USER, fromMe: true }))
  assert.deepEqual(texts(sock), ['hello world'])
  assert.ok(sock.sent[0].options.quoted)
  assert.equal(plain, 1)
  await bot.stop()
})

test('permissions: owner, admin (group metadata), user, groupOnly; fails closed', async () => {
  const { bot, sock } = await makeBot({ owners: ['+20 9999-99-9999'], defaultCooldown: 0 })
  bot.command({ name: 'o', permission: 'owner', handler: (c) => c.reply('owner ok') })
  bot.command({ name: 'a', permission: 'admin', handler: (c) => c.reply('admin ok') })
  bot.command({ name: 'g', groupOnly: true, handler: (c) => c.reply('group ok') })
  await bot.handleMessage(makeMsg('.o', { from: USER }))
  await bot.handleMessage(makeMsg('.o', { from: OWNER }))
  await bot.handleMessage(makeMsg('.a', { from: USER, group: GROUP }))
  await bot.handleMessage(makeMsg('.a', { from: ADMIN, group: GROUP }))
  await bot.handleMessage(makeMsg('.a', { from: ADMIN })) // admin cmd in private chat: denied
  await bot.handleMessage(makeMsg('.a', { from: OWNER, group: GROUP })) // owner passes
  await bot.handleMessage(makeMsg('.g', { from: USER }))
  await bot.handleMessage(makeMsg('.g', { from: USER, group: GROUP }))
  const t = texts(sock)
  assert.equal(t[0], bot.config.messages.noPermission)
  assert.deepEqual(t.slice(1, 3), ['owner ok', bot.config.messages.noPermission])
  assert.equal(t[3], 'admin ok')
  assert.equal(t[4], bot.config.messages.noPermission)
  assert.equal(t[5], 'admin ok')
  assert.equal(t[6], bot.config.messages.groupOnly)
  assert.equal(t[7], 'group ok')
  // metadata failure => not admin
  sock.groupMetadata = async () => { throw new Error('boom') }
  bot.adminCache.clear()
  await bot.handleMessage(makeMsg('.a', { from: ADMIN, group: GROUP }))
  assert.equal(texts(sock).at(-1), bot.config.messages.noPermission)
  await bot.stop()
})

test('cooldown applies per user and owners are exempt', async () => {
  const { bot, sock } = await makeBot({ owners: ['209999999999'], rateLimit: { enabled: false } })
  bot.command({ name: 'c', cooldown: 60, handler: (c) => c.reply('ran') })
  await bot.handleMessage(makeMsg('.c', { from: USER }))
  await bot.handleMessage(makeMsg('.c', { from: USER }))
  await bot.handleMessage(makeMsg('.c', { from: ADMIN }))
  await bot.handleMessage(makeMsg('.c', { from: OWNER }))
  await bot.handleMessage(makeMsg('.c', { from: OWNER }))
  assert.deepEqual(texts(sock), ['ran', bot.config.messages.cooldown({}, 60), 'ran', 'ran', 'ran'])
  await bot.stop()
})

test('rate limit blocks bursts of commands', async () => {
  const { bot, sock } = await makeBot({ rateLimit: { max: 2, windowMs: 60000 }, defaultCooldown: 0 })
  bot.command({ name: 'x', handler: (c) => c.reply('ok') })
  for (let i = 0; i < 4; i++) await bot.handleMessage(makeMsg('.x', { from: USER }))
  assert.deepEqual(texts(sock), ['ok', 'ok', bot.config.messages.rateLimited, bot.config.messages.rateLimited])
  await bot.stop()
})

test('anti-spam mutes a flooder, notifies once, stays silent after', async () => {
  const { bot, sock } = await makeBot({ antiSpam: { enabled: true, maxMessages: 3, windowMs: 60000, muteMs: 60000 }, rateLimit: { enabled: false }, defaultCooldown: 0 })
  bot.command({ name: 'x', handler: (c) => c.reply('ok') })
  for (let i = 0; i < 7; i++) await bot.handleMessage(makeMsg('.x', { from: USER }))
  assert.equal(texts(sock).filter((t) => t === 'ok').length, 3)
  assert.equal(texts(sock).filter((t) => t === bot.config.messages.muted).length, 1)
  await bot.stop()
})

test('error handler: handler throws, onError throws, reply fails: bot survives', async () => {
  const seen = []
  const { bot, sock } = await makeBot({ onError: (e, ctx) => { seen.push(e.message); throw new Error('hook bug') }, defaultCooldown: 0, rateLimit: { enabled: false } })
  bot.command({ name: 'boom', handler: () => { throw new Error('kaboom') } })
  bot.command({ name: 'async', handler: async () => { await sleep(1); throw new Error('async kaboom') } })
  bot.command({ name: 'fine', handler: (c) => c.reply('fine') })
  await bot.handleMessage(makeMsg('.boom', { from: USER }))
  await bot.handleMessage(makeMsg('.async', { from: USER }))
  sock.sendMessage = async () => { throw new Error('network down') }
  await bot.handleMessage(makeMsg('.boom', { from: USER })) // reply in error handler fails too
  sock.sendMessage = async (j, c) => { sock.sent.push({ jid: j, content: c }) }
  await bot.handleMessage(makeMsg('.fine', { from: USER }))
  assert.deepEqual(seen, ['kaboom', 'async kaboom', 'kaboom'])
  assert.equal(texts(sock)[0], bot.config.messages.error)
  assert.equal(texts(sock).at(-1), 'fine')
  await bot.stop()
})

test('middleware can short-circuit and sees every message', async () => {
  const { bot, sock } = await makeBot()
  const order = []
  bot.use(async (ctx, next) => { order.push('a'); if (ctx.text.includes('blocked')) return; await next(); order.push('c') })
  bot.command({ name: 'x', handler: (c) => { order.push('b'); return c.reply('x') } })
  await bot.handleMessage(makeMsg('.x', { from: USER }))
  await bot.handleMessage(makeMsg('.x blocked', { from: USER }))
  assert.deepEqual(order, ['a', 'b', 'c', 'a'])
  assert.equal(sock.sent.length, 1)
  await bot.stop()
})

test('per-chat state is shared with commands and persisted to JSON', async () => {
  const { bot, dir } = await makeBot({ state: { flushDelayMs: 5 }, defaultCooldown: 0, rateLimit: { enabled: false } })
  bot.command({ name: 'count', handler: async (c) => { const n = c.state.get('n', 0) + 1; c.state.set('n', n); await c.reply(String(n)) } })
  await bot.handleMessage(makeMsg('.count', { from: USER, group: GROUP }))
  await bot.handleMessage(makeMsg('.count', { from: USER, group: GROUP }))
  await bot.stop() // flushes
  const saved = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8'))
  assert.equal(saved[GROUP].n, 2)
})

test('helpers: footer, media, auto-detected type', async () => {
  const { bot, sock } = await makeBot({ footer: 'via bot' })
  await bot.sendWithFooter('J', 'hello')
  await bot.sendMedia('J', 'https://x.com/p.png', { caption: 'pic' })
  await bot.sendMedia('J', Buffer.from('RIFFxxxxWEBP'))
  assert.equal(sock.sent[0].content.text, 'hello\n\nvia bot')
  assert.deepEqual(sock.sent[1].content, { image: { url: 'https://x.com/p.png' }, caption: 'pic' })
  assert.ok(sock.sent[2].content.sticker)
  await bot.stop()
})

test('buttons: numbered text fallback, number reply triggers onSelect / command', async () => {
  const { bot, sock } = await makeBot({ footer: 'ft', defaultCooldown: 0, rateLimit: { enabled: false } })
  const picked = []
  bot.command({ name: 'menu', handler: (c) => c.sendButtons({ text: 'Choose', buttons: [{ id: '.about', text: 'About' }, { id: '.ping2', text: 'Ping' }] }) })
  bot.command({ name: 'about', handler: (c) => c.reply('about page') })
  bot.command({ name: 'poll', handler: (c) => c.sendButtons({ text: 'Vote', buttons: ['Yes', 'No'], onSelect: (b) => picked.push(b.text) }) })
  await bot.handleMessage(makeMsg('.menu', { from: USER }))
  assert.match(sock.sent[0].content.text, /1\. About\n2\. Ping/)
  await bot.handleMessage(makeMsg('1', { from: USER }))
  assert.equal(texts(sock)[1], 'about page')
  await bot.handleMessage(makeMsg('1', { from: USER })) // menu consumed, plain text now
  assert.equal(sock.sent.length, 2)
  await bot.handleMessage(makeMsg('.poll', { from: USER }))
  await bot.handleMessage(makeMsg('2', { from: ADMIN })) // someone else's number: ignored
  await bot.handleMessage(makeMsg('2', { from: USER }))
  assert.deepEqual(picked, ['No'])
  await bot.stop()
})

test("buttons mode 'auto': tries native, falls back to text when it fails", async () => {
  const { bot, sock } = await makeBot({ buttons: { mode: 'auto' } })
  const r1 = await bot.sendButtons('J', { text: 'Pick', buttons: ['A', 'B'] })
  assert.equal(r1.mode, 'native')
  assert.equal(sock.sent[0].content.buttons[0].buttonText.displayText, 'A')
  const real = sock.sendMessage
  sock.sendMessage = async (j, c, o) => { if (c.buttons) throw new Error('unsupported'); return real(j, c, o) }
  const r2 = await bot.sendButtons('J', { text: 'Pick', buttons: ['A', 'B'] })
  assert.equal(r2.mode, 'text')
  assert.match(sock.sent.at(-1).content.text, /1\. A/)
  await assert.rejects(bot.sendButtons('J', { buttons: [] }), /non-empty/)
  await bot.stop()
})

test('built-in help and ping exist and can be replaced by user commands', async () => {
  const { bot, sock } = await makeBot({ builtins: true })
  bot.command({ name: 'zzz', category: 'fun', description: 'sleepy', handler() {} })
  await bot.handleMessage(makeMsg('.help', { from: USER }))
  assert.match(sock.sent[0].content.text, /\*fun\*[\s\S]*zzz - sleepy/)
  await bot.stop()
  const b2 = await makeBot({ builtins: true }, { start: false })
  b2.bot.command({ name: 'ping', handler: (c) => c.reply('custom') })
  await b2.bot.start()
  await b2.bot.handleMessage(makeMsg('.ping', { from: USER }))
  assert.equal(texts(b2.sock)[0], 'custom')
  await b2.bot.stop()
})

test('connection: QR, ready, backoff reconnect, reset after open', async () => {
  const socks = []
  const bot = createBot({
    sessionDir: '/tmp/unused-d16',
    socketFactory: async () => { const s = makeMockSock(); socks.push(s); return s },
    config: { logLevel: 'silent', handleSignals: false, builtins: false, auth: { printQR: false }, reconnect: { baseDelayMs: 20, factor: 2, jitter: 0, maxDelayMs: 100 } }
  })
  const events = []
  bot.on('qr', (q) => events.push(['qr', q]))
  bot.on('ready', () => events.push(['ready']))
  bot.on('reconnecting', (r) => events.push(['reconnecting', r.attempt, r.delayMs]))
  await bot.start()
  socks[0].ev.emit('connection.update', { qr: 'QRDATA' })
  socks[0].ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 428 } } } })
  await sleep(40)
  assert.equal(socks.length, 2)
  socks[1].ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 428 } } } })
  await sleep(60)
  assert.equal(socks.length, 3)
  socks[2].ev.emit('connection.update', { connection: 'open' })
  socks[2].ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 408 } } } })
  await sleep(40)
  assert.equal(socks.length, 4)
  assert.deepEqual(events.filter((e) => e[0] === 'reconnecting'), [['reconnecting', 1, 20], ['reconnecting', 2, 40], ['reconnecting', 1, 20]])
  assert.deepEqual(events[0], ['qr', 'QRDATA'])
  assert.ok(socks[0].ended, 'old socket was closed')
  await bot.stop()
  assert.ok(socks[3].ended)
})

test('connection: logged out and replaced do not reconnect; restartRequired reconnects at once', async () => {
  for (const [code, shouldReconnect] of [[401, false], [440, false], [515, true]]) {
    const socks = []
    const bot = createBot({ sessionDir: '/tmp/unused-d16', socketFactory: async () => { const s = makeMockSock(); socks.push(s); return s }, config: { logLevel: 'silent', handleSignals: false, reconnect: { baseDelayMs: 5000 } } })
    let fatal = null
    bot.on('logged-out', (e) => { fatal = e }); bot.on('fatal', (e) => { fatal = e })
    await bot.start()
    socks[0].ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: code } } } })
    await sleep(30)
    assert.equal(socks.length, shouldReconnect ? 2 : 1, `code ${code}`)
    assert.equal(!!fatal, !shouldReconnect)
    await bot.stop()
  }
})

test('connection: giveup after maxRetries, factory errors are retried, stop cancels timers', async () => {
  let calls = 0
  const bot = createBot({ sessionDir: '/tmp/unused-d16', socketFactory: async () => { calls++; throw new Error('no net') }, config: { logLevel: 'silent', handleSignals: false, reconnect: { baseDelayMs: 5, jitter: 0, maxRetries: 2 } } })
  let gaveUp = false
  bot.on('giveup', () => { gaveUp = true })
  await bot.start()
  await sleep(100)
  assert.equal(calls, 3)
  assert.ok(gaveUp)
  await bot.stop()
  const b2 = createBot({ sessionDir: '/tmp/unused-d16', socketFactory: async () => { throw new Error('x') }, config: { logLevel: 'silent', handleSignals: false, reconnect: { baseDelayMs: 10000 } } })
  await b2.start(); await b2.stop() // would hang the test runner if the timer stayed
  assert.equal(b2.reconnectTimer, null)
})

test('pairing code is requested once when a number is configured and device is unregistered', async () => {
  const sock = makeMockSock({ authState: { creds: { registered: false } } })
  let n = 0
  sock.requestPairingCode = async (num) => { n++; assert.equal(num, '201001234567'); return 'ABCD1234' }
  const { bot } = await makeBot({ auth: { pairingNumber: '+20 100 123 4567', printQR: false } }, { sock })
  let code
  bot.on('pairing-code', (c) => { code = c })
  sock.ev.emit('connection.update', { qr: 'x' })
  sock.ev.emit('connection.update', { qr: 'y' })
  await sleep(10)
  assert.equal(code, 'ABCD-1234')
  assert.equal(n, 1)
  await bot.stop()
})

test('stale socket events are ignored after reconnect and stop is idempotent', async () => {
  const socks = []
  const bot = createBot({ sessionDir: '/tmp/unused-d16', socketFactory: async () => { const s = makeMockSock(); socks.push(s); return s }, config: { logLevel: 'silent', handleSignals: false, builtins: false, reconnect: { baseDelayMs: 5, jitter: 0 } } })
  bot.command({ name: 'x', handler: (c) => c.reply('x') })
  await bot.start()
  socks[0].ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 500 } } } })
  await sleep(30)
  socks[0].ev.emit('messages.upsert', { type: 'notify', messages: [makeMsg('.x')] })
  socks[1].ev.emit('messages.upsert', { type: 'append', messages: [makeMsg('.x')] })
  await sleep(10)
  assert.equal(socks[0].sent.length + socks[1].sent.length, 0)
  socks[1].ev.emit('messages.upsert', { type: 'notify', messages: [makeMsg('.x')] })
  await sleep(10)
  assert.equal(socks[1].sent.length, 1)
  await bot.stop(); await bot.stop()
})

test('config file is loaded and explicit config wins', async () => {
  const { mkdtemp, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const dir = await mkdtemp(join(tmpdir(), 'd16-'))
  await writeFile(join(dir, 'bot.config.json'), JSON.stringify({ prefix: '#', footer: 'from file', rateLimit: { max: 9 } }))
  const bot = createBot({ sessionDir: dir, configFile: join(dir, 'bot.config.json'), socketFactory: async () => makeMockSock(), config: { logLevel: 'silent', handleSignals: false, footer: 'explicit' } })
  await bot.start()
  assert.deepEqual(bot.prefixes, ['#'])
  assert.equal(bot.config.footer, 'explicit')
  assert.equal(bot.config.rateLimit.max, 9)
  await bot.stop()
})

test('commandsDir autoloads on start', async () => {
  const { mkdtemp, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const cdir = await mkdtemp(join(tmpdir(), 'd16c-'))
  await writeFile(join(cdir, 'hi.js'), `export default { name: 'hi', aliases: ['hey'], handler: (c) => c.reply('hi!') }`)
  const { bot, sock } = await makeBot({ commandsDir: cdir })
  await bot.handleMessage(makeMsg('!hey', { from: USER }))
  assert.equal(texts(sock)[0], 'hi!')
  await bot.stop()
})
