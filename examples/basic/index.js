// Runnable example. From the repo root:  node examples/basic/index.js
// In your own project, import from the package instead:
//   import { createBot } from 'dark-16-baileys'
import { fileURLToPath } from 'node:url'
import { createBot } from '../../src/index.js'

const bot = createBot({
  sessionDir: './session', // login + state.json live here. Never commit it.
  config: {
    owners: (process.env.OWNER_NUMBER ?? '').split(',').filter(Boolean), // e.g. OWNER_NUMBER=201001234567
    commandsDir: fileURLToPath(new URL('./commands', import.meta.url)),
    hotReload: true,
    footer: 'Powered by dark-16-baileys',
    // Link with a pairing code instead of a QR: auth: { pairingNumber: '201001234567' }
  }
})

bot.on('ready', () => console.log('Bot is online'))
bot.on('logged-out', () => console.log('Logged out. Delete ./session and start again.'))

await bot.start()
// Ctrl+C shuts down cleanly (state is flushed, socket closed).
