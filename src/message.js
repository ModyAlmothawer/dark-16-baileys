import { digits } from './config.js'

/** Strip wrappers (ephemeral, view once, edits, captions) to reach the real message content. */
export function unwrapMessage(message) {
  let m = message
  for (let i = 0; i < 6 && m; i++) {
    const inner =
      m.ephemeralMessage?.message ??
      m.viewOnceMessage?.message ??
      m.viewOnceMessageV2?.message ??
      m.viewOnceMessageV2Extension?.message ??
      m.documentWithCaptionMessage?.message ??
      m.editedMessage?.message?.protocolMessage?.editedMessage
    if (!inner) break
    m = inner
  }
  return m ?? null
}

/** Text of a message, including captions and replies to buttons/lists. '' if none. */
export function extractText(message) {
  const m = unwrapMessage(message)
  if (!m) return ''
  if (m.conversation) return m.conversation
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text
  if (m.imageMessage?.caption) return m.imageMessage.caption
  if (m.videoMessage?.caption) return m.videoMessage.caption
  if (m.documentMessage?.caption) return m.documentMessage.caption
  if (m.buttonsResponseMessage?.selectedButtonId) return m.buttonsResponseMessage.selectedButtonId
  if (m.templateButtonReplyMessage?.selectedId) return m.templateButtonReplyMessage.selectedId
  if (m.listResponseMessage?.singleSelectReply?.selectedRowId) return m.listResponseMessage.singleSelectReply.selectedRowId
  const flow = m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson
  if (flow) { try { return JSON.parse(flow).id ?? '' } catch { return '' } }
  return ''
}

/** Message type key, e.g. 'imageMessage'. */
export function messageType(message) {
  const m = unwrapMessage(message)
  return m ? Object.keys(m).find((k) => k !== 'messageContextInfo') ?? null : null
}

export const isGroupJid = (jid) => typeof jid === 'string' && jid.endsWith('@g.us')

/**
 * Who sent it. In groups: the participant. In private chats: the chat itself.
 * Prefers the phone-number form when WhatsApp supplies one next to a LID.
 */
export function senderOf(msg) {
  const k = msg.key ?? {}
  if (isGroupJid(k.remoteJid)) return k.participantPn ?? k.participant ?? ''
  return k.senderPn ?? k.remoteJid ?? ''
}

/**
 * Split text into command + args using the configured prefixes.
 * @returns {{prefix: string, command: string, args: string[], rest: string} | null}
 */
export function parseCommand(text, prefixes) {
  const t = (text ?? '').trim()
  if (!t) return null
  const list = (Array.isArray(prefixes) ? prefixes : [prefixes]).slice().sort((a, b) => b.length - a.length)
  for (const prefix of list) {
    if (!t.startsWith(prefix)) continue
    const body = t.slice(prefix.length).trimStart()
    if (!body) continue
    const [command, ...args] = body.split(/\s+/)
    if (prefix === '' && !command) continue
    return { prefix, command: command.toLowerCase(), args, rest: body.slice(command.length).trim() }
  }
  return null
}

const EXT = {
  image: ['jpg', 'jpeg', 'png', 'gif'],
  video: ['mp4', 'mov', 'mkv', 'webm', '3gp'],
  audio: ['mp3', 'ogg', 'opus', 'm4a', 'aac', 'wav'],
  sticker: ['webp']
}
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm', mp3: 'audio/mpeg', ogg: 'audio/ogg; codecs=opus', opus: 'audio/ogg; codecs=opus', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', pdf: 'application/pdf' }

/** Guess the media kind from a file name/URL or from the first bytes of a Buffer. */
export function detectMediaKind(source) {
  if (Buffer.isBuffer(source)) {
    const b = source
    if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50) return 'image' // PNG
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8) return 'image' // JPEG
    if (b.length >= 3 && b.toString('latin1', 0, 3) === 'GIF') return 'image'
    if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'sticker'
    if (b.length >= 12 && b.toString('latin1', 4, 8) === 'ftyp') return 'video'
    if (b.length >= 4 && (b.toString('latin1', 0, 4) === 'OggS' || b.toString('latin1', 0, 3) === 'ID3')) return 'audio'
    return 'document'
  }
  const name = String(source?.url ?? source ?? '').split(/[?#]/)[0]
  const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : ''
  for (const [kind, exts] of Object.entries(EXT)) if (exts.includes(ext)) return kind
  return 'document'
}

/**
 * Build the Baileys content object for a media send.
 * source: http(s) URL, local path, Buffer or { url }.
 * @returns {object} content for sock.sendMessage
 */
export function buildMediaContent(source, opts = {}) {
  if (source == null || source === '') throw new TypeError('media source is required')
  const kind = opts.type ?? detectMediaKind(source)
  if (!['image', 'video', 'audio', 'sticker', 'document'].includes(kind)) throw new TypeError(`unknown media type: ${kind}`)
  const media = Buffer.isBuffer(source) ? source : typeof source === 'string' ? { url: source } : source
  const ext = Buffer.isBuffer(source) ? '' : String(source.url ?? source).split(/[?#]/)[0].split('.').pop().toLowerCase()
  const content = {}
  if (kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'sticker') content[kind] = media
  else content.document = media
  if (opts.caption && kind !== 'audio' && kind !== 'sticker') content.caption = opts.caption
  const mimetype = opts.mimetype ?? (kind === 'document' ? MIME[ext] ?? 'application/octet-stream' : kind === 'audio' ? (opts.ptt ? 'audio/ogg; codecs=opus' : MIME[ext] ?? 'audio/mpeg') : undefined)
  if (mimetype) content.mimetype = mimetype
  if (kind === 'document') content.fileName = opts.fileName ?? (Buffer.isBuffer(source) ? 'file' : String(source.url ?? source).split(/[?#]/)[0].split('/').pop() || 'file')
  if (kind === 'audio' && opts.ptt) content.ptt = true
  if (kind === 'video' && opts.gif) content.gifPlayback = true
  return content
}

/** Numbered text version of a button menu. */
export function renderButtonsText({ text, footer, buttons, title }) {
  const lines = []
  if (title) lines.push(`*${title}*`)
  if (text) lines.push(text)
  lines.push('')
  buttons.forEach((b, i) => lines.push(`${i + 1}. ${b.text}`))
  lines.push('', '_Reply with the number._')
  if (footer) lines.push('', footer)
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export const normalizeButtons = (buttons) => {
  if (!Array.isArray(buttons) || !buttons.length) throw new TypeError('buttons must be a non-empty array')
  if (buttons.length > 10) throw new RangeError('at most 10 buttons')
  return buttons.map((b, i) => {
    if (typeof b === 'string') return { id: String(i + 1), text: b }
    if (!b || typeof b.text !== 'string' || !b.text) throw new TypeError(`button ${i + 1} needs a "text"`)
    return { id: String(b.id ?? i + 1), text: b.text }
  })
}

/** Is `jid` the same person as an owner number? */
export const matchesNumber = (jid, numbers) => {
  const d = digits(String(jid).split('@')[0].split(':')[0])
  return !!d && numbers.some((n) => digits(n) === d)
}
