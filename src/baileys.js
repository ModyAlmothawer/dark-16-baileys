import { join } from 'node:path'
import { createLogger } from './logger.js'

/**
 * Default socket factory: real Baileys (@whiskeysockets/baileys 6.7.24).
 * Loaded lazily so tests and tools never import Baileys unless a real bot starts.
 * Must return the socket. Credentials are saved by this function.
 * @param {{sessionDir: string, config: object, logger: object}} p
 */
export async function createBaileysSocket({ sessionDir, config, logger }) {
  const baileys = await import('@whiskeysockets/baileys')
  const makeWASocket = baileys.makeWASocket ?? baileys.default
  const { useMultiFileAuthState, makeCacheableSignalKeyStore, fetchLatestBaileysVersion } = baileys

  const { state, saveCreds } = await useMultiFileAuthState(join(sessionDir, 'auth'))
  const baileysLogger = createLogger(config.baileysLogLevel, 'baileys')

  let version
  if (config.fetchLatestVersion) {
    try { ({ version } = await fetchLatestBaileysVersion()) }
    catch (err) { logger.warn(`could not fetch latest WhatsApp Web version, using the Baileys default (${err.message})`) }
  }

  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, baileysLogger) },
    logger: baileysLogger,
    browser: config.browser,
    markOnlineOnConnect: false,
    ...config.socket
  })
  sock.ev.on('creds.update', saveCreds)
  return sock
}
