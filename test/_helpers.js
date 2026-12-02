import { EventEmitter } from 'node:events'
import { createBot } from '../src/index.js'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** A fake socket. Nothing here can reach WhatsApp. */
export function makeMockSock(overrides = {}) {
  const ev = new EventEmitter()
  const sent = []
  const sock = {
    ev,
    sent,
    ended: false,
    authState: { creds: { registered: true } },
    sendMessage: async (jid, content, options) => { sent.push({ jid, content, options }); return { key: { id: `out${sent.length}` } } },
    end() { sock.ended = true },
    groupMetadata: async () => ({ participants: [{ id: '201111111111@s.whatsapp.net', admin: 'admin' }, { id: '202222222222@s.whatsapp.net' }] }),
    sendPresenceUpdate: async () => {},
    requestPairingCode: async () => 'ABCD1234',
    newsletterMetadata: async (type, key) => ({ id: '120363000000000001@newsletter', type, key, name: 'Test' }),
    newsletterFollow: async () => ({}),
    newsletterUnfollow: async () => ({}),
    newsletterFetchMessages: async () => ([{ server_id: '1' }]),
    newsletterReactMessage: async () => {},
    ...overrides
  }
  return sock
}

let n = 0
export function makeMsg(text, { from = '201111111111@s.whatsapp.net', group = null, fromMe = false } = {}) {
  n++
  return {
    key: { id: `m${n}-${Math.random()}`, remoteJid: group ?? from, participant: group ? from : undefined, fromMe },
    message: { conversation: text },
    pushName: 'Tester'
  }
}

/** Bot wired to a mock socket. Returns { bot, sock, dir }. */
export async function makeBot(config = {}, { start = true, sock = makeMockSock() } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'd16-'))
  const bot = createBot({
    sessionDir: dir,
    socketFactory: async () => sock,
    config: { logLevel: 'silent', handleSignals: false, builtins: false, antiSpam: { enabled: false }, ...config }
  })
  if (start) await bot.start()
  return { bot, sock, dir }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
