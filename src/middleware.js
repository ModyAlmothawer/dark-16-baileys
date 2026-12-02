/** Sliding-window counter per key. */
class Window {
  constructor() { this.hits = new Map() }
  /** Record a hit and return how many hits are inside the window (including this one). */
  hit(key, windowMs, now) {
    const arr = (this.hits.get(key) ?? []).filter((t) => now - t < windowMs)
    arr.push(now)
    this.hits.set(key, arr)
    return arr.length
  }
  /** ms until the oldest hit leaves the window. */
  retryAfter(key, windowMs, now) {
    const arr = this.hits.get(key)
    return arr?.length ? Math.max(0, windowMs - (now - arr[0])) : 0
  }
  sweep(windowMs, now) {
    for (const [k, arr] of this.hits) if (!arr.length || now - arr[arr.length - 1] >= windowMs) this.hits.delete(k)
  }
}

/** Per-user command rate limit. Owners are exempt. */
export class RateLimiter {
  constructor(opts, clock = Date.now) { this.opts = opts; this.clock = clock; this.w = new Window() }
  /** @returns {{ok: true} | {ok: false, retryAfterMs: number}} */
  check(userId) {
    const now = this.clock()
    const n = this.w.hit(userId, this.opts.windowMs, now)
    if (n > this.opts.max) return { ok: false, retryAfterMs: this.w.retryAfter(userId, this.opts.windowMs, now) }
    return { ok: true }
  }
  sweep() { this.w.sweep(this.opts.windowMs, this.clock()) }
}

/** Flood guard. Too many messages in a short time mutes the user for a while. */
export class AntiSpam {
  constructor(opts, clock = Date.now) { this.opts = opts; this.clock = clock; this.w = new Window(); this.muted = new Map() }
  /** @returns {'ok' | 'muted' | 'just-muted'} */
  check(userId) {
    const now = this.clock()
    const until = this.muted.get(userId)
    if (until && until > now) return 'muted'
    if (until) this.muted.delete(userId)
    const n = this.w.hit(userId, this.opts.windowMs, now)
    if (n > this.opts.maxMessages) {
      this.muted.set(userId, now + this.opts.muteMs)
      return 'just-muted'
    }
    return 'ok'
  }
  sweep() {
    const now = this.clock()
    for (const [k, t] of this.muted) if (t <= now) this.muted.delete(k)
    this.w.sweep(this.opts.windowMs, now)
  }
}

/** Per user + command cooldowns, in seconds. */
export class Cooldowns {
  constructor(clock = Date.now) { this.clock = clock; this.until = new Map() }
  /** @returns {number} seconds left (0 = free). Starts the cooldown when free. */
  take(userId, command, seconds) {
    if (!seconds) return 0
    const key = `${userId}|${command}`
    const now = this.clock()
    const t = this.until.get(key) ?? 0
    if (t > now) return Math.ceil((t - now) / 1000)
    this.until.set(key, now + seconds * 1000)
    return 0
  }
  sweep() { const now = this.clock(); for (const [k, t] of this.until) if (t <= now) this.until.delete(k) }
}

/**
 * Koa-style middleware composer.
 * Each middleware is (ctx, next) => Promise. Calling next() twice throws.
 */
export function compose(middleware) {
  return function run(ctx, last) {
    let index = -1
    const dispatch = (i) => {
      if (i <= index) return Promise.reject(new Error('next() called multiple times'))
      index = i
      const fn = i === middleware.length ? last : middleware[i]
      if (!fn) return Promise.resolve()
      try { return Promise.resolve(fn(ctx, () => dispatch(i + 1))) } catch (e) { return Promise.reject(e) }
    }
    return dispatch(0)
  }
}
