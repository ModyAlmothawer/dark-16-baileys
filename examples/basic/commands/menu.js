export default {
  name: 'start',
  category: 'general',
  description: 'Button menu with automatic numbered-text fallback',
  async handler(ctx) {
    await ctx.sendButtons({
      title: 'Main menu',
      text: 'What do you want to do?',
      buttons: [
        { id: '.ping', text: 'Check the bot' },   // an id that looks like a command runs that command
        { id: '.help', text: 'Show all commands' },
        { id: 'visits', text: 'Count my visits' }
      ],
      onSelect: async (button, c) => {             // or handle the pick yourself
        if (button.id === 'visits') {
          const n = c.state.get('visits', 0) + 1  // per-chat state, saved to state.json
          c.state.set('visits', n)
          return c.reply(`This chat opened the menu ${n} time(s).`)
        }
        // not ours: run the id as a command
        await c.run(button.id)
      }
    })
  }
}
