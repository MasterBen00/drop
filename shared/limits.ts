/** Limits, options and API shapes shared by the browser app and the Worker. */

export const MAX_FILE_BYTES = 5 * 1024 * 1024 // 5 MiB attachment
export const MAX_TEXT_CHARS = 100_000
/** Ciphertext upper bound: file + text + header + GCM overhead, with headroom. */
export const MAX_CIPHERTEXT_BYTES = MAX_FILE_BYTES + 512 * 1024

export const EXPIRY_OPTIONS = [
  { seconds: 60 * 60, label: '1 hour' },
  { seconds: 60 * 60 * 24, label: '1 day' },
  { seconds: 60 * 60 * 24 * 7, label: '7 days' },
] as const
export const DEFAULT_EXPIRY = 60 * 60 * 24
export const ALLOWED_EXPIRIES: readonly number[] = EXPIRY_OPTIONS.map((o) => o.seconds)

/** Wrong-key attempts before the secret burns itself. */
export const MAX_ATTEMPTS = 5

/** PBKDF2-SHA256 iterations for passphrase-protected secrets (OWASP guidance). */
export const PBKDF2_ITERATIONS = 600_000

export type SecretState = 'pending' | 'retrieved' | 'expired' | 'deleted' | 'burned'

export interface KdfParams {
  /** base64url salt */
  salt: string
  iter: number
}

export interface PeekResponse {
  status: 'available'
  expiresAt: number
  /** Present when a passphrase is required. */
  kdf: KdfParams | null
}

export interface StatusResponse {
  state: SecretState
  createdAt: number
  expiresAt: number
  retrievedAt: number | null
  /** Legacy timestamp alias. */
  viewedAt: number | null
  acknowledgementRequested: boolean
  acknowledgedAt: number | null
  size: number
  passphrase: boolean
}

export interface CreateResponse {
  id: string
  manageToken: string
  expiresAt: number
}
