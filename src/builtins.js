/** Built-in commands. A user command with the same name replaces them. */
export const builtinCommands = [
  {
    name: 'ping',
    category: 'general',
    description: 'Check that the bot is alive',
    cooldown: 2,
    async handler(ctx) {
      const t = Date.now()
      await ctx.reply('pong')
      ctx.bot.logger.debug(`ping handled in ${Date.now() - t}ms`)
    }
  },
  {
    name: 'help',
    aliases: ['menu'],
    category: 'general',
    description: 'List commands',
    usage: 'help [command]',
    async handler(ctx) {
      const reg = ctx.bot.commands
      const p = ctx.prefix || ctx.bot.prefixes[0] || ''
      if (ctx.args[0]) {
        const c = reg.get(ctx.args[0])
        if (!c || c.hidden) return ctx.reply(`Unknown command: ${ctx.args[0]}`)
        const lines = [`*${p}${c.name}*`]
        if (c.description) lines.push(c.description)
        if (c.usage) lines.push(`Usage: ${p}${c.usage}`)
        if (c.aliases.length) lines.push(`Aliases: ${c.aliases.join(', ')}`)
        lines.push(`Permission: ${c.permission}`)
        return ctx.reply(lines.join('\n'))
      }
      const out = []
      for (const [cat, cmds] of reg.byCategory()) {
        out.push(`*${cat}*`)
        for (const c of cmds) out.push(`  ${p}${c.name}${c.description ? ` - ${c.description}` : ''}`)
        out.push('')
      }
      return ctx.replyWithFooter(out.join('\n').trim())
    }
  }
]
