# Drop

**One-time, end-to-end encrypted secret sharing.** Paste a password, API key or `.env` file (optionally attach a file up to 5 MB), get a link. The link can be opened **once**: the secret is decrypted in the recipient's browser and deleted from the server. A second visit shows *"Already retrieved or expired"*.

- Expiry: 1 hour, 1 day (default) or 7 days
- Optional passphrase (combined with the link key, not a replacement for it)
- Link-preview safe: opening the page does nothing until someone clicks **Reveal secret**
- Copy to clipboard, download for attachments
- A private **manage link** shows the status (pending, retrieved, expired, or deleted) and lets the creator delete early or request acknowledgement

Everything (Vue SPA and JSON API) ships as **one Cloudflare Worker**.

| Layer    | Tech |
| -------- | ---- |
| Frontend | Vue 3, Vite, TypeScript, Tailwind CSS v4, self-hosted fonts (Fontsource) |
| API      | Hono on Cloudflare Workers (`worker/`) |
| Storage  | One Durable Object (SQLite-backed) per secret |
| Abuse    | Workers Rate Limiting binding: 10 creates/minute per IP |
| Tooling  | `@cloudflare/vite-plugin`: `npm run dev` runs the SPA and the Worker together in `workerd` |

## Security model

### What happens

1. The browser generates a random 256-bit **link key**.
2. If a passphrase is set, it is stretched with **PBKDF2-SHA256 (600,000 iterations, random 128-bit salt)** and XOR-ed with the link key. Both are needed to decrypt.
3. From that key material, **HKDF-SHA256** derives two independent values:
   - an **AES-256-GCM** encryption key, which encrypts the text, the file name/type and the file bytes as one blob;
   - an **auth token**. The server stores only `SHA-256(auth token)`.
4. The browser uploads the ciphertext, the auth hash and (if used) the PBKDF2 salt. The server returns a random 128-bit **id** and a random 256-bit **manage token**, and stores only the token's hash.
5. The share link is `https://drop.example/s/<id>#<link key>`. The manage link is `https://drop.example/m/<id>#<manage token>`. Everything after `#` is a URL **fragment**. Browsers never send it to the server, so it never shows up in request logs.
6. To open, the recipient's browser re-derives the keys and sends the **auth token**. The Durable Object compares its hash to the stored one in constant time. On a match it returns the ciphertext and deletes it in the same single-threaded step. On a mismatch (e.g. wrong passphrase) nothing is consumed. After **5** wrong attempts the secret destroys itself.
7. After a successful reveal the page strips the key from the address bar and history.

### What the server can see

- The ciphertext (random-looking bytes) and its **size**
- Creation time, expiry, and when encrypted bytes were retrieved or the recipient confirmed receipt
- Whether a passphrase was used (the PBKDF2 salt is stored)
- The opener's auth token at reveal time. That token comes out of a one-way KDF and is useless for decryption.
- Normal request metadata (IP addresses and user agents reach Cloudflare, as with any website)

### What the server cannot see

- The secret text, file contents, **file name or type**
- The link key or the passphrase
- Anything that would let it decrypt, even with full database access. Without the URL fragment the ciphertext is just AES-256-GCM output.

### Limits of this model (be honest with users)

- Whoever has the **full link** (and passphrase, if set) can read the secret once. Send the passphrase through a different channel.
- You trust the JavaScript the server delivers. A malicious or compromised deployment could ship code that leaks keys. This is true of every web-based E2E tool. The CSP in `public/_headers` blocks third-party scripts, inline scripts and outbound connections to other origins.
- "Burn after reading" protects against later access, not against a recipient who copies the secret.
- Tombstones (state + timestamps, no secret material) are kept for 7 days after expiry so the manage page can report what happened. After that the Durable Object deletes all of its storage.

## Why Durable Objects (and no KV or R2)

The hard requirement is **atomic consume-on-read**: two people (or a person and a bot) opening the link at the same moment must not both get the secret.

- **Workers KV** is eventually consistent. Two edge locations can both read the value before either delete propagates, so KV *cannot* guarantee one view. It would also need a separate lock.
- A **Durable Object** per secret is single-threaded with strongly consistent storage. `open()` runs inside `blockConcurrencyWhile`: verify → read → delete happens as one unit, and every other request waits and then sees nothing. Tested locally: 10 simultaneous opens → exactly one `200`, nine `410`.
- **No R2 needed.** SQLite-backed Durable Objects store values up to 2 MB. The ciphertext is split into 1 MiB chunks in the same object, so a 5 MB file fits, and one `deleteAll` (or chunk delete) removes everything atomically. One storage system, nothing extra to provision.
- **Expiry** uses a Durable Object **alarm** at `expiresAt` (plus a lazy check on every request in case the alarm is late), and a second alarm purges the tombstone 7 days later.
- **Rate limiting** uses the Workers [Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/). It also works in local dev and needs no setup.

Net result: the Worker has **two bindings, both declared in `wrangler.jsonc`, and neither needs creating by hand**. No KV namespace or R2 bucket to set up.

## API

All under `/api`, all `Cache-Control: no-store`.

| Method & path | Auth | Purpose |
| --- | --- | --- |
| `POST /secrets` | – | Body: raw ciphertext. Headers: `X-Drop-Expires` (3600 / 86400 / 604800), `X-Drop-Auth` (SHA-256 hex), optional `X-Drop-Kdf` (`<salt>.<iterations>`). → `201 {id, manageToken, expiresAt}` |
| `GET /secrets/:id` | – | Non-consuming availability check → `{status, expiresAt, kdf}` or `404` |
| `POST /secrets/:id/open` | `{auth}` body | Returns ciphertext once (`200`), then `410`. Wrong key → `403 {attemptsLeft}` |
| `GET /secrets/:id/status` | `Bearer <manage token>` | Includes `state`, `retrievedAt`, `acknowledgementRequested`, and `acknowledgedAt`. The legacy `viewedAt` field mirrors `retrievedAt`. |
| `POST /secrets/:id/acknowledge` | Token inside the encrypted payload | Confirm receipt after retrieval |
| `DELETE /secrets/:id` | `Bearer <manage token>` | Delete before retrieval |

## Local development

Requirements: Node 20+ and npm.

```powershell
npm install
npm run dev
```

Open http://localhost:5173. The Vite dev server runs the Vue app with HMR, and the Worker plus Durable Object run in the real `workerd` runtime. Local DO data lives in `.wrangler/state` (git-ignored).

Other scripts:

| Script | What it does |
| --- | --- |
| `npm run typecheck` | `vue-tsc -b` over the app, the Worker and the Vite config |
| `npm run build` | typecheck + production build into `dist/` |
| `npm run preview` | build, then serve the production build locally on workerd |
| `npm run deploy` | build + `wrangler deploy` |
| `npm run cf-typegen` | regenerate `worker-configuration.d.ts` after changing `wrangler.jsonc` |

> npm 11 may ask you to approve install scripts. `esbuild` and `workerd` are already approved in `package.json` (`allowScripts`).

## Deploy to Cloudflare

Uses the free Workers plan (SQLite-backed Durable Objects and the Rate Limiting binding are both available on it).

1. **Log in** (opens a browser):

   ```powershell
   npx wrangler login
   ```

2. **(Optional) choose a rate-limit namespace id.** `ratelimits[0].namespace_id` in `wrangler.jsonc` (`"4201"`) only needs to be a number that's unique within your account. Change it if another Worker already uses 4201.

3. **No storage to create.** The Durable Object class is created by the `migrations` entry on first deploy. (If you ever want KV/R2 for something else, it's `npx wrangler kv namespace create <NAME>` / `npx wrangler r2 bucket create <name>`, but Drop doesn't need either.)

4. **Deploy:**

   ```powershell
   npm run deploy
   ```

   You'll get a `https://drop.<your-subdomain>.workers.dev` URL. Try a full create → reveal round trip there.

5. **Custom domain (`drop.baniamin.com`).** The `baniamin.com` zone must be on the same Cloudflare account. Either:
   - uncomment the `routes` block at the bottom of `wrangler.jsonc`:

     ```jsonc
     "routes": [{ "pattern": "drop.baniamin.com", "custom_domain": true }]
     ```

     then run `npm run deploy` again (Wrangler creates the DNS record and certificate), **or**
   - in the dashboard: *Workers & Pages → drop → Settings → Domains & Routes → Add → Custom domain → `drop.baniamin.com`*.

6. **Logs:** `npx wrangler tail`, or *Workers → drop → Logs* (observability is enabled in `wrangler.jsonc`). The API never logs request bodies, and the keys never reach the server anyway.

## Project layout

```
index.html              SPA shell (no inline scripts: CSP-friendly)
public/                 favicon.svg, theme-init.js, _headers (CSP and security headers)
shared/limits.ts        limits, expiry options, API types shared by app and Worker
src/
  lib/crypto.ts         WebCrypto: key generation, PBKDF2, HKDF, AES-GCM, packing
  lib/api.ts            fetch wrappers
  pages/                CreatePage, RevealPage, ManagePage, NotFoundPage
  components/           LogoMark, ThemeToggle, CopyField
  style.css             Tailwind v4 + Midnight Signal tokens (dark and light)
worker/
  index.ts              Hono API, rate limit, input validation
  secret-box.ts         SecretBox Durable Object (atomic consume, alarms, tombstones)
wrangler.jsonc          Worker, assets, Durable Object and rate-limit bindings
```

---

Made by [Baniamin Shams](https://baniamin.com).

## Licence

The code is open source under the [MIT licence](LICENSE).
