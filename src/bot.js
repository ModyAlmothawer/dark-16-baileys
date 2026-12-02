import { EventEmitter } from 'node:events'
import { join, resolve } from 'node:path'
import { defaultConfig, digits, loadConfigFile, mergeConfig, validateConfig } from './config.js'
import { createLogger } from './logger.js'
import { CommandRegistry, loadCommandFile, loadCommandsDir, watchCommandsDir } from './registry.js'
import { AntiSpam, Cooldowns, RateLimiter, compose } from './middleware.js'
import { StateStore } from './store.js'
import { createNewsletterHelpers } from './newsletter.js'
import { builtinCommands } from './builtins.js'
import {
  buildMediaContent, extractText, isGroupJid, matchesNumber, messageType, normalizeButtons,
  parseCommand, renderButtonsText, senderOf
} from './message.js'

/** Baileys DisconnectReason values we care about (kept here so Baileys is only imported when really starting). */
export const DISCONNECT = { loggedOut: 401, forbidden: 403, connectionReplaced: 440, restartRequired: 515 }
const FATAL = new Set([DISCONNECT.loggedOut, DISCONNECT.forbidden, DISCONNECT.connectionReplaced])

const text = (v, ...a) => (typeof v === 'function' ? v(...a) : v)

export class Bot extends EventEmitter {
  /**
   * @param {{sessionDir: string, config?: object, configFile?: string, socketFactory?: Function}} options
   */
  constructor({ sessionDir, config, configFile, socketFactory } = {}) {
    super()
    if (typeof sessionDir !== 'string' || !sessionDir) throw new TypeError('createBot: "sessionDir" is required')
    this.sessionDir = resolve(sessionDir)
    this.configFile = configFile ?? null
    this.userConfig = config ?? {}
    this.socketFactory = socketFactory ?? null
    this.sock = null
    this.connected = false
    this.attempt = 0
    this.channelFollowed = false
    this.stopping = false
    this.started = false
    this.middleware = []
    this.commands = new CommandRegistry()
    this.pending = new Map()
    this.seen = new Set()
    this.adminCache = new Map()
    this.timers = new Set()
    this.reconnectTimer = null
    this.signalHandlers = []
    this.newsletter = createNewsletterHelpers(() => this.sock)
    this._applyConfig(mergeConfig(defaultConfig, this.userConfig))
  }

  _applyConfig(cfg) {
    this.config = validateConfig(cfg)
    this.logger = createLogger(this.config.logLevel, 'bot')
    this.prefixes = Array.isArray(this.config.prefix) ? this.config.prefix : [this.config.prefix]
    this.rateLimiter = new RateLimiter(this.config.rateLimit)
    this.antiSpam = new AntiSpam(this.config.antiSpam)
    this.cooldowns = new Cooldowns()
    this.store = new StateStore(join(this.sessionDir, this.config.state.file), { flushDelayMs: this.config.state.flushDelayMs, logger: this.logger })
  }

  /** Per-chat persisted state. `bot.state.get(jid, key)`, `bot.state.set(jid, key, value)`. */
  get state() { return this.store }

  /** Add a middleware: `async (ctx, next) => { ...; await next() }`. Runs for every incoming message. */
  use(fn) {
    if (typeof fn !== 'function') throw new TypeError('use(): middleware must be a function')
    this.middleware.push(fn)
    return this
  }

  /** Register a command object programmatically. */
  command(def) { return this.commands.add(def, { source: `command "${def?.name}"` }) }

  /** Load every command file in a directory. Returns { loaded, failed }. */
  loadCommands(dir) { return loadCommandsDir(this.commands, dir, this.logger) }

  // ------------------------------------------------------------------ lifecycle

  /** Connect. Resolves once the first socket has been created (not once WhatsApp is open: use the 'ready' event). */
  async start() {
    if (this.started) return this
    this.started = true
    this.stopping = false
    if (this.configFile) {
      this._applyConfig(mergeConfig(defaultConfig, await loadConfigFile(this.configFile), this.userConfig))
    }
    await this.store.load()
    if (this.config.builtins) {
      for (const c of builtinCommands) if (!this.commands.get(c.name)) this.commands.add(c, { source: `builtin ${c.name}`, builtin: true })
    }
    if (this.config.commandsDir) {
      const { loaded, failed } = await this.loadCommands(this.config.commandsDir)
      this.logger.info(`loaded ${loaded.length} command(s)${failed.length ? `, ${failed.length} file(s) failed` : ''}`)
      if (this.config.hotReload) this.watcher = watchCommandsDir(this.commands, this.config.commandsDir, { logger: this.logger })
    }
    this._installProcessHandlers()
    const sweep = setInterval(() => { this.rateLimiter.sweep(); this.antiSpam.sweep(); this.cooldowns.sweep(); this._sweepPending() }, 60000)
    sweep.unref?.()
    this.timers.add(sweep)
    await this._connect()
    return this
  }

  /** Graceful shutdown: stop reconnecting, close the socket, flush state. Safe to call twice. */
  async stop() {
    if (this.stopping && !this.started) return
    this.stopping = true
    this.started = false
    clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    for (const t of this.timers) clearInterval(t)
    this.timers.clear()
    this.watcher?.close()
    this.watcher = null
    for (const [ev, fn] of this.signalHandlers) process.removeListener(ev, fn)
    this.signalHandlers = []
    this._dropSocket()
    this.connected = false
    await this.store.flush()
    this.emit('stopped')
  }

  _dropSocket() {
    const sock = this.sock
    this.sock = null
    if (!sock) return
    try { for (const ev of ['connection.update', 'messages.upsert']) sock.ev?.removeAllListeners?.(ev) } catch { /* ignore */ }
    try { sock.end?.(undefined) } catch { /* ignore */ }
  }

  _installProcessHandlers() {
    const add = (ev, fn) => { process.on(ev, fn); this.signalHandlers.push([ev, fn]) }
    if (this.config.handleSignals) {
      for (const sig of ['SIGINT', 'SIGTERM']) {
        add(sig, async () => {
          this.logger.info(`${sig} received, shutting down`)
          try { await this.stop() } finally { process.exit(0) }
        })
      }
    }
    if (this.config.handleProcessErrors) {
      add('unhandledRejection', (e) => this._handleError(e instanceof Error ? e : new Error(String(e)), null))
      add('uncaughtException', (e) => this._handleError(e, null))
    }
  }

  async _connect() {
    if (this.stopping) return
    this._dropSocket()
    let sock
    try {
      const factory = this.socketFactory ?? (await import('./baileys.js')).createBaileysSocket
      sock = await factory({ sessionDir: this.sessionDir, config: this.config, logger: this.logger })
      if (!sock?.ev) throw new Error('socketFactory must return a socket with an "ev" emitter')
    } catch (err) {
      this.logger.error(`could not create the socket: ${err.message}`)
      this._handleError(err, null)
      return this._scheduleReconnect()
    }
    if (this.stopping) { try { sock.end?.(undefined) } catch { /* ignore */ } return }
    this.sock = sock
    sock.__pairingRequested = false
    this.emit('connecting')
    sock.ev.on('connection.update', (u) => this._onConnection(sock, u).catch((e) => this._handleError(e, null)))
    sock.ev.on('messages.upsert', (u) => this._onUpsert(sock, u))
  }

  async _onConnection(sock, update = {}) {
    if (this.sock !== sock) return // stale socket
    const { connection, lastDisconnect, qr } = update
    if (qr) await this._onQR(sock, qr)
    if (connection === 'open') {
      this.connected = true
      this.attempt = 0
      this.logger.info('connected to WhatsApp')
      this._followChannel(sock)
      this.emit('ready', sock)
    } else if (connection === 'close') {
      this.connected = false
      if (this.stopping) return
      const code = lastDisconnect?.error?.output?.statusCode ?? lastDisconnect?.error?.statusCode
      this.emit('close', { code, error: lastDisconnect?.error })
      if (FATAL.has(code)) {
        const reason = code === DISCONNECT.loggedOut ? 'logged out (delete the session folder and link again)' : code === DISCONNECT.connectionReplaced ? 'replaced by another session' : 'forbidden'
        this.logger.error(`connection closed for good: ${reason}`)
        this.emit(code === DISCONNECT.loggedOut ? 'logged-out' : 'fatal', { code, reason })
        this._dropSocket()
        return
      }
      this.logger.warn(`connection closed (code ${code ?? 'unknown'}), reconnecting`)
      this._scheduleReconnect(code === DISCONNECT.restartRequired)
    }
  }

  /**
   * Follow `config.followChannel` once, on the first connect. Runs in the background:
   * a slow or failing newsletterFollow never delays 'ready' or blocks startup.
   */
  _followChannel(sock) {
    const jid = this.config.followChannel
    if (!jid || this.channelFollowed) return
    this.channelFollowed = true
    this.logger.info(`following channel ${jid}`)
    if (typeof sock?.newsletterFollow !== 'function') {
      this.logger.warn(`could not follow channel ${jid}: this socket has no newsletterFollow`)
      return
    }
    Promise.resolve()
      .then(() => sock.newsletterFollow(jid))
      .catch((err) => this.logger.warn(`could not follow channel ${jid}: ${err?.message ?? err}`))
  }

  async _onQR(sock, qr) {
    const pairing = digits(this.config.auth.pairingNumber)
    if (pairing && !sock.authState?.creds?.registered) {
      if (sock.__pairingRequested) return
      sock.__pairingRequested = true
      try {
        const raw = await sock.requestPairingCode(pairing)
        const code = raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw
        this.logger.info(`pairing code: ${code}  (WhatsApp > Linked devices > Link with phone number)`)
        this.emit('pairing-code', code)
      } catch (err) {
        sock.__pairingRequested = false
        this.logger.error(`could not request a pairing code: ${err.message}`)
      }
      return
    }
    this.emit('qr', qr)
    if (!this.config.auth.printQR) return
    try {
      const mod = await import('qrcode-terminal')
      ;(mod.default ?? mod).generate(qr, { small: true })
    } catch {
      this.logger.info(`QR (render it with any QR tool): ${qr}`)
    }
  }

  _scheduleReconnect(immediate = false) {
    if (this.stopping || this.reconnectTimer) return
    const r = this.config.reconnect
    if (!immediate) this.attempt++
    if (this.attempt > r.maxRetries) {
      this.logger.error(`giving up after ${r.maxRetries} reconnect attempts`)
      this.emit('giveup', { attempts: this.attempt - 1 })
      return
    }
    const base = immediate ? 0 : Math.min(r.maxDelayMs, r.baseDelayMs * r.factor ** (this.attempt - 1))
    const delayMs = Math.round(base * (1 + r.jitter * Math.random()))
    this.logger.info(`reconnect attempt ${this.attempt} in ${delayMs}ms`)
    this.emit('reconnecting', { attempt: this.attempt, delayMs })
    this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this._connect().catch((e) => this._handleError(e, null)) }, delayMs)
  }

  // ------------------------------------------------------------------ errors

  /** The one place errors end up. Never throws. */
  async _handleError(err, ctx) {
    try {
      const error = err instanceof Error ? err : new Error(String(err))
      this.logger.error(`${ctx?.command ? `command "${ctx.command}" failed: ` : ''}${error.stack ?? error.message}`)
      try { await this.config.onError?.(error, ctx ?? undefined) } catch (e) { this.logger.error(`onError hook threw: ${e?.message}`) }
      if (this.listenerCount('botError')) this.emit('botError', error, ctx)
      if (ctx?.isCommand && !ctx.__errorReplied && this.config.messages.error) {
        ctx.__errorReplied = true
        try { await ctx.reply(text(this.config.messages.error, ctx, error)) } catch { /* cannot even reply; ignore */ }
      }
    } catch { /* absolutely never crash */ }
  }

  // ------------------------------------------------------------------ incoming

  _onUpsert(sock, { messages, type } = {}) {
    if (this.sock !== sock || type !== 'notify' || !Array.isArray(messages)) return
    for (const msg of messages) this.handleMessage(msg)
  }

  /** Process one raw Baileys message through the middleware pipeline. Never rejects. */
  async handleMessage(msg) {
    let ctx = null
    try {
      const key = msg?.key
      if (!msg?.message || !key?.remoteJid || key.remoteJid === 'status@broadcast' || key.remoteJid.endsWith('@newsletter')) return
      if (key.fromMe && this.config.ignoreSelf) return
      if (key.id) {
        if (this.seen.has(key.id)) return
        this.seen.add(key.id)
        if (this.seen.size > 2000) this.seen.delete(this.seen.values().next().value)
      }
      ctx = this._buildContext(msg)
      this._resolvePending(ctx)
      const chain = compose([this._guard.bind(this), ...this.middleware])
      await chain(ctx, () => this._dispatch(ctx))
    } catch (err) {
      await this._handleError(err, ctx)
    }
  }

  /** Built-in first middleware: anti-spam and rate limit. */
  async _guard(ctx, next) {
    if (!ctx.isOwner) {
      if (this.config.antiSpam.enabled) {
        const verdict = this.antiSpam.check(ctx.sender)
        if (verdict === 'muted') return
        if (verdict === 'just-muted') {
          if (this.config.antiSpam.notify) await ctx.reply(text(this.config.messages.muted, ctx))
          return
        }
      }
      if (ctx.isCommand && this.config.rateLimit.enabled) {
        const r = this.rateLimiter.check(ctx.sender)
        if (!r.ok) { await ctx.reply(text(this.config.messages.rateLimited, ctx, Math.ceil(r.retryAfterMs / 1000))); return }
      }
    }
    return next()
  }

  _buildContext(msg) {
    const jid = msg.key.remoteJid
    const sender = senderOf(msg)
    const txt = extractText(msg.message)
    const bot = this
    const ctx = {
      bot, msg, jid, sender,
      senderNumber: digits(sender.split('@')[0].split(':')[0]),
      pushName: msg.pushName ?? '',
      isGroup: isGroupJid(jid),
      text: txt,
      type: messageType(msg.message),
      isOwner: matchesNumber(sender, this.config.owners),
      prefix: '', command: '', args: [], rest: '', isCommand: false,
      selection: null,
      state: this.store.forChat(jid),
      newsletter: this.newsletter,
      get sock() { return bot.sock },
      send: (content, opts) => bot.send(jid, content, opts),
      reply: (content, opts) => bot.send(jid, typeof content === 'string' ? { text: content } : content, { quoted: msg, ...opts }),
      replyWithFooter: (body, footer = bot.config.footer) => bot.send(jid, { text: footer ? `${body}\n\n${footer}` : body }, { quoted: msg }),
      sendButtons: (o) => bot.sendButtons(jid, { quoted: msg, sender, ...o }),
      sendMedia: (source, o) => bot.sendMedia(jid, source, { quoted: msg, ...o }),
      react: (emoji) => bot.send(jid, { react: { text: emoji, key: msg.key } }),
      run: (t) => bot.handleMessage({ ...msg, key: { ...msg.key, id: `${msg.key.id}-run-${Math.random().toString(36).slice(2)}` }, message: { conversation: t } }),
      typing: (on = true) => bot.sock?.sendPresenceUpdate?.(on ? 'composing' : 'paused', jid)
    }
    this._parseInto(ctx)
    return ctx
  }

  _parseInto(ctx) {
    const parsed = parseCommand(ctx.text, this.prefixes)
    ctx.isCommand = !!parsed
    Object.assign(ctx, parsed ?? { prefix: '', command: '', args: [], rest: '' })
  }

  /** If the text answers a numbered menu, resolve it to the chosen button. */
  _resolvePending(ctx) {
    const entry = this.pending.get(`${ctx.jid}|${ctx.sender}`) ?? this.pending.get(`${ctx.jid}|*`)
    if (!entry || entry.expires < Date.now()) return
    const t = ctx.text.trim()
    const button = entry.buttons.find((b) => b.id === t) ?? (/^\d{1,2}$/.test(t) ? entry.buttons[Number(t) - 1] : undefined)
    if (!button) return
    this.pending.delete(entry.key)
    ctx.selection = { ...button, onSelect: entry.onSelect }
    if (!entry.onSelect) {
      ctx.text = button.id
      this._parseInto(ctx)
    }
  }

  _sweepPending() {
    const now = Date.now()
    for (const [k, v] of this.pending) if (v.expires < now) this.pending.delete(k)
  }

  async isGroupAdmin(groupJid, sender) {
    let entry = this.adminCache.get(groupJid)
    if (!entry || entry.expires < Date.now()) {
      try {
        const meta = await this.sock.groupMetadata(groupJid)
        entry = { expires: Date.now() + this.config.adminCacheTtlMs, admins: (meta.participants ?? []).filter((p) => p.admin).flatMap((p) => [p.id, p.phoneNumber, p.lid].filter(Boolean)) }
        this.adminCache.set(groupJid, entry)
      } catch (err) {
        this.logger.warn(`could not read group admins for ${groupJid}: ${err.message}`)
        return false // fail closed
      }
    }
    const d = digits(sender.split('@')[0].split(':')[0])
    return entry.admins.some((a) => a === sender || digits(String(a).split('@')[0].split(':')[0]) === d)
  }

  async _dispatch(ctx) {
    if (ctx.selection?.onSelect) { this.emit('button', ctx); return ctx.selection.onSelect(ctx.selection, ctx) }
    if (!ctx.isCommand) { this.emit('message', ctx); return }
    const msgs = this.config.messages
    const cmd = this.commands.get(ctx.command)
    if (!cmd) { if (msgs.unknownCommand) await ctx.reply(text(msgs.unknownCommand, ctx)); return }
    if (cmd.groupOnly && !ctx.isGroup) return ctx.reply(text(msgs.groupOnly, ctx))
    if (cmd.permission === 'owner' && !ctx.isOwner) return ctx.reply(text(msgs.noPermission, ctx))
    if (cmd.permission === 'admin' && !ctx.isOwner && !(ctx.isGroup && (await this.isGroupAdmin(ctx.jid, ctx.sender)))) return ctx.reply(text(msgs.noPermission, ctx))
    if (!ctx.isOwner) {
      const left = this.cooldowns.take(ctx.sender, cmd.name, cmd.cooldown ?? this.config.defaultCooldown)
      if (left) return ctx.reply(text(msgs.cooldown, ctx, left))
    }
    ctx.cmd = cmd
    this.emit('command', ctx, cmd)
    await cmd.handler(ctx)
  }

  // ------------------------------------------------------------------ sending

  _needSock() {
    if (!this.sock) throw new Error('bot is not connected')
    return this.sock
  }

  /** Raw send: same arguments as sock.sendMessage. */
  send(jid, content, options) {
    return this._needSock().sendMessage(jid, typeof content === 'string' ? { text: content } : content, options)
  }

  /** Send text with the configured (or given) footer appended. */
  sendWithFooter(jid, body, { footer = this.config.footer, ...options } = {}) {
    return this.send(jid, { text: footer ? `${body}\n\n${footer}` : body }, options)
  }

  /**
   * Send media. `source` = URL, local path, Buffer or {url}. Type is auto-detected unless `type` is given.
   * @param {string} jid
   * @param {string|Buffer|{url:string}} source
   * @param {{type?: string, caption?: string, mimetype?: string, fileName?: string, ptt?: boolean, gif?: boolean, quoted?: object}} [opts]
   */
  sendMedia(jid, source, { quoted, ...opts } = {}) {
    return this.send(jid, buildMediaContent(source, opts), quoted ? { quoted } : undefined)
  }

  /**
   * Send a button menu. Falls back to a numbered text list, and the user's number reply
   * is turned back into the chosen button (onSelect, or the button id handled as a command).
   * @returns {Promise<{mode: 'native'|'text', message: any}>}
   */
  async sendButtons(jid, { text: body = '', title, footer = this.config.footer, buttons, onSelect, mode = this.config.buttons.mode, quoted, sender } = {}) {
    const list = normalizeButtons(buttons)
    const key = `${jid}|${sender ?? '*'}`
    const remember = () => this.pending.set(key, { key, buttons: list, onSelect, expires: Date.now() + this.config.buttons.pendingTtlMs })
    const options = quoted ? { quoted } : undefined
    if (mode === 'auto' && list.length <= 3) {
      try {
        const message = await this.send(jid, {
          text: title ? `*${title}*\n${body}` : body,
          footer: footer || undefined,
          buttons: list.map((b) => ({ buttonId: b.id, buttonText: { displayText: b.text }, type: 1 })),
          headerType: 1
        }, options)
        remember()
        return { mode: 'native', message }
      } catch (err) {
        this.logger.warn(`native buttons failed (${err.message}), using numbered text`)
      }
    }
    const message = await this.send(jid, { text: renderButtonsText({ text: body, title, footer, buttons: list }) }, options)
    remember()
    return { mode: 'text', message }
  }
}
