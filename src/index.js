import { Bot } from './bot.js'

/**
 * Create a WhatsApp bot. Call `await bot.start()` to connect.
 * @param {import('../types/index.js').CreateBotOptions} options
 * @returns {Bot}
 */
export function createBot(options) {
  return new Bot(options)
}

export { Bot, DISCONNECT } from './bot.js'
export { defaultConfig, mergeConfig, loadConfigFile } from './config.js'
export { defineCommand, CommandRegistry } from './registry.js'
export { RateLimiter, AntiSpam, Cooldowns, compose } from './middleware.js'
export { StateStore } from './store.js'
export { createNewsletterHelpers, parseChannelInvite, isNewsletterJid, channelInvite } from './newsletter.js'
export { extractText, parseCommand, buildMediaContent, renderButtonsText, detectMediaKind } from './message.js'
export { createLogger } from './logger.js'
