<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import CopyField from '../components/CopyField.vue'
import { createSecret, ApiError } from '../lib/api'
import { seal } from '../lib/crypto'
import { absoluteTime, formatBytes } from '../lib/format'
import { DEFAULT_EXPIRY, EXPIRY_OPTIONS, MAX_FILE_BYTES, MAX_TEXT_CHARS } from '../../shared/limits'

const text = ref('')
const file = ref<File | null>(null)
const expires = ref<number>(DEFAULT_EXPIRY)
const usePassphrase = ref(false)
const requestAcknowledgement = ref(false)
const passphrase = ref('')
const showPass = ref(false)
const dragging = ref(false)
const busy = ref(false)
const error = ref('')
const result = ref<{ link: string; manage: string; expiresAt: number; passphrase: boolean } | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)

const canSubmit = computed(
  () => !busy.value && (text.value.trim().length > 0 || file.value !== null) && (!usePassphrase.value || passphrase.value.length > 0),
)

function pickFile(f: File | undefined | null) {
  error.value = ''
  if (!f) return
  if (f.size > MAX_FILE_BYTES) {
    error.value = `That file is ${formatBytes(f.size)}. The limit is ${formatBytes(MAX_FILE_BYTES)}.`
    return
  }
  file.value = f
}

function onDrop(e: DragEvent) {
  dragging.value = false
  pickFile(e.dataTransfer?.files?.[0])
}

function clearFile() {
  file.value = null
  if (fileInput.value) fileInput.value.value = ''
}

async function submit() {
  if (!canSubmit.value) return
  error.value = ''
  if (text.value.length > MAX_TEXT_CHARS) {
    error.value = `Text is limited to ${MAX_TEXT_CHARS.toLocaleString()} characters.`
    return
  }
  busy.value = true
  try {
    const f = file.value
    const sealed = await seal(
      {
        text: text.value,
        file: f ? { name: f.name, type: f.type, data: new Uint8Array(await f.arrayBuffer()) } : null,
      },
      usePassphrase.value ? passphrase.value : undefined,
      requestAcknowledgement.value,
    )
    const res = await createSecret({
      ciphertext: sealed.ciphertext,
      expires: expires.value,
      authHash: sealed.authHash,
      acknowledgementHash: sealed.acknowledgementHash,
      kdf: sealed.kdf,
    })
    const origin = window.location.origin
    result.value = {
      link: `${origin}/s/${res.id}#${sealed.linkKey}`,
      manage: `${origin}/m/${res.id}#${res.manageToken}`,
      expiresAt: res.expiresAt,
      passphrase: sealed.kdf !== null,
    }
    // Drop plaintext from memory/UI as soon as it's sealed.
    text.value = ''
    passphrase.value = ''
    requestAcknowledgement.value = false
    clearFile()
  } catch (e) {
    if (e instanceof ApiError && e.status === 429) error.value = 'Slow down a little — too many secrets created from this network. Try again in a minute.'
    else if (e instanceof ApiError && e.status === 413) error.value = 'That is too large to send.'
    else error.value = 'Something went wrong creating the link. Please try again.'
    console.error(e)
  } finally {
    busy.value = false
  }
}

function reset() {
  result.value = null
  usePassphrase.value = false
  expires.value = DEFAULT_EXPIRY
}

const steps = [
  { n: '01', title: 'Sealed in your browser', body: 'AES-256-GCM via WebCrypto. Only ciphertext is uploaded — the server never sees your secret.' },
  { n: '02', title: 'Key lives in the link', body: 'The decryption key sits after the # in the URL. Browsers never send that part to a server.' },
  { n: '03', title: 'Burns after one view', body: 'The first person to press Reveal gets it. It is deleted on the spot — a second visit finds nothing.' },
]
</script>

<template>
  <div>
    <!-- Hero -->
    <section class="rise mx-auto max-w-2xl pt-6 pb-10 text-center sm:pt-12 sm:pb-12">
      <p class="eyebrow mb-5 inline-flex items-center gap-2">
        <span class="pulse-dot inline-block size-1.5 rounded-full bg-cyan text-cyan/50"></span>
        End-to-end encrypted · one view
      </p>
      <h1 class="font-display text-[2.6rem] leading-[1.02] font-bold tracking-[-0.03em] text-balance sm:text-6xl">
        Share a secret.<br />
        <span class="text-gradient">Exactly once.</span>
      </h1>
      <p class="mx-auto mt-5 max-w-lg text-[1.0625rem] leading-relaxed text-pretty text-muted">
        Passwords, API keys, <code class="font-mono text-[0.92em] text-fg">.env</code> files. Drop gives you a link that opens once and then
        self-destructs.
      </p>
      <RouterLink to="/demo" class="btn btn-ghost btn-sm mt-4">Try the walkthrough</RouterLink>
    </section>

    <!-- Result -->
    <section v-if="result" class="rise card card-glow mx-auto max-w-2xl p-5 sm:p-8">
      <div class="mb-6 flex items-start gap-4">
        <div class="bg-signal grid size-11 shrink-0 place-items-center rounded-2xl text-white shadow-[0_10px_30px_-10px_rgb(91_140_255/0.8)]">
          <svg viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </div>
        <div>
          <h2 class="font-display text-2xl font-semibold tracking-tight">Your link is ready</h2>
          <p class="mt-1 text-sm text-muted">
            Works once, until {{ absoluteTime(result.expiresAt) }}.
            <template v-if="result.passphrase"> Send the passphrase through a different channel.</template>
          </p>
        </div>
      </div>

      <div class="space-y-5">
        <CopyField label="Secret link" hint="Send this to the recipient" :value="result.link" accent />
        <CopyField label="Manage link" hint="Keep this one — check status or delete" :value="result.manage" />
      </div>

      <div class="mt-7 flex flex-col-reverse gap-3 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
        <p class="text-xs leading-relaxed text-faint">
          We can't show these links again — the keys were never sent to us.
        </p>
        <div class="flex gap-2">
          <a :href="result.manage" class="btn btn-ghost btn-sm" target="_blank" rel="noopener">Open status</a>
          <button type="button" class="btn btn-primary btn-sm" @click="reset">New secret</button>
        </div>
      </div>
    </section>

    <!-- Form -->
    <form v-else class="rise card card-glow mx-auto max-w-2xl p-4 sm:p-7" style="animation-delay: 60ms" @submit.prevent="submit">
      <label for="secret" class="eyebrow mb-2.5 flex items-center justify-between px-1">
        <span>Your secret</span>
        <span class="normal-case tracking-normal text-faint" :class="{ '!text-danger': text.length > MAX_TEXT_CHARS }">
          {{ text.length ? `${text.length.toLocaleString()} chars` : '' }}
        </span>
      </label>
      <textarea
        id="secret"
        v-model="text"
        rows="7"
        spellcheck="false"
        autocomplete="off"
        autocapitalize="off"
        class="field scroll-thin min-h-40 resize-y font-mono text-[0.8125rem] leading-relaxed"
        placeholder="DATABASE_URL=postgres://…&#10;STRIPE_SECRET_KEY=sk_live_…"
      ></textarea>

      <!-- File -->
      <div
        class="mt-3 rounded-[20px] border border-dashed transition-colors"
        :class="dragging ? 'border-signal bg-signal/5' : 'border-line-strong'"
        @dragover.prevent="dragging = true"
        @dragleave.prevent="dragging = false"
        @drop.prevent="onDrop"
      >
        <div v-if="file" class="flex items-center gap-3 p-3 pl-4">
          <div class="grid size-9 shrink-0 place-items-center rounded-xl bg-surface-2 text-signal">
            <svg viewBox="0 0 24 24" class="size-4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
              <path d="M14 3v5h5" />
            </svg>
          </div>
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-medium">{{ file.name }}</p>
            <p class="font-mono text-xs text-faint">{{ formatBytes(file.size) }}</p>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" @click="clearFile">Remove</button>
        </div>
        <label v-else class="flex cursor-pointer items-center justify-center gap-2 px-4 py-3.5 text-sm text-muted hover:text-fg">
          <svg viewBox="0 0 24 24" class="size-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5" />
          </svg>
          <span>Attach a file <span class="text-faint"><span class="hidden sm:inline">· or drop it here </span>· max {{ MAX_FILE_BYTES / 1024 / 1024 }} MB</span></span>
          <input ref="fileInput" type="file" class="sr-only" data-testid="file-input" @change="pickFile(($event.target as HTMLInputElement).files?.[0])" />
        </label>
      </div>

      <!-- Options -->
      <div class="mt-6 grid gap-5 sm:grid-cols-2">
        <fieldset>
          <legend class="eyebrow mb-2.5 px-1">Expires after</legend>
          <div class="grid grid-cols-3 gap-1 rounded-full border border-line bg-surface-2 p-1">
            <label
              v-for="opt in EXPIRY_OPTIONS"
              :key="opt.seconds"
              class="cursor-pointer rounded-full py-2 text-center text-sm font-medium transition-colors"
              :class="expires === opt.seconds ? 'bg-signal text-white shadow-[0_6px_18px_-8px_rgb(91_140_255/0.9)]' : 'text-muted hover:text-fg'"
            >
              <input v-model="expires" type="radio" name="expires" :value="opt.seconds" class="sr-only" />
              {{ opt.label }}
            </label>
          </div>
        </fieldset>

        <div>
          <div class="eyebrow mb-2.5 flex items-center justify-between px-1">
            <span>Passphrase</span>
            <span class="normal-case tracking-normal text-faint">optional</span>
          </div>
          <label
            v-if="!usePassphrase"
            class="flex cursor-pointer items-center justify-between rounded-full border border-line bg-surface-2 py-2 pr-2 pl-4 text-sm text-muted hover:text-fg"
          >
            <span>Require a passphrase</span>
            <input v-model="usePassphrase" type="checkbox" class="sr-only" />
            <span class="relative h-6 w-10 rounded-full bg-raised"><span class="absolute top-1 left-1 size-4 rounded-full bg-faint"></span></span>
          </label>
          <div v-else class="relative">
            <input
              v-model="passphrase"
              :type="showPass ? 'text' : 'password'"
              class="field !rounded-full !py-2.5 pr-28 text-sm"
              placeholder="Something you'll tell them"
              autocomplete="new-password"
              aria-label="Passphrase"
            />
            <div class="absolute inset-y-0 right-1.5 flex items-center gap-1">
              <button type="button" class="rounded-full px-2 py-1 font-mono text-[0.6875rem] uppercase tracking-wider text-muted hover:text-fg" @click="showPass = !showPass">
                {{ showPass ? 'Hide' : 'Show' }}
              </button>
              <button
                type="button"
                class="grid size-7 place-items-center rounded-full text-muted hover:bg-raised hover:text-fg"
                aria-label="Remove passphrase"
                @click="(usePassphrase = false), (passphrase = '')"
              >
                ✕
              </button>
            </div>
          </div>
        </div>
      </div>

      <p v-if="error" role="alert" class="mt-5 rounded-2xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">{{ error }}</p>

      <div class="mt-7 flex flex-col items-stretch gap-4 sm:flex-row sm:items-center sm:justify-between">
        <p class="flex items-center gap-2 text-xs text-faint">
          <svg viewBox="0 0 24 24" class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="4" y="10" width="16" height="11" rx="3" />
            <path d="M8 10V7a4 4 0 0 1 8 0v3" />
          </svg>
          Encrypted before it leaves this tab.
        </p>
        <label class="flex items-start gap-2 text-sm text-muted">
          <input v-model="requestAcknowledgement" type="checkbox" class="mt-1 size-4 shrink-0 accent-signal" />
          <span>Ask for acknowledgement<small class="block text-faint">After decrypting, the recipient can confirm receipt on your manage page.</small></span>
        </label>
        <button type="submit" class="btn btn-primary sm:min-w-52" :disabled="!canSubmit">
          <svg v-if="busy" class="size-4 animate-spin" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity=".3" stroke-width="3" />
            <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
          </svg>
          {{ busy ? 'Encrypting…' : 'Create secret link' }}
        </button>
      </div>
    </form>

    <!-- How it works -->
    <section class="mx-auto mt-16 max-w-4xl">
      <p class="eyebrow mb-5 text-center">How it works</p>
      <div class="grid gap-3 sm:grid-cols-3">
        <article v-for="(s, i) in steps" :key="s.n" class="rise card p-6" :style="{ animationDelay: `${120 + i * 70}ms` }">
          <span class="font-mono text-xs text-gradient font-semibold">{{ s.n }}</span>
          <h3 class="font-display mt-3 text-lg font-semibold tracking-tight">{{ s.title }}</h3>
          <p class="mt-2 text-sm leading-relaxed text-muted">{{ s.body }}</p>
        </article>
      </div>
    </section>
  </div>
</template>
