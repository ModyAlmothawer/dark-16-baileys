export default {
  name: 'channel',
  category: 'tools',
  description: 'Info about a WhatsApp channel from its link',
  usage: 'channel https://whatsapp.com/channel/<code>',
  cooldown: 10,
  async handler(ctx) {
    if (!ctx.args[0]) return ctx.reply(`Usage: ${ctx.prefix}channel <link or invite code>`)
    const meta = await ctx.newsletter.metadata(ctx.args[0])
    if (!meta) return ctx.reply('Channel not found.')
    await ctx.reply(`*${meta.name ?? 'Channel'}*\nJID: ${meta.id}\nSubscribers: ${meta.subscribers ?? 'n/a'}`)
  }
}
