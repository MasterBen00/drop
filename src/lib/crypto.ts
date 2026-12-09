/**
 * End-to-end encryption for Drop. Everything here runs in the browser; the server
 * only ever receives ciphertext plus a hash of a key-derived auth token.
 *
 *   linkKey   = 32 random bytes, placed in the URL fragment (never sent to the server)
 *   ikm       = linkKey                                  (no passphrase)
 *             = linkKey XOR PBKDF2-SHA256(pass, salt)    (with passphrase)
 *   encKey    = HKDF-SHA256(ikm, info="drop/v1/enc")  -> AES-256-GCM
 *   authToken = HKDF-SHA256(ikm, info="drop/v1/auth") -> 32 bytes, proves key knowledge
 *   authHash  = SHA-256(base64url(authToken))          -> stored on the server
 *
 * The server can check that an opener holds the right key (so a wrong passphrase
 * doesn't burn the secret) without ever learning the key itself.
 */
import { PBKDF2_ITERATIONS, type KdfParams } from '../../shared/limits'

const te = new TextEncoder()
const td = new TextDecoder()

export function toB64url(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n))

async function sha256Hex(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(text)))
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function pbkdf2(passphrase: string, salt: Uint8Array<ArrayBuffer>, iter: number) {
  const base = await crypto.subtle.importKey('raw', te.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, 256))
}

interface DerivedKeys {
  encKey: CryptoKey
  authToken: string
}

async function deriveKeys(linkKey: Uint8Array<ArrayBuffer>, passphrase?: string, kdf?: KdfParams | null): Promise<DerivedKeys> {
  let ikm = linkKey
  if (passphrase && kdf) {
    const pw = await pbkdf2(passphrase, fromB64url(kdf.salt), kdf.iter)
    ikm = new Uint8Array(32)
    for (let i = 0; i < 32; i++) ikm[i] = linkKey[i] ^ pw[i]
  }
  const base = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveKey', 'deriveBits'])
  const salt = new Uint8Array(0)
  const encKey = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('drop/v1/enc') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
  const auth = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('drop/v1/auth') }, base, 256),
  )
  return { encKey, authToken: toB64url(auth) }
}

export interface SecretPayload {
  text: string
  acknowledgementToken?: string
  file: { name: string; type: string; data: Uint8Array<ArrayBuffer> } | null
}

/** Plaintext layout: u32 header length (BE) | header JSON | raw file bytes. */
function pack(p: SecretPayload): Uint8Array<ArrayBuffer> {
  const header = te.encode(
    JSON.stringify({ v: 1, text: p.text, acknowledgementToken: p.acknowledgementToken, file: p.file ? { name: p.file.name, type: p.file.type, size: p.file.data.byteLength } : null }),
  )
  const fileLen = p.file?.data.byteLength ?? 0
  const out = new Uint8Array(4 + header.byteLength + fileLen)
  new DataView(out.buffer).setUint32(0, header.byteLength)
  out.set(header, 4)
  if (p.file) out.set(p.file.data, 4 + header.byteLength)
  return out
}

function unpack(buf: Uint8Array<ArrayBuffer>): SecretPayload {
  const len = new DataView(buf.buffer, buf.byteOffset).getUint32(0)
  const header = JSON.parse(td.decode(buf.subarray(4, 4 + len))) as {
    text: string
    acknowledgementToken?: string
    file: { name: string; type: string; size: number } | null
  }
  const data = buf.slice(4 + len)
  return {
    text: header.text ?? '',
    acknowledgementToken: header.acknowledgementToken,
    file: header.file ? { name: header.file.name, type: header.file.type || 'application/octet-stream', data } : null,
  }
}

export interface Sealed {
  ciphertext: Uint8Array<ArrayBuffer>
  authHash: string
  acknowledgementHash?: string
  kdf: KdfParams | null
  /** base64url link key for the URL fragment */
  linkKey: string
}

export async function seal(payload: SecretPayload, passphrase?: string, requestAcknowledgement = false): Promise<Sealed> {
  const receipt = requestAcknowledgement ? toB64url(random(32)) : undefined
  const linkKey = random(32)
  const kdf = passphrase ? { salt: toB64url(random(16)), iter: PBKDF2_ITERATIONS } : null
  const { encKey, authToken } = await deriveKeys(linkKey, passphrase, kdf)
  const iv = random(12)
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, encKey, pack({ ...payload, acknowledgementToken: receipt })))
  const ciphertext = new Uint8Array(12 + ct.byteLength)
  ciphertext.set(iv)
  ciphertext.set(ct, 12)
  return {
    ciphertext,
    authHash: await sha256Hex(authToken),
    acknowledgementHash: receipt ? await sha256Hex(receipt) : undefined,
    kdf,
    linkKey: toB64url(linkKey),
  }
}

/** Derives the opener's keys; the auth token goes to the server, the key stays here. */
export async function prepareOpen(linkKeyB64: string, passphrase: string | undefined, kdf: KdfParams | null) {
  const linkKey = fromB64url(linkKeyB64)
  if (linkKey.byteLength !== 32) throw new Error('This link is incomplete — the key after # is missing or damaged.')
  return deriveKeys(linkKey, passphrase, kdf)
}

export async function unseal(ciphertext: Uint8Array<ArrayBuffer>, encKey: CryptoKey): Promise<SecretPayload> {
  const iv = ciphertext.subarray(0, 12)
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, encKey, ciphertext.subarray(12))
  return unpack(new Uint8Array(pt))
}
