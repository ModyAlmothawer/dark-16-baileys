import type { EventEmitter } from 'node:events'
import type { WAMessage, WASocket, AnyMessageContent, MiscMessageGenerationOptions } from '@whiskeysockets/baileys'

export type Permission = 'user' | 'admin' | 'owner'
export type LogLevel = 'silent' | 'error' | 'warn' | 'info' | 'debug'
export type MediaType = 'image' | 'video' | 'audio' | 'sticker' | 'document'
export type MediaSource = string | Buffer | { url: string }

/** Text or a function that builds it (for localisation). */
export type Message<A extends unknown[] = []> = string | null | ((ctx: Context, ...args: A) => string)

export interface Config {
  /** Command prefixes. Default ['.', '!', '/']. */
  prefix: string | string[]
  /** Owner phone numbers, digits with country code. */
  owners: string[]
  /** Directory of command files to auto-load. */
  commandsDir: string | null
  /** Reload command files when they change. */
  hotReload: boolean
  /** Register built-in `help` and `ping`. */
  builtins: boolean
  footer: string
  logLevel: LogLevel
  baileysLogLevel: LogLevel
  ignoreSelf: boolean
  /** Seconds. */
  defaultCooldown: number
  handleSignals: boolean
  handleProcessErrors: boolean
  fetchLatestVersion: boolean
  /** Channel (newsletter) JID followed once on the first connect. null = do not follow. */
  followChannel: string | null
  browser: [string, string, string]
  /** Passed to makeWASocket; wins over our defaults. */
  socket: Record<string, unknown>
  auth: { printQR: boolean; pairingNumber: string | null }
  reconnect: { baseDelayMs: number; maxDelayMs: number; factor: number; jitter: number; maxRetries: number }
  rateLimit: { enabled: boolean; max: number; windowMs: number }
  antiSpam: { enabled: boolean; maxMessages: number; windowMs: number; muteMs: number; notify: boolean }
  state: { file: string; flushDelayMs: number }
  buttons: { mode: 'text' | 'auto'; pendingTtlMs: number }
  adminCacheTtlMs: number
  messages: {
    noPermission: Message
    cooldown: Message<[secondsLeft: number]>
    rateLimited: Message<[secondsLeft: number]>
    muted: Message
    groupOnly: Message
    error: Message<[error: Error]>
    unknownCommand: Message
  }
  onError: ((error: Error, ctx?: Context) => void | Promise<void>) | null
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends (...a: any[]) => any ? T[K] : T[K] extends object ? DeepPartial<T[K]> : T[K] }

export interface CreateBotOptions {
  /** Folder for the WhatsApp login (auth/) and state.json. Keep it private and back it up. */
  sessionDir: string
  /** Overrides of the defaults. */
  config?: DeepPartial<Config>
  /** Optional .json/.js config file. Order: defaults < file < `config`. */
  configFile?: string
  /** Advanced/testing: replace the Baileys socket. Must return an object with an `ev` emitter. */
  socketFactory?: (p: { sessionDir: string; config: Config; logger: Logger }) => Promise<SocketLike> | SocketLike
}

export type SocketLike = Pick<WASocket, 'ev'> & Partial<WASocket>

export interface Logger {
  level: string
  child(bindings?: object): Logger
  error(...a: unknown[]): void
  warn(...a: unknown[]): void
  info(...a: unknown[]): void
  debug(...a: unknown[]): void
  trace(...a: unknown[]): void
}

export interface Button { id?: string | number; text: string }
export interface SelectedButton { id: string; text: string; onSelect?: ButtonHandler }
export type ButtonHandler = (button: SelectedButton, ctx: Context) => unknown

export interface SendButtonsOptions {
  text?: string
  title?: string
  footer?: string
  /** Up to 10. Strings are allowed: ['Yes', 'No']. A button id may be a command like '.menu'. */
  buttons: Array<Button | string>
  /** Called when the user picks one. Without it the button id is handled as a message (e.g. a command). */
  onSelect?: ButtonHandler
  /** Overrides config.buttons.mode for this call. */
  mode?: 'text' | 'auto'
}

export interface MediaOptions {
  /** Auto-detected from the extension / file header when omitted. */
  type?: MediaType
  caption?: string
  mimetype?: string
  fileName?: string
  /** Send audio as a voice note. */
  ptt?: boolean
  /** Send video as a looping GIF. */
  gif?: boolean
}

export interface Selection { id: string; text: string; onSelect?: ButtonHandler }

/** What every command handler and middleware receives. */
export interface Context {
  bot: Bot
  /** Raw Baileys message. */
  msg: WAMessage
  /** The live socket (changes on reconnect; read it from here, do not cache it). */
  readonly sock: WASocket
  /** Chat JID. */
  jid: string
  /** Sender JID (participant in groups). */
  sender: string
  /** Sender phone digits. */
  senderNumber: string
  pushName: string
  isGroup: boolean
  isOwner: boolean
  /** Message text or caption ('' if none). */
  text: string
  /** Baileys message type key, e.g. 'imageMessage'. */
  type: string | null
  isCommand: boolean
  prefix: string
  /** Lower-cased command name as typed (can be an alias). */
  command: string
  args: string[]
  /** Everything after the command name. */
  rest: string
  /** The resolved command (only inside command handlers). */
  cmd?: Command
  /** Set when this message is a pick from a button menu. */
  selection: Selection | null
  /** Persisted key/value store for this chat. */
  state: ChatState
  newsletter: NewsletterHelpers
  send(content: AnyMessageContent | string, options?: MiscMessageGenerationOptions): Promise<WAMessage | undefined>
  /** Reply quoting the incoming message. */
  reply(content: AnyMessageContent | string, options?: MiscMessageGenerationOptions): Promise<WAMessage | undefined>
  /** Reply with the footer (config.footer by default) appended. */
  replyWithFooter(text: string, footer?: string): Promise<WAMessage | undefined>
  sendButtons(options: SendButtonsOptions): Promise<{ mode: 'native' | 'text'; message: WAMessage | undefined }>
  sendMedia(source: MediaSource, options?: MediaOptions): Promise<WAMessage | undefined>
  react(emoji: string): Promise<WAMessage | undefined>
  /** Handle `text` as if this user had just sent it (e.g. run another command). */
  run(text: string): Promise<void>
  typing(on?: boolean): Promise<void> | undefined
}

export interface ChatState {
  get<T = unknown>(key: string, fallback?: T): T
  set(key: string, value: unknown): void
  delete(key: string): void
  all(): Record<string, unknown>
  clear(): void
}

/** A command module. Export this as default (or as named exports). */
export interface CommandDefinition {
  /** Letters, digits, _ and -. Case-insensitive. */
  name: string
  aliases?: string[]
  category?: string
  description?: string
  usage?: string
  /** Default 'user'. 'admin' = group admin (or owner). 'owner' = config.owners only. */
  permission?: Permission
  /** Seconds, per user and command. Owners are exempt. Default config.defaultCooldown. */
  cooldown?: number
  groupOnly?: boolean
  /** Hide from help. */
  hidden?: boolean
  handler: (ctx: Context) => unknown
}

export interface Command extends Required<Omit<CommandDefinition, 'cooldown'>> {
  cooldown: number | undefined
  file: string | null
  builtin: boolean
}

export type Middleware = (ctx: Context, next: () => Promise<void>) => unknown

export interface ChannelInviteOptions {
  /** Channel link (https://whatsapp.com/channel/<code>) or the bare invite code. */
  link: string
  /** Message body. `{link}` is replaced with the invite link. Default: 'Join our channel: {link}'. */
  text?: string
}

/** Middleware that sends the channel invite link once per private chat, on first contact. */
export declare function channelInvite(options: ChannelInviteOptions): Middleware

export interface NewsletterMetadata { id: string; [k: string]: unknown }

export interface NewsletterHelpers {
  isNewsletterJid(jid: unknown): jid is string
  parseChannelInvite(inviteOrLink: string): string
  /** Metadata from an invite code or https://whatsapp.com/channel/<code> link. */
  metadata(inviteOrLink: string): Promise<NewsletterMetadata | null>
  metadataByJid(jid: string): Promise<NewsletterMetadata | null>
  /** Follow by JID, invite code or link. Resolves to the channel JID. */
  follow(target: string): Promise<string>
  unfollow(jid: string): Promise<string>
  fetchMessages(jid: string, options?: { count?: number; since?: number; after?: number }): Promise<unknown>
  /** Only works on channels you own or administer. */
  send(jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions): Promise<WAMessage | undefined>
  react(jid: string, serverId: string | number, emoji?: string): Promise<void>
}

export interface BotEvents {
  connecting: []
  qr: [qr: string]
  'pairing-code': [code: string]
  ready: [sock: WASocket]
  close: [info: { code?: number; error?: unknown }]
  reconnecting: [info: { attempt: number; delayMs: number }]
  'logged-out': [info: { code: number; reason: string }]
  fatal: [info: { code: number; reason: string }]
  giveup: [info: { attempts: number }]
  message: [ctx: Context]
  command: [ctx: Context, cmd: Command]
  button: [ctx: Context]
  botError: [error: Error, ctx?: Context]
  stopped: []
}

export declare class Bot extends EventEmitter {
  constructor(options: CreateBotOptions)
  readonly sessionDir: string
  readonly config: Config
  readonly logger: Logger
  readonly prefixes: string[]
  readonly commands: CommandRegistry
  readonly newsletter: NewsletterHelpers
  /** Per-chat persisted state. */
  readonly state: StateStore
  readonly sock: WASocket | null
  readonly connected: boolean

  on<K extends keyof BotEvents>(event: K, listener: (...args: BotEvents[K]) => void): this
  once<K extends keyof BotEvents>(event: K, listener: (...args: BotEvents[K]) => void): this

  start(): Promise<this>
  stop(): Promise<void>
  use(middleware: Middleware): this
  command(definition: CommandDefinition): Command
  loadCommands(dir: string): Promise<{ loaded: string[]; failed: Array<{ file: string; error: Error }> }>
  handleMessage(msg: WAMessage): Promise<void>
  isGroupAdmin(groupJid: string, senderJid: string): Promise<boolean>

  send(jid: string, content: AnyMessageContent | string, options?: MiscMessageGenerationOptions): Promise<WAMessage | undefined>
  sendWithFooter(jid: string, text: string, options?: MiscMessageGenerationOptions & { footer?: string }): Promise<WAMessage | undefined>
  sendMedia(jid: string, source: MediaSource, options?: MediaOptions & { quoted?: WAMessage }): Promise<WAMessage | undefined>
  sendButtons(jid: string, options: SendButtonsOptions & { quoted?: WAMessage; sender?: string }): Promise<{ mode: 'native' | 'text'; message: WAMessage | undefined }>
}

export declare function createBot(options: CreateBotOptions): Bot
export declare const defaultConfig: Readonly<Config>
export declare function mergeConfig<T extends object>(base: T, ...overrides: Array<DeepPartial<T> | undefined>): T
export declare function loadConfigFile(file: string): Promise<DeepPartial<Config>>
/** Identity helper that gives editors autocomplete in command files. */
export declare function defineCommand(def: CommandDefinition): CommandDefinition
export declare const DISCONNECT: { loggedOut: 401; forbidden: 403; connectionReplaced: 440; restartRequired: 515 }

export declare class CommandRegistry {
  add(def: CommandDefinition, opts?: { source?: string; file?: string | null; builtin?: boolean }): Command
  remove(name: string): boolean
  get(nameOrAlias: string): Command | undefined
  list(): Command[]
  byCategory(): Map<string, Command[]>
}

export declare class StateStore {
  constructor(file: string, opts?: { flushDelayMs?: number; logger?: Logger })
  load(): Promise<this>
  get<T = unknown>(chatId: string, key: string, fallback?: T): T
  set(chatId: string, key: string, value: unknown): void
  delete(chatId: string, key: string): void
  all(chatId: string): Record<string, unknown>
  clear(chatId: string): void
  forChat(chatId: string): ChatState
  flush(): Promise<void>
}

export declare class RateLimiter {
  constructor(opts: { max: number; windowMs: number })
  check(userId: string): { ok: true } | { ok: false; retryAfterMs: number }
}
export declare class AntiSpam {
  constructor(opts: { maxMessages: number; windowMs: number; muteMs: number })
  check(userId: string): 'ok' | 'muted' | 'just-muted'
}
export declare class Cooldowns {
  take(userId: string, command: string, seconds: number): number
}
export declare function compose<C>(middleware: Array<(ctx: C, next: () => Promise<void>) => unknown>): (ctx: C, last?: () => unknown) => Promise<void>

export declare function createNewsletterHelpers(getSock: () => WASocket | null): NewsletterHelpers
export declare function parseChannelInvite(inviteOrLink: string): string
export declare function isNewsletterJid(jid: unknown): jid is string
export declare function extractText(message: unknown): string
export declare function parseCommand(text: string, prefixes: string | string[]): { prefix: string; command: string; args: string[]; rest: string } | null
export declare function buildMediaContent(source: MediaSource, options?: MediaOptions): AnyMessageContent
export declare function renderButtonsText(o: { text?: string; title?: string; footer?: string; buttons: Array<{ id: string; text: string }> }): string
export declare function detectMediaKind(source: MediaSource): MediaType
export declare function createLogger(level?: LogLevel, name?: string): Logger
