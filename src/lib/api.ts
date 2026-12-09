import type { CreateResponse, KdfParams, PeekResponse, StatusResponse } from '../../shared/limits'

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public data: Record<string, unknown> = {},
  ) {
    super(code)
  }
}

async function fail(res: Response): Promise<never> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  throw new ApiError(res.status, String(data.error ?? data.status ?? 'error'), data)
}

export async function createSecret(opts: {
  ciphertext: Uint8Array<ArrayBuffer>
  expires: number
  authHash: string
  acknowledgementHash?: string
  kdf: KdfParams | null
}): Promise<CreateResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/octet-stream',
    'X-Drop-Expires': String(opts.expires),
    'X-Drop-Auth': opts.authHash,
  }
  if (opts.acknowledgementHash) headers['X-Drop-Ack'] = opts.acknowledgementHash
  if (opts.kdf) headers['X-Drop-Kdf'] = `${opts.kdf.salt}.${opts.kdf.iter}`
  const res = await fetch('/api/secrets', { method: 'POST', headers, body: opts.ciphertext })
  if (!res.ok) await fail(res)
  return res.json()
}

/** Returns null when the secret is gone (retrieved, expired, deleted, or never existed). */
export async function peekSecret(id: string): Promise<PeekResponse | null> {
  const res = await fetch(`/api/secrets/${encodeURIComponent(id)}`)
  if (res.status === 404) return null
  if (!res.ok) await fail(res)
  return res.json()
}

export async function openSecret(id: string, auth: string): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(`/api/secrets/${encodeURIComponent(id)}/open`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ auth }),
  })
  if (!res.ok) await fail(res)
  return new Uint8Array(await res.arrayBuffer())
}

export async function acknowledgeSecret(id: string, token: string): Promise<void> {
  const res = await fetch(`/api/secrets/${encodeURIComponent(id)}/acknowledge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  })
  if (!res.ok) await fail(res)
}

export async function getStatus(id: string, token: string): Promise<StatusResponse | null> {
  const res = await fetch(`/api/secrets/${encodeURIComponent(id)}/status`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (res.status === 404) return null
  if (!res.ok) await fail(res)
  return res.json()
}

export async function deleteSecret(id: string, token: string): Promise<boolean> {
  const res = await fetch(`/api/secrets/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  })
  if (res.status === 404) return false
  if (!res.ok) await fail(res)
  return true
}
