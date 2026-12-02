import { createBot, defineCommand, type Context } from 'dark-16-baileys'

const bot = createBot({ sessionDir: './s', config: { prefix: '.', rateLimit: { max: 3 }, buttons: { mode: 'auto' } } })
bot.use(async (ctx: Context, next) => { ctx.state.set('seen', true); await next() })
bot.on('ready', (sock) => sock.user)
bot.on('reconnecting', ({ attempt }) => attempt.toFixed())
export default defineCommand({
  name: 'x', permission: 'admin', cooldown: 3,
  handler: async (ctx) => {
    await ctx.reply('hi')
    await ctx.sendButtons({ text: 't', buttons: ['a', { id: '.b', text: 'B' }], onSelect: (b) => b.id })
    await ctx.sendMedia('https://x/a.png', { caption: 'c' })
    const m = await ctx.newsletter.metadata('https://whatsapp.com/channel/abc')
    m?.id
    // @ts-expect-error unknown permission
    bot.command({ name: 'y', permission: 'god', handler() {} })
  }
})
