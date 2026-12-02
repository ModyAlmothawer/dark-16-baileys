import { readFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Default configuration. Every key can be overridden. */
export const defaultConfig = Object.freeze({
  /** Command prefixes. A string or an array. Use '' to allow prefix-less commands. */
  prefix: ['.', '!', '/'],
  /** Owner phone numbers (digits only, with country code), e.g. '201001234567'. */
  owners: [],
  /** Directory with command files. null = do not auto-load. */
  commandsDir: null,
  /** Watch commandsDir and reload changed files without restarting. */
  hotReload: false,
  /** Register built-in `help` and `ping` commands. User commands with the same name replace them. */
  builtins: true,
  /** Text appended by ctx.replyWithFooter() and sendButtons(). */
  footer: '',
  /** Bot log level: silent | error | warn | info | debug. */
  logLevel: 'info',
  /** Baileys internal log level. Very noisy above 'warn'. */
  baileysLogLevel: 'silent',
  /** Ignore messages sent by the bot's own account. */
  ignoreSelf: true,
  /** Default per-user cooldown (seconds) for commands that do not set their own. */
  defaultCooldown: 1,
  /** Register SIGINT/SIGTERM handlers that call bot.stop(). */
  handleSignals: true,
  /** Also catch unhandledRejection / uncaughtException process-wide. Off by default: it is global. */
  handleProcessErrors: false,
  /** Fetch the latest WhatsApp Web version on start (falls back to the Baileys default on failure). */
  fetchLatestVersion: true,
  /** Channel (newsletter) JID followed once on the first connect. null = do not follow. */
  followChannel: '0029VbE2aom8aKvB4UNDyE22@newsletter',
  /** Browser triple shown in WhatsApp "Linked devices". */
  browser: ['dark-16-baileys', 'Chrome', '1.0.0'],
  /** Extra options passed straight to makeWASocket (they win over our defaults). */
  socket: {},
  auth: {
    /** Print the QR code in the terminal when linking. */
    printQR: true,
    /** Phone number (digits, country code) to link with a pairing code instead of a QR. */
    pairingNumber: null
  },
  reconnect: {
    baseDelayMs: 1000,
    maxDelayMs: 60000,
    factor: 2,
    /** 0..1, fraction of random jitter added to each delay. */
    jitter: 0.2,
    maxRetries: Infinity
  },
  rateLimit: {
    enabled: true,
    /** Max commands per user per window. */
    max: 5,
    windowMs: 10000
  },
  antiSpam: {
    enabled: true,
    /** More than this many messages inside windowMs mutes the user. */
    maxMessages: 8,
    windowMs: 5000,
    muteMs: 30000,
    /** Tell the user once when they get muted. */
    notify: true
  },
  state: {
    /** File name inside sessionDir. */
    file: 'state.json',
    flushDelayMs: 500
  },
  buttons: {
    /** 'text' = numbered text always (reliable). 'auto' = try native buttons, fall back to text on error. */
    mode: 'text',
    /** How long a numbered menu stays answerable. */
    pendingTtlMs: 120000
  },
  /** Cache group admin lists for this long. */
  adminCacheTtlMs: 60000,
  /** User-facing texts. Replace them to localise. A function gets the context. */
  messages: {
    noPermission: 'You are not allowed to use this command.',
    cooldown: (ctx, secondsLeft) => `Slow down. Try again in ${secondsLeft}s.`,
    rateLimited: 'Too many commands. Please wait a bit.',
    muted: 'You are sending messages too fast. Muted for a short while.',
    groupOnly: 'This command works in groups only.',
    error: 'Something went wrong. Please try again later.',
    /** null = stay silent on unknown commands. */
    unknownCommand: null
  },
  /** Central error hook. (error, ctx?) => void. Errors thrown here are swallowed. */
  onError: null
})

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype

/** Deep merge. Arrays and non-plain objects replace; undefined is ignored. */
export function mergeConfig(base, ...overrides) {
  const out = {}
  for (const k of Object.keys(base)) out[k] = isPlain(base[k]) ? mergeConfig(base[k]) : Array.isArray(base[k]) ? [...base[k]] : base[k]
  for (const o of overrides) {
    if (!o) continue
    for (const [k, v] of Object.entries(o)) {
      if (v === undefined) continue
      out[k] = isPlain(v) && isPlain(out[k]) ? mergeConfig(out[k], v) : v
    }
  }
  return out
}

/** Load a .json / .js / .mjs config file. For JS the default export (or the module itself) is used. */
export async function loadConfigFile(file) {
  const abs = resolve(file)
  const ext = extname(abs).toLowerCase()
  if (ext === '.json') return JSON.parse(await readFile(abs, 'utf8'))
  const mod = await import(pathToFileURL(abs).href)
  return mod.default ?? mod
}

/** Throws a readable Error for obviously wrong values. */
export function validateConfig(c) {
  const fail = (m) => { throw new TypeError(`dark-16-baileys config: ${m}`) }
  if (!Array.isArray(c.owners)) fail('owners must be an array of phone numbers')
  if (!(typeof c.prefix === 'string' || Array.isArray(c.prefix))) fail('prefix must be a string or an array')
  if (!['text', 'auto'].includes(c.buttons.mode)) fail("buttons.mode must be 'text' or 'auto'")
  if (c.followChannel !== null && !(typeof c.followChannel === 'string' && c.followChannel.endsWith('@newsletter'))) fail('followChannel must be a channel JID ending with @newsletter, or null')
  if (c.reconnect.baseDelayMs <= 0 || c.reconnect.factor < 1) fail('reconnect.baseDelayMs must be > 0 and factor >= 1')
  if (c.rateLimit.max < 1 || c.rateLimit.windowMs < 1) fail('rateLimit.max and windowMs must be >= 1')
  return c
}

/** Digits only. '+20 100-123' -> '20100123'. */
export const digits = (s) => String(s ?? '').replace(/\D/g, '')
