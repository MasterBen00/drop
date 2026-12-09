<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, RouterLink } from 'vue-router'
import { acknowledgeSecret, ApiError, openSecret, peekSecret } from '../lib/api'
import { prepareOpen, unseal, type SecretPayload } from '../lib/crypto'
import { useClipboard } from '../lib/clipboard'
import { absoluteTime, formatBytes, relativeTime } from '../lib/format'
import type { PeekResponse } from '../../shared/limits'

type Phase = 'loading' | 'no-key' | 'gone' | 'ready' | 'opening' | 'revealed' | 'error'

const route = useRoute()
const id = String(route.params.id)
// Read the key from the fragment once, then keep it only in memory.
const linkKey = window.location.hash.slice(1)

const phase = ref<Phase>('loading')
const info = ref<PeekResponse | null>(null)
const passphrase = ref('')
const errorMsg = ref('')
const secret = ref<SecretPayload | null>(null)
const fileUrl = ref<string | null>(null)
/** The last wrong attempt destroyed the secret (rather than someone else viewing it). */
const burned = ref(false)
const { copied, copyFailed, copy } = useClipboard()

const needsPassphrase = computed(() => !!info.value?.kdf)

onMounted(async () => {
  if (!linkKey) {
    phase.value = 'no-key'
    return
  }
  try {
    const res = await peekSecret(id)
    if (!res) phase.value = 'gone'
    else {
      info.value = res
      phase.value = 'ready'
    }
  } catch {
    phase.value = 'error'
    errorMsg.value = 'Could not reach Drop. Check your connection and refresh.'
  }
})

const acknowledgement = ref<'ready' | 'sending' | 'sent' | 'failed'>('ready')

async function confirmReceipt() {
  const token = secret.value?.acknowledgementToken
  if (!token || phase.value !== 'revealed' || acknowledgement.value === 'sending' || acknowledgement.value === 'sent') return
  acknowledgement.value = 'sending'
  try {
    await acknowledgeSecret(id, token)
    acknowledgement.value = 'sent'
  } catch {
    acknowledgement.value = 'failed'
  }
}

async function reveal() {
  if (phase.value !== 'ready' || !info.value) return
  if (needsPassphrase.value && !passphrase.value) return
  errorMsg.value = ''
  phase.value = 'opening'
  try {
    const keys = await prepareOpen(linkKey, needsPassphrase.value ? passphrase.value : undefined, info.value.kdf)
    const ciphertext = await openSecret(id, keys.authToken)
    secret.value = await unseal(ciphertext, keys.encKey)
    if (secret.value.file) {
      // Always a download: the sender picks the type, and an HTML/SVG blob opened in a tab
      // would run in this origin.
      fileUrl.value = URL.createObjectURL(new Blob([secret.value.file.data], { type: 'application/octet-stream' }))
    }
    passphrase.value = ''
    // Strip the key from the address bar and history.
    history.replaceState(history.state, '', window.location.pathname)
    phase.value = 'revealed'
  } catch (e) {
    if (e instanceof ApiError && e.code === 'bad_key') {
      const left = Number(e.data.attemptsLeft ?? 0)
      errorMsg.value = needsPassphrase.value
        ? `Wrong passphrase. ${left} ${left === 1 ? 'attempt' : 'attempts'} left before the secret is destroyed.`
        : `This link's key doesn't match. ${left} ${left === 1 ? 'attempt' : 'attempts'} left.`
      phase.value = 'ready'
    } else if (e instanceof ApiError && (e.status === 410 || e.status === 404)) {
      burned.value = e.code === 'burned'
      phase.value = 'gone'
    } else if (e instanceof Error && e.message.includes('incomplete')) {
      phase.value = 'no-key'
    } else {
      console.error(e)
      errorMsg.value = 'The secret could not be decrypted. The link may have been altered.'
      phase.value = 'error'
    }
  }
}

onBeforeUnmount(() => {
  if (fileUrl.value) URL.revokeObjectURL(fileUrl.value)
})
</script>

<template>
  <div class="mx-auto max-w-2xl pt-4 sm:pt-10">
    <!-- Loading -->
    <div v-if="phase === 'loading'" class="card grid place-items-center p-16">
      <svg class="size-6 animate-spin text-signal" viewBox="0 0 24 24" fill="none">
        <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity=".25" stroke-width="3" />
        <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
      </svg>
    </div>

    <!-- Ready to reveal -->
    <section v-else-if="phase === 'ready' || phase === 'opening'" class="rise card card-glow p-6 text-center sm:p-10">
      <div class="bg-signal mx-auto grid size-16 place-items-center rounded-[22px] text-white shadow-[0_18px_40px_-14px_rgb(91_140_255/0.9)]">
        <svg viewBox="0 0 24 24" class="size-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="4" y="10" width="16" height="11" rx="3" />
          <path d="M8 10V7a4 4 0 0 1 8 0v3" />
        </svg>
      </div>
      <p class="eyebrow mt-6">Someone sent you a secret</p>
      <h1 class="font-display mt-2 text-3xl font-bold tracking-tight sm:text-4xl">It can be viewed <span class="text-gradient">once</span>.</h1>
      <p class="mx-auto mt-3 max-w-md text-sm leading-relaxed text-muted">
        Revealing it deletes it from the server. Have somewhere ready to paste it.
        <span v-if="info" class="block pt-1 text-faint">Expires {{ relativeTime(info.expiresAt) }}.</span>
      </p>

      <form class="mx-auto mt-8 max-w-sm space-y-3" @submit.prevent="reveal">
        <input
          v-if="needsPassphrase"
          v-model="passphrase"
          type="password"
          class="field !rounded-full text-center"
          placeholder="Enter the passphrase"
          aria-label="Passphrase"
          autocomplete="off"
          autofocus
        />
        <button type="submit" class="btn btn-primary w-full" :disabled="phase === 'opening' || (needsPassphrase && !passphrase)">
          <svg v-if="phase === 'opening'" class="size-4 animate-spin" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity=".3" stroke-width="3" />
            <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
          </svg>
          {{ phase === 'opening' ? (needsPassphrase ? 'Deriving key…' : 'Decrypting…') : 'Reveal secret' }}
        </button>
        <p v-if="errorMsg" role="alert" class="rounded-2xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">{{ errorMsg }}</p>
      </form>
    </section>

    <!-- Revealed -->
    <section v-else-if="phase === 'revealed' && secret" class="rise card card-glow p-5 sm:p-8">
      <div class="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p class="eyebrow">Decrypted locally</p>
          <h1 class="font-display mt-1 text-2xl font-semibold tracking-tight">Here's your secret</h1>
        </div>
        <span class="chip !border-ok/30 !text-ok"><span class="size-1.5 rounded-full bg-ok"></span>Deleted from server</span>
      </div>

      <div v-if="secret.text" class="relative">
        <pre
          class="scroll-thin max-h-[26rem] overflow-auto rounded-[20px] border border-line bg-surface-2 p-4 pr-24 font-mono text-[0.8125rem] leading-relaxed break-words whitespace-pre-wrap text-fg"
          data-testid="secret-text"
          >{{ secret.text }}</pre
        >
        <button type="button" aria-label="Copy secret text" class="btn btn-primary btn-sm absolute top-3 right-3" @click="copy(secret.text)">
          {{ copied ? 'Copied ✓' : 'Copy' }}
        </button>
        <p role="status" :class="copyFailed ? 'mt-2 text-xs text-danger' : 'sr-only'">
          {{ copyFailed ? 'Could not copy. Select and copy the secret text manually.' : copied ? 'Secret text copied.' : '' }}
        </p>
      </div>

      <div v-if="secret.file && fileUrl" class="flex items-center gap-3 rounded-[20px] border border-line bg-surface-2 p-3 pl-4" :class="{ 'mt-3': secret.text }">
        <div class="grid size-10 shrink-0 place-items-center rounded-xl bg-raised text-signal">
          <svg viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
            <path d="M14 3v5h5" />
          </svg>
        </div>
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-medium" data-testid="file-name">{{ secret.file.name }}</p>
          <p class="font-mono text-xs text-faint">{{ formatBytes(secret.file.data.byteLength) }}</p>
        </div>
        <a :href="fileUrl" :download="secret.file.name" class="btn btn-primary btn-sm">Download</a>
      </div>

      <div v-if="secret.acknowledgementToken" class="mt-5 space-y-2">
        <p class="text-sm text-muted">The sender asked you to confirm receipt.</p>
        <button v-if="acknowledgement !== 'sent'" type="button" class="btn btn-ghost btn-sm" :disabled="acknowledgement === 'sending'" @click="confirmReceipt">
          {{ acknowledgement === 'sending' ? 'Sending…' : 'Confirm receipt' }}
        </button>
        <p v-if="acknowledgement === 'sent'" role="status" class="text-sm text-ok">Receipt confirmed.</p>
        <p v-if="acknowledgement === 'failed'" role="alert" class="text-sm text-danger">Could not confirm receipt. Try again while this page is open.</p>
      </div>
      <p class="mt-6 border-t border-line pt-5 text-xs leading-relaxed text-faint">
        This page is the only copy. Once you leave or refresh, it's gone for good.
      </p>
    </section>

    <!-- Gone / no key / error -->
    <section v-else class="rise card p-8 text-center sm:p-12">
      <div class="mx-auto grid size-14 place-items-center rounded-[20px] border border-line bg-surface-2 text-muted">
        <svg viewBox="0 0 24 24" class="size-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <template v-if="phase === 'gone'">
            <path d="M12 3c-.7.8-7 8-7 12.5a7 7 0 0 0 14 0C19 11 12.7 3.8 12 3Z" />
            <path d="M4 4l16 16" />
          </template>
          <template v-else>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 8v5M12 16.5v.01" />
          </template>
        </svg>
      </div>
      <p class="eyebrow mt-6">{{ phase === 'gone' ? 'Nothing here' : phase === 'no-key' ? 'Incomplete link' : 'Error' }}</p>
      <h1 class="font-display mt-2 text-3xl font-bold tracking-tight" data-testid="gone-title">
        {{ phase === 'gone' ? (burned ? 'Destroyed after too many wrong attempts' : 'Already retrieved or expired') : phase === 'no-key' ? 'This link is missing its key' : 'Something went wrong' }}
      </h1>
      <p class="mx-auto mt-3 max-w-md text-sm leading-relaxed text-muted">
        <template v-if="phase === 'gone' && burned">
          The key or passphrase was wrong too many times, so the secret destroyed itself. Ask the sender for a new link.
        </template>
        <template v-else-if="phase === 'gone'">
          Drop secrets can be opened exactly once, and they expire. If you were expecting something, ask the sender for a new link.
        </template>
        <template v-else-if="phase === 'no-key'">
          The part after <code class="font-mono text-fg">#</code> holds the decryption key. Make sure you copied the whole link.
        </template>
        <template v-else>{{ errorMsg }}</template>
      </p>
      <RouterLink to="/" class="btn btn-ghost mt-8">Create your own secret</RouterLink>
      <p v-if="info && phase === 'error'" class="mt-4 text-xs text-faint">Expires {{ absoluteTime(info.expiresAt) }}</p>
    </section>
  </div>
</template>
