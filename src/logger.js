const LEVELS = { silent: 0, error: 1, warn: 2, info: 3, debug: 4, trace: 5 }

/**
 * Tiny pino-compatible logger (Baileys calls child/trace/debug/info/warn/error).
 * @param {string} level
 * @param {string} [name]
 */
export function createLogger(level = 'info', name = 'bot', sink = console) {
  const threshold = LEVELS[level] ?? LEVELS.info
  const out = (lvl, args) => {
    if (LEVELS[lvl] > threshold) return
    let [a, b] = args
    // pino style: (obj, msg) or (msg)
    const msg = typeof a === 'string' ? a : b
    const extra = typeof a === 'object' && a !== null ? (a.err?.message ?? a.message ?? '') : ''
    const line = `[${new Date().toISOString()}] ${lvl.toUpperCase()} ${name}: ${msg ?? extra}${msg && extra ? ` (${extra})` : ''}`
    ;(lvl === 'error' ? sink.error : lvl === 'warn' ? sink.warn : sink.log).call(sink, line)
  }
  const logger = {
    level,
    child: (bindings = {}) => createLogger(level, bindings.class ?? bindings.name ?? name, sink)
  }
  for (const l of ['error', 'warn', 'info', 'debug', 'trace']) logger[l] = (...args) => out(l, args)
  return logger
}
