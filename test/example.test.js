import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { makeBot, makeMsg } from './_helpers.js'

const dir = fileURLToPath(new URL('../examples/basic/commands', import.meta.url))
const U = '202222222222@s.whatsapp.net'

test('example commands load and behave (mock socket)', async () => {
  const { bot, sock } = await makeBot({ commandsDir: dir, builtins: true, defaultCooldown: 0, rateLimit: { enabled: false } })
  assert.ok(bot.commands.get('say'))
  assert.equal(bot.commands.get('shutdown').hidden, true)
  await bot.handleMessage(makeMsg('.say hello', { from: U }))
  assert.equal(sock.sent.at(-1).content.text, 'hello')
  await bot.handleMessage(makeMsg('.start', { from: U }))
  assert.match(sock.sent.at(-1).content.text, /1\. Check the bot/)
  await bot.handleMessage(makeMsg('3', { from: U }))
  assert.match(sock.sent.at(-1).content.text, /1 time/)
  await bot.handleMessage(makeMsg('.start', { from: U }))
  await bot.handleMessage(makeMsg('1', { from: U }))
  assert.equal(sock.sent.at(-1).content.text, 'pong')
  await bot.handleMessage(makeMsg('.channel https://whatsapp.com/channel/0029VaABCDEFGHIJ', { from: U }))
  assert.match(sock.sent.at(-1).content.text, /@newsletter/)
  await bot.handleMessage(makeMsg('.shutdown', { from: U }))
  assert.match(sock.sent.at(-1).content.text, /not allowed/)
  await bot.handleMessage(makeMsg('.announce hi', { from: U }))
  assert.match(sock.sent.at(-1).content.text, /group/i)
  await bot.stop()
})
