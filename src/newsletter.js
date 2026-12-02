const INVITE_RE = /^(?:https?:\/\/)?(?:www\.)?(?:whatsapp\.com\/channel\/)?([A-Za-z0-9_-]{10,})\/?(?:\?.*)?$/

/** True for channel JIDs like 120363...@newsletter. */
export const isNewsletterJid = (jid) => typeof jid === 'string' && jid.endsWith('@newsletter')

/**
 * Extract the invite code from a channel link or return the code itself.
 * 'https://whatsapp.com/channel/0029VaXXXXXXXX' -> '0029VaXXXXXXXX'
 */
export function parseChannelInvite(input) {
  if (typeof input !== 'string' || !input.trim()) throw new TypeError('channel invite must be a non-empty string')
  const m = input.trim().match(INVITE_RE)
  if (!m) throw new TypeError(`not a valid channel invite code or link: ${input}`)
  return m[1]
}

/**
 * Channel (newsletter) helpers. `getSock` is called lazily so they keep working
 * after a reconnect replaces the socket.
 * @param {() => any} getSock
 */
export function createNewsletterHelpers(getSock) {
  const sock = () => {
    const s = getSock()
    if (!s) throw new Error('bot is not connected yet')
    return s
  }
  const needJid = (jid) => {
    if (!isNewsletterJid(jid)) throw new TypeError(`expected a channel JID ending with @newsletter, got: ${jid}`)
    return jid
  }
  return {
    isNewsletterJid,
    parseChannelInvite,

    /** Metadata from an invite code or channel link. Returns null when not found. */
    metadata: (inviteOrLink) => sock().newsletterMetadata('invite', parseChannelInvite(inviteOrLink)),

    /** Metadata from a channel JID. */
    metadataByJid: (jid) => sock().newsletterMetadata('jid', needJid(jid)),

    /** Follow by JID, invite code or link. Returns the channel JID. */
    async follow(target) {
      const jid = isNewsletterJid(target) ? target : (await sock().newsletterMetadata('invite', parseChannelInvite(target)))?.id
      if (!jid) throw new Error('channel not found')
      await sock().newsletterFollow(jid)
      return jid
    },

    unfollow: async (jid) => { await sock().newsletterUnfollow(needJid(jid)); return jid },

    /**
     * Fetch recent messages of a channel.
     * @param {string} jid
     * @param {{count?: number, since?: number, after?: number}} [opts]
     */
    fetchMessages(jid, { count = 20, since, after } = {}) {
      if (!Number.isInteger(count) || count < 1 || count > 100) throw new RangeError('count must be an integer between 1 and 100')
      return sock().newsletterFetchMessages(needJid(jid), count, since, after)
    },

    /** Send to a channel you own or administer. Same content shapes as sock.sendMessage. */
    send: (jid, content, options) => sock().sendMessage(needJid(jid), content, options),

    /** React to a channel message by its server id. */
    react: (jid, serverId, emoji) => sock().newsletterReactMessage(needJid(jid), String(serverId), emoji)
  }
}

/** Per-chat state key used by channelInvite so a chat is invited only once. */
export const CHANNEL_INVITE_KEY = 'channelInviteSent'

/**
 * Middleware: send the channel invite link once to each private chat that messages the bot.
 * `link` is a channel link or the bare invite code. `text` is the message body; `{link}` in it
 * is replaced with the invite link, and the link is added on its own line when it is missing.
 * Failures are logged at warn and never stop the message pipeline.
 * @param {{link: string, text?: string}} options
 */
export function channelInvite({ link, text } = {}) {
  const url = `https://whatsapp.com/channel/${parseChannelInvite(link)}`
  const body = (typeof text === 'string' && text.trim() ? text : 'Join our channel: {link}').replaceAll('{link}', url)
  return async function channelInviteMiddleware(ctx, next) {
    const jid = ctx?.jid
    const eligible = jid && !ctx.isGroup && jid !== 'status@broadcast' && !isNewsletterJid(jid)
    if (eligible && !ctx.state?.get(CHANNEL_INVITE_KEY)) {
      try {
        await ctx.reply(body.includes(url) ? body : `${body}\n${url}`)
        ctx.state.set(CHANNEL_INVITE_KEY, Date.now())
      } catch (err) {
        ctx.bot?.logger?.warn?.(`channelInvite: could not send to ${jid}: ${err?.message ?? err}`)
      }
    }
    return next()
  }
}
