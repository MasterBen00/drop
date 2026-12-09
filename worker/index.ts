import { Hono } from 'hono'
import {
  ALLOWED_EXPIRIES,
  DEFAULT_EXPIRY,
  MAX_CIPHERTEXT_BYTES,
  PBKDF2_ITERATIONS,
  type CreateResponse,
  type KdfParams,
  type PeekResponse,
} from '../shared/limits'

import type { SecretBox } from './secret-box'
export { SecretBox } from './secret-box'

type AppEnv = { Bindings: Env }

const ID_RE = /^[A-Za-z0-9_-]{22}$/ // 128-bit random, base64url
const HASH_RE = /^[0-9a-f]{64}$/ // SHA-256 hex
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/ // 256-bit random, base64url
const SALT_RE = /^[A-Za-z0-9_-]{22}$/ // 128-bit salt, base64url

function b64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function stub(env: Env, id: string) {
  const ns = env.SECRETS as DurableObjectNamespace<SecretBox>
  return ns.get(ns.idFromName(id))
}

/**
 * Reads a request body, giving up once it exceeds `max` bytes. Content-Length alone
 * can't be trusted: a chunked upload has none, and arrayBuffer() would buffer all of it.
 */
async function readCapped(body: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array | null> {
  if (!body) return new Uint8Array(0)
  const reader = body.getReader()
  const parts: Uint8Array[] = []
  let total = 0
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    total += r.value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => {})
      return null
    }
    parts.push(r.value)
  }
  const out = new Uint8Array(total)
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.byteLength
  }
  return out
}

function bearer(header: string | undefined): string | null {
  const m = header?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)
  return m ? m[1] : null
}

const app = new Hono<AppEnv>().basePath('/api')

app.use('*', async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('X-Robots-Tag', 'noindex, nofollow')
})

/** Create a secret. Body is raw ciphertext; options travel in headers. */
app.post('/secrets', async (c) => {
  const ip = c.req.header('cf-connecting-ip') ?? 'local'
  const { success } = await c.env.CREATE_LIMITER.limit({ key: ip })
  if (!success) return c.json({ error: 'rate_limited' }, 429)

  const declared = Number(c.req.header('content-length') ?? '0')
  if (declared > MAX_CIPHERTEXT_BYTES) {
    // Drain (and discard) the upload so proxies don't see a half-read request.
    const reader = c.req.raw.body?.getReader()
    if (reader) for (let r = await reader.read(); !r.done; r = await reader.read());
    return c.json({ error: 'too_large' }, 413)
  }

  const ttl = Number(c.req.header('x-drop-expires') ?? DEFAULT_EXPIRY)
  if (!ALLOWED_EXPIRIES.includes(ttl)) return c.json({ error: 'bad_expiry' }, 400)

  const authHash = c.req.header('x-drop-auth') ?? ''
  if (!HASH_RE.test(authHash)) return c.json({ error: 'bad_auth' }, 400)

  const ackHash = c.req.header('x-drop-ack')
  if (ackHash !== undefined && (!HASH_RE.test(ackHash) || ackHash === authHash)) return c.json({ error: 'bad_ack' }, 400)

  let kdf: KdfParams | null = null
  const kdfHeader = c.req.header('x-drop-kdf')
  if (kdfHeader) {
    const [salt, iterStr] = kdfHeader.split('.')
    const iter = Number(iterStr)
    if (!SALT_RE.test(salt ?? '') || iter !== PBKDF2_ITERATIONS) {
      return c.json({ error: 'bad_kdf' }, 400)
    }
    kdf = { salt, iter }
  }

  const bytes = await readCapped(c.req.raw.body, MAX_CIPHERTEXT_BYTES)
  if (!bytes) return c.json({ error: 'too_large' }, 413)
  // 12-byte IV + 16-byte GCM tag at minimum.
  if (bytes.byteLength < 29) return c.json({ error: 'bad_size' }, 400)
  const ciphertext = bytes.buffer as ArrayBuffer

  const id = b64url(crypto.getRandomValues(new Uint8Array(16)))
  const manageToken = b64url(crypto.getRandomValues(new Uint8Array(32)))
  const manageHash = await sha256Hex(manageToken)

  const res = await stub(c.env, id).create({ ciphertext, ttlSeconds: ttl, authHash, manageHash, kdf, ackHash })
  if (!res.ok) return c.json({ error: 'conflict' }, 409)

  const body: CreateResponse = { id, manageToken, expiresAt: res.expiresAt }
  return c.json(body, 201)
})

/** Is the secret still available? Never consumes it. */
app.get('/secrets/:id', async (c) => {
  const id = c.req.param('id')
  if (!ID_RE.test(id)) return c.json({ status: 'gone' }, 404)
  const info = await stub(c.env, id).peek()
  if (!info) return c.json({ status: 'gone' }, 404)
  const body: PeekResponse = { status: 'available', ...info }
  return c.json(body)
})

/** Consume the secret: returns the ciphertext once, then it is gone. */
app.post('/secrets/:id/open', async (c) => {
  const id = c.req.param('id')
  if (!ID_RE.test(id)) return c.json({ error: 'gone' }, 410)
  const payload = await c.req.json<{ auth?: unknown }>().catch(() => ({ auth: undefined }))
  const auth = typeof payload.auth === 'string' && TOKEN_RE.test(payload.auth) ? payload.auth : null
  if (!auth) return c.json({ error: 'bad_request' }, 400)

  const result = await stub(c.env, id).open(await sha256Hex(auth))
  if (result.ok) {
    return c.body(result.ciphertext, 200, { 'Content-Type': 'application/octet-stream' })
  }
  if (result.reason === 'bad_key') {
    return c.json({ error: 'bad_key', attemptsLeft: result.attemptsLeft }, 403)
  }
  // 'burned' only on the wrong attempt that destroyed it, so the opener knows why.
  return c.json({ error: result.reason }, 410)
})

/** The receipt credential is carried inside the authenticated ciphertext. */
app.post('/secrets/:id/acknowledge', async (c) => {
  const id = c.req.param('id')
  const body = await c.req.json<{ token?: unknown }>().catch(() => null)
  if (!ID_RE.test(id) || typeof body?.token !== 'string' || !TOKEN_RE.test(body.token)) {
    return c.json({ error: 'not_found' }, 404)
  }
  if (!await stub(c.env, id).acknowledge(await sha256Hex(body.token))) {
    return c.json({ error: 'not_found' }, 404)
  }
  return c.json({ ok: true })
})

/** Creator-only status, authorized by the manage token (sent as a bearer token). */
app.get('/secrets/:id/status', async (c) => {
  const id = c.req.param('id')
  const token = bearer(c.req.header('authorization'))
  if (!ID_RE.test(id) || !token) return c.json({ error: 'not_found' }, 404)
  const status = await stub(c.env, id).status(await sha256Hex(token))
  if (!status) return c.json({ error: 'not_found' }, 404)
  return c.json(status)
})

/** Creator-only early delete. */
app.delete('/secrets/:id', async (c) => {
  const id = c.req.param('id')
  const token = bearer(c.req.header('authorization'))
  if (!ID_RE.test(id) || !token) return c.json({ error: 'not_found' }, 404)
  const ok = await stub(c.env, id).remove(await sha256Hex(token))
  if (!ok) return c.json({ error: 'not_found' }, 404)
  return c.json({ ok: true })
})

app.notFound((c) => c.json({ error: 'not_found' }, 404))
app.onError((err, c) => {
  console.error(err)
  return c.json({ error: 'internal' }, 500)
})

export default app satisfies ExportedHandler<Env>
