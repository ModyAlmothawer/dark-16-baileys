import { readdir, stat } from 'node:fs/promises'
import { watch } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const PERMISSIONS = ['user', 'admin', 'owner']
const NAME_RE = /^[\p{L}\p{N}_-]+$/u

/** Identity helper so editors autocomplete command definitions. */
export const defineCommand = (cmd) => cmd

/**
 * Validate and normalise a command definition. Throws a readable Error.
 * @returns {object} normalised command
 */
export function normalizeCommand(raw, source = 'command') {
  if (!raw || typeof raw !== 'object') throw new TypeError(`${source}: must export an object`)
  const { name, handler } = raw
  if (typeof name !== 'string' || !NAME_RE.test(name)) throw new TypeError(`${source}: "name" must be a non-empty string (letters, digits, _ or -)`)
  if (typeof handler !== 'function') throw new TypeError(`${source}: "handler" must be a function`)
  const aliases = raw.aliases ?? []
  if (!Array.isArray(aliases) || aliases.some((a) => typeof a !== 'string' || !NAME_RE.test(a))) {
    throw new TypeError(`${source}: "aliases" must be an array of valid names`)
  }
  const permission = raw.permission ?? 'user'
  if (!PERMISSIONS.includes(permission)) throw new TypeError(`${source}: "permission" must be one of ${PERMISSIONS.join('/')}`)
  const cooldown = raw.cooldown
  if (cooldown !== undefined && (typeof cooldown !== 'number' || cooldown < 0)) throw new TypeError(`${source}: "cooldown" must be a number of seconds >= 0`)
  return {
    name: name.toLowerCase(),
    aliases: aliases.map((a) => a.toLowerCase()),
    category: raw.category ?? 'general',
    description: raw.description ?? '',
    usage: raw.usage ?? '',
    permission,
    cooldown,
    groupOnly: Boolean(raw.groupOnly),
    hidden: Boolean(raw.hidden),
    handler
  }
}

/** Holds commands, resolves names/aliases, tracks which file each came from. */
export class CommandRegistry {
  constructor() {
    this.commands = new Map() // name -> cmd
    this.lookup = new Map() // name|alias -> cmd
  }

  /** Add a command. Throws on name/alias collision unless it replaces a builtin. */
  add(raw, { source = 'command', file = null, builtin = false } = {}) {
    const cmd = { ...normalizeCommand(raw, source), file, builtin }
    for (const key of [cmd.name, ...cmd.aliases]) {
      const existing = this.lookup.get(key)
      if (!existing) continue
      if (existing.builtin && !builtin) this.remove(existing.name)
      else throw new Error(`${source}: "${key}" is already used by command "${existing.name}"`)
    }
    this.commands.set(cmd.name, cmd)
    for (const key of [cmd.name, ...cmd.aliases]) this.lookup.set(key, cmd)
    return cmd
  }

  remove(name) {
    const cmd = this.commands.get(name)
    if (!cmd) return false
    this.commands.delete(name)
    for (const key of [cmd.name, ...cmd.aliases]) if (this.lookup.get(key) === cmd) this.lookup.delete(key)
    return true
  }

  removeByFile(file) {
    const removed = []
    for (const cmd of [...this.commands.values()]) if (cmd.file === file) { this.remove(cmd.name); removed.push(cmd) }
    return removed
  }

  get(nameOrAlias) { return this.lookup.get(String(nameOrAlias).toLowerCase()) }
  list() { return [...this.commands.values()] }

  /** @returns {Map<string, object[]>} category -> commands (visible only) */
  byCategory() {
    const out = new Map()
    for (const c of this.list()) {
      if (c.hidden) continue
      if (!out.has(c.category)) out.set(c.category, [])
      out.get(c.category).push(c)
    }
    return out
  }
}

async function walk(dir) {
  const out = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await walk(p)))
    else if (['.js', '.mjs'].includes(extname(entry.name)) && !entry.name.startsWith('_')) out.push(p)
  }
  return out.sort()
}

/**
 * Import one command file and register what it exports. A file may export
 * one command (default export or named exports) or an array of commands as default.
 * On any error the previously registered commands of that file stay in place.
 */
export async function loadCommandFile(registry, file, { bust = false } = {}) {
  const abs = resolve(file)
  const url = pathToFileURL(abs).href + (bust ? `?v=${Date.now()}-${Math.random().toString(36).slice(2)}` : '')
  const mod = await import(url)
  const exported = mod.default ?? mod
  const list = Array.isArray(exported) ? exported : [exported]
  // Validate everything first so a bad file never leaves a half-loaded state.
  const probe = new CommandRegistry()
  list.forEach((c, i) => probe.add(c, { source: `${abs}${list.length > 1 ? `[${i}]` : ''}`, file: abs }))
  const previous = registry.list().filter((c) => c.file === abs)
  registry.removeByFile(abs)
  try {
    return list.map((c) => registry.add(c, { source: abs, file: abs }))
  } catch (err) {
    registry.removeByFile(abs)
    for (const p of previous) registry.add(p, { source: abs, file: abs })
    throw err
  }
}

/** Load every .js/.mjs file in a directory (recursively). Files starting with "_" are skipped. */
export async function loadCommandsDir(registry, dir, logger) {
  const abs = resolve(dir)
  try { await stat(abs) } catch { throw new Error(`commandsDir not found: ${abs}`) }
  const loaded = []
  const failed = []
  for (const file of await walk(abs)) {
    try { loaded.push(...(await loadCommandFile(registry, file)).map((c) => c.name)) }
    catch (error) { failed.push({ file, error }); logger?.error?.(`failed to load ${file}: ${error.message}`) }
  }
  return { loaded, failed }
}

/** Watch a directory and reload changed files. Returns { close() }. */
export function watchCommandsDir(registry, dir, { logger, onReload } = {}) {
  const abs = resolve(dir)
  const timers = new Map()
  const watcher = watch(abs, { recursive: true }, (_event, filename) => {
    if (!filename || !['.js', '.mjs'].includes(extname(filename))) return
    const file = join(abs, filename)
    clearTimeout(timers.get(file))
    timers.set(file, setTimeout(async () => {
      timers.delete(file)
      try {
        let exists = true
        try { await stat(file) } catch { exists = false }
        if (!exists) { registry.removeByFile(file); logger?.info?.(`command file removed: ${filename}`) }
        else { const cmds = await loadCommandFile(registry, file, { bust: true }); logger?.info?.(`reloaded ${filename}: ${cmds.map((c) => c.name).join(', ')}`) }
        onReload?.(file)
      } catch (err) {
        logger?.error?.(`hot reload failed for ${filename}, keeping the old version: ${err.message}`)
      }
    }, 100))
  })
  watcher.on('error', (e) => logger?.error?.(`watcher error: ${e.message}`))
  return { close() { for (const t of timers.values()) clearTimeout(t); watcher.close() } }
}
