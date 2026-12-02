export default {
  name: 'echo',
  aliases: ['say'],
  category: 'fun',
  description: 'Repeat your text',
  usage: 'echo <text>',
  permission: 'user',
  cooldown: 3,
  async handler(ctx) {
    if (!ctx.rest) return ctx.reply(`Usage: ${ctx.prefix}echo <text>`)
    await ctx.reply(ctx.rest)
  }
}
