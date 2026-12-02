export default [
  {
    name: 'announce',
    category: 'admin',
    description: 'Group admins: mention everyone with a message',
    permission: 'admin',
    groupOnly: true,
    async handler(ctx) {
      const meta = await ctx.sock.groupMetadata(ctx.jid)
      await ctx.send({ text: ctx.rest || 'Attention!', mentions: meta.participants.map((p) => p.id) })
    }
  },
  {
    name: 'shutdown',
    category: 'owner',
    description: 'Owner only: stop the bot',
    permission: 'owner',
    hidden: true,
    async handler(ctx) {
      await ctx.reply('Bye')
      await ctx.bot.stop()
      process.exit(0)
    }
  }
]
