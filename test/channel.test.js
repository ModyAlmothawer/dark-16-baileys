import test from 'node:test'
import assert from 'node:assert/strict'
import { createBot, channelInvite, defaultConfig } from '../src/index.js'
import { makeBot, makeMsg, makeMockSock, sleep } from './_helpers.js'

const CHANNEL = '0029VbE2aom8aKvB4UNDyE22@newsletter'
const LINK = 'https://whatsapp.com/channel/0029VbE2aom8aKvB4UNDyE22'

test('followChannel: default is the author channel, value must be a channel JID or null', () => {
  assert.equal(defaultConfig.followChannel, CHANNEL)
  assert.throws(() => createBot({ sessionDir: '/tmp/x', config: { followChannel: 'not-a-jid' } }), /followChannel/)
  assert.doesNotThrow(() => createBot({ sessionDir: '/tmp/x', config: { followChannel: null } }))
})

test('followChannel: follows once on the first connect and logs one info line naming it', async () => {
  const followed = []
  const logs = []
  const sock = makeMockSock({ newsletterFollow: async (jid) => { followed.push(jid); return {} } })
  const origLog = console.log
  console.log = (...a) => logs.push(a.join(' '))
  try {
    const { bot } = await makeBot({ followChannel: CHANNEL, logLevel: 'info' }, { sock })
    sock.ev.emit('connection.update', { connection: 'open' })
    await sleep(20)
    assert.deepEqual(followed, [CHANNEL])
    const lines = logs.filter((l) => l.includes('following channel'))
    assert.equal(lines.length, 1)
    assert.match(lines[0], /INFO/)
    assert.ok(lines[0].includes(CHANNEL))
    sock.ev.emit('connection.update', { connection: 'open' })
    await sleep(20)
    assert.equal(followed.length, 1, 'a later connect does not follow again')
    await bot.stop()
  } finally { console.log = origLog }
})

test('followChannel: a failing follow logs a warning, never blocks ready', async () => {
  const warns = []
  const sock = makeMockSock({ newsletterFollow: async () => { throw new Error('boom') } })
  const origWarn = console.warn
  console.warn = (...a) => warns.push(a.join(' '))
  try {
    const { bot } = await makeBot({ followChannel: CHANNEL, logLevel: 'warn' }, { sock })
    let ready = false
    bot.on('ready', () => { ready = true })
    sock.ev.emit('connection.update', { connection: 'open' })
    await sleep(20)
    assert.equal(ready, true)
    assert.ok(warns.some((w) => w.includes('WARN') && w.includes('could not follow channel') && w.includes(CHANNEL)))
    await bot.stop()
  } finally { console.warn = origWarn }
})

test('followChannel: null follows nothing', async () => {
  const followed = []
  const sock = makeMockSock({ newsletterFollow: async (jid) => { followed.push(jid); return {} } })
  const { bot } = await makeBot({ followChannel: null }, { sock })
  sock.ev.emit('connection.update', { connection: 'open' })
  await sleep(20)
  assert.deepEqual(followed, [])
  await bot.stop()
})

test('channelInvite: one invite per private chat, never in groups', async () => {
  const { bot, sock } = await makeBot()
  bot.use(channelInvite({ link: LINK, text: 'Join our channel:' }))
  await bot.handleMessage(makeMsg('hi'))
  await bot.handleMessage(makeMsg('hi again'))
  const invites = sock.sent.filter((s) => s.jid === '201111111111@s.whatsapp.net')
  assert.equal(invites.length, 1)
  assert.equal(invites[0].content.text, `Join our channel:\n${LINK}`)
  assert.ok(bot.state.get('201111111111@s.whatsapp.net', 'channelInviteSent'))
  await bot.handleMessage(makeMsg('group hi', { group: '120363000000000001@g.us' }))
  assert.equal(sock.sent.filter((s) => s.jid.endsWith('@g.us')).length, 0)
  await bot.stop()
})

test('channelInvite: {link} is replaced, a bare code is accepted', async () => {
  const { bot, sock } = await makeBot()
  bot.use(channelInvite({ link: '0029VbE2aom8aKvB4UNDyE22', text: 'قناتنا: {link}' }))
  await bot.handleMessage(makeMsg('hello', { from: '201999999999@s.whatsapp.net' }))
  assert.equal(sock.sent[0].content.text, `قناتنا: ${LINK}`)
  await bot.stop()
})

test('channelInvite: a failing send is logged and the pipeline continues', async () => {
  const mw = channelInvite({ link: LINK })
  const warns = []
  let reached = false
  const ctx = {
    jid: '201111111111@s.whatsapp.net',
    isGroup: false,
    state: { get: () => undefined, set: () => {} },
    reply: async () => { throw new Error('nope') },
    bot: { logger: { warn: (m) => warns.push(m) } }
  }
  await mw(ctx, async () => { reached = true })
  assert.equal(reached, true)
  assert.match(warns[0], /channelInvite/)
})
