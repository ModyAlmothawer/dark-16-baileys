import { mkdir, readFile, rename, writeFile, copyFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/**
 * Per-chat key/value state persisted to one JSON file.
 * Writes are debounced and atomic (temp file + rename). A corrupt file is
 * moved aside to `<file>.corrupt` and the store starts empty instead of crashing.
 */
export class StateStore {
  constructor(file, { flushDelayMs = 500, logger } = {}) {
    this.file = file
    this.flushDelayMs = flushDelayMs
    this.logger = logger
    this.data = {}
    this.timer = null
    this.writing = Promise.resolve()
    this.dirty = false
  }

  async load() {
    try {
      const raw = await readFile(this.file, 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
      this.data = parsed
    } catch (err) {
      if (err.code === 'ENOENT') return this
      this.logger?.warn?.(`state file unreadable (${err.message}); moved to ${this.file}.corrupt and starting empty`)
      try { await copyFile(this.file, `${this.file}.corrupt`) } catch { /* ignore */ }
      this.data = {}
    }
    return this
  }

  get(chatId, key, fallback) {
    const v = this.data[chatId]?.[key]
    return v === undefined ? fallback : v
  }

  set(chatId, key, value) {
    if (value === undefined) return this.delete(chatId, key)
    ;(this.data[chatId] ??= {})[key] = value
    this._schedule()
  }

  delete(chatId, key) {
    if (!this.data[chatId]) return
    delete this.data[chatId][key]
    if (!Object.keys(this.data[chatId]).length) delete this.data[chatId]
    this._schedule()
  }

  all(chatId) { return { ...(this.data[chatId] ?? {}) } }
  clear(chatId) { delete this.data[chatId]; this._schedule() }

  /** Small handle bound to one chat. */
  forChat(chatId) {
    return {
      get: (key, fallback) => this.get(chatId, key, fallback),
      set: (key, value) => this.set(chatId, key, value),
      delete: (key) => this.delete(chatId, key),
      all: () => this.all(chatId),
      clear: () => this.clear(chatId)
    }
  }

  _schedule() {
    this.dirty = true
    if (this.timer) return
    this.timer = setTimeout(() => { this.timer = null; this.flush().catch(() => {}) }, this.flushDelayMs)
    this.timer.unref?.()
  }

  /** Write now. Safe to call often; writes are serialised. */
  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    this.writing = this.writing.then(async () => {
      if (!this.dirty) return
      this.dirty = false
      const tmp = `${this.file}.tmp`
      try {
        await mkdir(dirname(this.file), { recursive: true })
        await writeFile(tmp, JSON.stringify(this.data))
        await rename(tmp, this.file)
      } catch (err) {
        this.dirty = true
        this.logger?.error?.(`could not save state: ${err.message}`)
      }
    })
    return this.writing
  }
}
