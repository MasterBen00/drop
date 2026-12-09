import { DurableObject } from 'cloudflare:workers'
import { MAX_ATTEMPTS, type KdfParams, type SecretState, type StatusResponse } from '../shared/limits'

/** How long a tombstone (retrieved / expired / deleted) is kept so the manage page can report it. */
const TOMBSTONE_MS = 7 * 24 * 60 * 60 * 1000
/** SQLite-backed DO storage allows values up to 2 MB; stay well under it. */
const CHUNK_BYTES = 1024 * 1024

interface Meta {
  state: SecretState | 'viewed'
  createdAt: number
  expiresAt: number
  purgeAt: number
  viewedAt: number | null
  ackHash?: string
  acknowledgedAt?: number
  size: number
  chunks: number
  attempts: number
  /** SHA-256 (hex) of the auth token derived from the decryption key. Never the key itself. */
  authHash: string
  /** SHA-256 (hex) of the manage token. */
  manageHash: string
  kdf: KdfParams | null
}

export interface CreateInput {
  ciphertext: ArrayBuffer
  ttlSeconds: number
  authHash: string
  manageHash: string
  kdf: KdfParams | null
  ackHash?: string
}

export type OpenResult =
  | { ok: true; ciphertext: ArrayBuffer }
  | { ok: false; reason: 'gone' | 'burned' }
  | { ok: false; reason: 'bad_key'; attemptsLeft: number }

const enc = new TextEncoder()
function safeEqual(a: string, b: string): boolean {
  const ab = enc.encode(a)
  const bb = enc.encode(b)
  if (ab.byteLength === 0 || ab.byteLength !== bb.byteLength) return false
  return crypto.subtle.timingSafeEqual(ab, bb)
}

const chunkKeys = (n: number) => Array.from({ length: n }, (_, i) => `chunk:${i}`)

/**
 * One instance per secret. A Durable Object is single-threaded and its storage is
 * strongly consistent, so "verify, read, then delete" is atomic: of two simultaneous
 * opens, exactly one receives the ciphertext.
 */
export class SecretBox extends DurableObject<Env> {
  async create(input: CreateInput): Promise<{ ok: boolean; expiresAt: number }> {
    const storage = this.ctx.storage
    if (await storage.get<Meta>('meta')) return { ok: false, expiresAt: 0 }

    const bytes = new Uint8Array(input.ciphertext)
    const entries: Record<string, unknown> = {}
    let n = 0
    for (let off = 0; off < bytes.byteLength; off += CHUNK_BYTES, n++) {
      entries[`chunk:${n}`] = bytes.slice(off, off + CHUNK_BYTES)
    }

    const now = Date.now()
    const expiresAt = now + input.ttlSeconds * 1000
    const meta: Meta = {
      state: 'pending',
      createdAt: now,
      expiresAt,
      purgeAt: expiresAt + TOMBSTONE_MS,
      viewedAt: null,
      ackHash: input.ackHash,
      size: bytes.byteLength,
      chunks: n,
      attempts: 0,
      authHash: input.authHash,
      manageHash: input.manageHash,
      kdf: input.kdf,
    }
    entries.meta = meta
    await storage.put(entries)
    await storage.setAlarm(expiresAt)
    return { ok: true, expiresAt }
  }

  /** Non-consuming check used by the reveal page (safe for link-preview bots). */
  async peek(): Promise<{ expiresAt: number; kdf: KdfParams | null } | null> {
    const meta = await this.current()
    if (!meta || meta.state !== 'pending') return null
    return { expiresAt: meta.expiresAt, kdf: meta.kdf }
  }

  /** Verify the key-derived auth token, hand over the ciphertext once, and destroy it. */
  async open(authHash: string): Promise<OpenResult> {
    return this.ctx.blockConcurrencyWhile(async (): Promise<OpenResult> => {
      const meta = await this.current()
      if (!meta || meta.state !== 'pending') return { ok: false, reason: 'gone' }

      if (!safeEqual(authHash, meta.authHash)) {
        meta.attempts++
        if (meta.attempts >= MAX_ATTEMPTS) {
          await this.destroyPayload(meta, 'burned')
          return { ok: false, reason: 'burned' }
        }
        await this.ctx.storage.put('meta', meta)
        return { ok: false, reason: 'bad_key', attemptsLeft: MAX_ATTEMPTS - meta.attempts }
      }

      const keys = chunkKeys(meta.chunks)
      const parts = await this.ctx.storage.get<Uint8Array>(keys)
      const out = new Uint8Array(meta.size)
      let off = 0
      for (const k of keys) {
        const part = parts.get(k)
        if (!part) return { ok: false, reason: 'gone' }
        out.set(part, off)
        off += part.byteLength
      }
      meta.viewedAt = Date.now()
      await this.destroyPayload(meta, 'retrieved')
      return { ok: true, ciphertext: out.buffer }
    })
  }

  async status(manageHash: string): Promise<StatusResponse | null> {
    const meta = await this.current()
    if (!meta || !safeEqual(manageHash, meta.manageHash)) return null
    return {
      state: meta.state === 'viewed' ? 'retrieved' : meta.state,
      createdAt: meta.createdAt,
      expiresAt: meta.expiresAt,
      retrievedAt: meta.viewedAt,
      viewedAt: meta.viewedAt,
      acknowledgementRequested: Boolean(meta.ackHash),
      acknowledgedAt: meta.acknowledgedAt ?? null,
      size: meta.size,
      passphrase: meta.kdf !== null,
    }
  }

  async acknowledge(ackHash: string): Promise<boolean> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const meta = await this.current()
      if (meta?.state !== 'retrieved' || !meta.ackHash || !safeEqual(ackHash, meta.ackHash)) return false
      if (meta.acknowledgedAt == null) {
        meta.acknowledgedAt = Date.now()
        await this.ctx.storage.put('meta', meta)
      }
      return true
    })
  }

  async remove(manageHash: string): Promise<boolean> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const meta = await this.current()
      if (!meta || !safeEqual(manageHash, meta.manageHash)) return false
      if (meta.state === 'pending') await this.destroyPayload(meta, 'deleted')
      return true
    })
  }

  async alarm(): Promise<void> {
    const meta = await this.ctx.storage.get<Meta>('meta')
    if (!meta || Date.now() >= meta.purgeAt) {
      await this.ctx.storage.deleteAlarm()
      await this.ctx.storage.deleteAll()
      return
    }
    if (meta.state === 'pending' && Date.now() >= meta.expiresAt) {
      await this.destroyPayload(meta, 'expired')
    } else {
      await this.ctx.storage.setAlarm(meta.state === 'pending' ? meta.expiresAt : meta.purgeAt)
    }
  }

  /** Loads metadata, applying expiry lazily in case the alarm hasn't fired yet. */
  private async current(): Promise<Meta | null> {
    const meta = await this.ctx.storage.get<Meta>('meta')
    if (!meta) return null
    if (meta.state === 'pending' && Date.now() >= meta.expiresAt) {
      await this.destroyPayload(meta, 'expired')
    }
    return meta
  }

  /** Deletes the ciphertext and keeps a tiny tombstone (no secret material) until purgeAt. */
  private async destroyPayload(meta: Meta, state: SecretState): Promise<void> {
    const keys = chunkKeys(meta.chunks)
    meta.state = state
    meta.chunks = 0
    meta.authHash = ''
    if (state !== 'retrieved') delete meta.ackHash
    if (keys.length) await this.ctx.storage.delete(keys)
    await this.ctx.storage.put('meta', meta)
    await this.ctx.storage.setAlarm(meta.purgeAt)
  }
}
