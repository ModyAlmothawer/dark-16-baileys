import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defaultConfig, mergeConfig, validateConfig } from '../src/config.js'
import { CommandRegistry, loadCommandsDir, loadCommandFile, watchCommandsDir } from '../src/registry.js'
import { RateLimiter, AntiSpam, Cooldowns, compose } from '../src/middleware.js'
import { StateStore } from '../src/store.js'
import { extractText, parseCommand, buildMediaContent, detectMediaKind, renderButtonsText } from '../src/message.js'
import { parseChannelInvite, createNewsletterHelpers } from '../src/newsletter.js'
import { createLogger } from '../src/logger.js'
import { makeMockSock, sleep } from './_helpers.js'

const tmp = () => mkdtemp(join(tmpdir(), 'd16-'))

test('config: deep merge keeps defaults, arrays replace, defaults frozen', () => {
  const c = mergeConfig(defaultConfig, { rateLimit: { max: 2 }, prefix: ['#'], footer: undefined })
  assert.equal(c.rateLimit.max, 2)
  assert.equal(c.rateLimit.windowMs, defaultConfig.rateLimit.windowMs)
  assert.deepEqual(c.prefix, ['#'])
  assert.deepEqual(defaultConfig.prefix, ['.', '!', '/'])
  assert.throws(() => validateConfig(mergeConfig(defaultConfig, { owners: 'x' })), /owners/)
  assert.throws(() => validateConfig(mergeConfig(defaultConfig, { buttons: { mode: 'weird' } })), /buttons.mode/)
})

test('registry: validation, aliases, collisions, builtin replacement', () => {
  const r = new CommandRegistry()
  r.add({ name: 'Ping', aliases: ['p'], handler() {} })
  assert.equal(r.get('p').name, 'ping')
  assert.throws(() => r.add({ name: 'other', aliases: ['p'], handler() {} }), /already used/)
  assert.throws(() => r.add({ name: 'x y', handler() {} }), /name/)
  assert.throws(() => r.add({ name: 'x' }), /handler/)
  assert.throws(() => r.add({ name: 'x', handler() {}, permission: 'god' }), /permission/)
  assert.throws(() => r.add({ name: 'x', handler() {}, cooldown: -1 }), /cooldown/)
  r.add({ name: 'help', handler() {} }, { builtin: true })
  r.add({ name: 'help', handler() {} }) // user replaces builtin
  assert.equal(r.get('help').builtin, false)
})

test('registry: loads a directory, skips bad files, keeps going', async () => {
  const dir = await tmp()
  await mkdir(join(dir, 'sub'))
  await writeFile(join(dir, 'a.js'), `export default { name: 'a', category: 'x', handler() {} }`)
  await writeFile(join(dir, 'sub', 'b.mjs'), `export const name = 'b'; export const handler = () => {}`)
  await writeFile(join(dir, 'bad.js'), `export default { name: 'bad' }`)
  await writeFile(join(dir, 'broken.js'), `this is not javascript`)
  await writeFile(join(dir, '_skip.js'), `export default { name: 'skip', handler() {} }`)
  const r = new CommandRegistry()
  const { loaded, failed } = await loadCommandsDir(r, dir)
  assert.deepEqual(loaded.sort(), ['a', 'b'])
  assert.equal(failed.length, 2)
  assert.equal(r.get('skip'), undefined)
  assert.equal(r.byCategory().get('x').length, 1)
})

test('registry: failed reload keeps the old command, good reload replaces it', async () => {
  const dir = await tmp()
  const f = join(dir, 'a.js')
  await writeFile(f, `export default { name: 'a', description: 'v1', handler() {} }`)
  const r = new CommandRegistry()
  await loadCommandFile(r, f)
  await writeFile(f, `export default { name: 'a' }`)
  await assert.rejects(loadCommandFile(r, f, { bust: true }))
  assert.equal(r.get('a').description, 'v1')
  await writeFile(f, `export default { name: 'a', description: 'v2', handler() {} }`)
  await loadCommandFile(r, f, { bust: true })
  assert.equal(r.get('a').description, 'v2')
})

test('registry: hot reload picks up file changes', async () => {
  const dir = await tmp()
  const f = join(dir, 'a.js')
  await writeFile(f, `export default { name: 'a', description: 'v1', handler() {} }`)
  const r = new CommandRegistry()
  await loadCommandsDir(r, dir)
  const w = watchCommandsDir(r, dir)
  try {
    await sleep(100)
    await writeFile(f, `export default { name: 'a', description: 'v2', handler() {} }`)
    for (let i = 0; i < 40 && r.get('a').description !== 'v2'; i++) await sleep(100)
    assert.equal(r.get('a').description, 'v2')
  } finally { w.close() }
})

test('rate limiter and anti-spam use a sliding window', () => {
  let t = 0
  const rl = new RateLimiter({ max: 2, windowMs: 1000 }, () => t)
  assert.ok(rl.check('u').ok); assert.ok(rl.check('u').ok)
  const r = rl.check('u')
  assert.equal(r.ok, false); assert.ok(r.retryAfterMs > 0)
  t = 1500
  assert.ok(rl.check('u').ok)
  const as = new AntiSpam({ maxMessages: 2, windowMs: 1000, muteMs: 5000 }, () => t)
  assert.equal(as.check('u'), 'ok'); assert.equal(as.check('u'), 'ok')
  assert.equal(as.check('u'), 'just-muted'); assert.equal(as.check('u'), 'muted')
  t += 6000
  assert.equal(as.check('u'), 'ok')
})

test('cooldowns are per user and command', () => {
  let t = 0
  const c = new Cooldowns(() => t)
  assert.equal(c.take('u', 'x', 5), 0)
  assert.equal(c.take('u', 'x', 5), 5)
  assert.equal(c.take('v', 'x', 5), 0)
  assert.equal(c.take('u', 'y', 5), 0)
  t = 5001
  assert.equal(c.take('u', 'x', 5), 0)
  assert.equal(c.take('u', 'x', 0), 0)
})

test('compose runs in order and rejects double next()', async () => {
  const order = []
  await compose([async (c, n) => { order.push(1); await n(); order.push(4) }, async (c, n) => { order.push(2); await n() }])({}, async () => order.push(3))
  assert.deepEqual(order, [1, 2, 3, 4])
  await assert.rejects(compose([async (c, n) => { await n(); await n() }])({}, async () => {}), /multiple times/)
})

test('state store persists, flushes atomically, survives corrupt file', async () => {
  const dir = await tmp(); const file = join(dir, 's.json')
  const s = await new StateStore(file, { flushDelayMs: 10 }).load()
  s.set('chat1', 'lang', 'ar'); s.set('chat1', 'n', 3)
  await s.flush()
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { chat1: { lang: 'ar', n: 3 } })
  const s2 = await new StateStore(file).load()
  assert.equal(s2.get('chat1', 'lang'), 'ar')
  assert.equal(s2.get('chat1', 'missing', 'dflt'), 'dflt')
  s2.delete('chat1', 'lang'); s2.delete('chat1', 'n')
  assert.deepEqual(s2.all('chat1'), {})
  await writeFile(file, '{not json')
  const s3 = await new StateStore(file).load()
  assert.deepEqual(s3.data, {})
  assert.equal(await readFile(`${file}.corrupt`, 'utf8'), '{not json')
  const h = s3.forChat('c'); h.set('k', 1); assert.equal(h.get('k'), 1)
})

test('message helpers: text extraction, command parsing, media, buttons text', () => {
  assert.equal(extractText({ ephemeralMessage: { message: { extendedTextMessage: { text: 'hi' } } } }), 'hi')
  assert.equal(extractText({ imageMessage: { caption: 'cap' } }), 'cap')
  assert.equal(extractText({ buttonsResponseMessage: { selectedButtonId: '.menu' } }), '.menu')
  assert.equal(extractText({ interactiveResponseMessage: { nativeFlowResponseMessage: { paramsJson: '{"id":"x"}' } } }), 'x')
  assert.equal(extractText({ stickerMessage: {} }), '')
  assert.deepEqual(parseCommand('.Echo  a b', ['.', '!']), { prefix: '.', command: 'echo', args: ['a', 'b'], rest: 'a b' })
  assert.equal(parseCommand('hello', ['.']), null)
  assert.equal(parseCommand('.', ['.']), null)
  assert.equal(parseCommand('hello', ['']).command, 'hello')
  assert.deepEqual(buildMediaContent('https://x.com/a.jpg?x=1', { caption: 'c' }), { image: { url: 'https://x.com/a.jpg?x=1' }, caption: 'c' })
  assert.equal(buildMediaContent('/tmp/a.pdf').mimetype, 'application/pdf')
  assert.equal(buildMediaContent('/tmp/a.pdf').fileName, 'a.pdf')
  assert.equal(buildMediaContent('/tmp/a.mp3', { ptt: true }).ptt, true)
  assert.equal(detectMediaKind(Buffer.from([0x89, 0x50, 0x4e, 0x47])), 'image')
  assert.equal(detectMediaKind(Buffer.from('hello')), 'document')
  assert.throws(() => buildMediaContent(''), /required/)
  assert.throws(() => buildMediaContent('a.png', { type: 'nope' }), /unknown media/)
  const t = renderButtonsText({ text: 'Pick', footer: 'ft', buttons: [{ id: 'a', text: 'One' }, { id: 'b', text: 'Two' }] })
  assert.match(t, /1\. One\n2\. Two/); assert.match(t, /ft$/)
})

test('newsletter helpers call the socket correctly and validate input', async () => {
  const calls = []
  const sock = makeMockSock({
    newsletterFetchMessages: async (...a) => { calls.push(['fetch', ...a]); return [] },
    newsletterFollow: async (j) => { calls.push(['follow', j]) }
  })
  const nl = createNewsletterHelpers(() => sock)
  assert.equal(parseChannelInvite('https://whatsapp.com/channel/0029VaABCDEFGHIJ'), '0029VaABCDEFGHIJ')
  assert.equal(parseChannelInvite('0029VaABCDEFGHIJ'), '0029VaABCDEFGHIJ')
  assert.throws(() => parseChannelInvite('x'), /not a valid/)
  assert.throws(() => parseChannelInvite('https://evil.example/path/0029VaABCDEFGHIJ'), /not a valid/)
  const meta = await nl.metadata('https://whatsapp.com/channel/0029VaABCDEFGHIJ')
  assert.equal(meta.type, 'invite'); assert.equal(meta.key, '0029VaABCDEFGHIJ')
  assert.equal(await nl.follow('0029VaABCDEFGHIJ'), '120363000000000001@newsletter')
  await nl.fetchMessages('1@newsletter', { count: 5 })
  assert.deepEqual(calls[1], ['fetch', '1@newsletter', 5, undefined, undefined])
  assert.throws(() => nl.fetchMessages('123@s.whatsapp.net'), /@newsletter/)
  assert.throws(() => nl.fetchMessages('1@newsletter', { count: 0 }), /count/)
  await nl.send('1@newsletter', { text: 'hi' })
  assert.equal(sock.sent[0].jid, '1@newsletter')
  const offline = createNewsletterHelpers(() => null)
  assert.throws(() => offline.metadataByJid('1@newsletter'), /not connected/)
})

test('logger is pino-compatible and respects levels', () => {
  const lines = []
  const sink = { log: (l) => lines.push(l), warn: (l) => lines.push(l), error: (l) => lines.push(l) }
  const l = createLogger('warn', 'x', sink)
  l.info('no'); l.warn('yes'); l.child({ class: 'baileys' }).error({ err: new Error('boom') }, 'bad')
  l.trace({}, 'no')
  assert.equal(lines.length, 2)
  assert.match(lines[1], /baileys: bad \(boom\)/)
})
