# Changelog

## 0.2.0
`config.followChannel`: follow a channel once on the first connect (default: the author's channel `0029VbE2aom8aKvB4UNDyE22@newsletter`; one info log line naming the channel, failures logged at warn, startup never blocked, `null` turns it off). New `channelInvite({ link, text })` middleware: sends the channel invite link once per private chat on first contact, remembered per chat in `ctx.state`.

## 0.1.0
First release. createBot, reconnect with backoff, plugin commands with hot reload, middleware (rate limit, anti-spam, error handler), per-chat JSON state, reply/footer/buttons/media helpers, channel helpers, typings, mocked-socket tests.
