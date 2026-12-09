<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, RouterLink } from 'vue-router'
import { deleteSecret, getStatus } from '../lib/api'
import { absoluteTime, formatBytes, relativeTime } from '../lib/format'
import type { StatusResponse } from '../../shared/limits'

const route = useRoute()
const id = String(route.params.id)
const token = window.location.hash.slice(1)

const status = ref<StatusResponse | null>(null)
const loading = ref(true)
const notFound = ref(false)
const confirming = ref(false)
const deleting = ref(false)
const error = ref('')
const now = ref(Date.now())
let poll: ReturnType<typeof setInterval> | undefined

const stateView = computed(() => {
  const s = status.value?.state
  switch (s) {
    case 'pending':
      return { label: 'Not yet retrieved', tone: 'text-cyan border-cyan/30 bg-cyan/10', dot: 'bg-cyan pulse-dot text-cyan/50', blurb: 'Waiting for the recipient to open it.' }
    case 'retrieved':
      return { label: 'Retrieved', tone: 'text-ok border-ok/30 bg-ok/10', dot: 'bg-ok', blurb: 'The server handed over the encrypted secret and deleted its copy.' }
    case 'expired':
      return { label: 'Expired', tone: 'text-warn border-warn/30 bg-warn/10', dot: 'bg-warn', blurb: 'Nobody opened it in time. It has been deleted.' }
    case 'deleted':
      return { label: 'Deleted', tone: 'text-muted border-line-strong bg-surface-2', dot: 'bg-faint', blurb: 'You deleted this secret before it was retrieved.' }
    case 'burned':
      return { label: 'Destroyed', tone: 'text-danger border-danger/30 bg-danger/10', dot: 'bg-danger', blurb: 'Too many wrong passphrase attempts — the secret destroyed itself.' }
    default:
      return null
  }
})

async function load() {
  if (!token) {
    notFound.value = true
    loading.value = false
    return
  }
  try {
    const s = await getStatus(id, token)
    status.value = s
    notFound.value = !s
    error.value = ''
  } catch {
    error.value = 'Could not load status. Retrying…'
  } finally {
    loading.value = false
    now.value = Date.now()
  }
}

async function remove() {
  if (!confirming.value) {
    confirming.value = true
    return
  }
  deleting.value = true
  try {
    await deleteSecret(id, token)
    await load()
  } catch {
    error.value = 'Delete failed. Please try again.'
  } finally {
    deleting.value = false
    confirming.value = false
  }
}

onMounted(() => {
  load()
  poll = setInterval(() => {
    const s = status.value
    if (!s || s.state === 'pending' || (s.state === 'retrieved' && s.acknowledgementRequested && !s.acknowledgedAt)) {
      if (document.visibilityState === 'visible') load()
    }
  }, 10_000)
})
onBeforeUnmount(() => clearInterval(poll))
</script>

<template>
  <div class="mx-auto max-w-2xl pt-4 sm:pt-10">
    <div v-if="loading" class="card grid place-items-center p-16">
      <svg class="size-6 animate-spin text-signal" viewBox="0 0 24 24" fill="none">
        <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-opacity=".25" stroke-width="3" />
        <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
      </svg>
    </div>

    <section v-else-if="status && stateView" class="rise card card-glow p-6 sm:p-9">
      <p class="eyebrow">Secret status</p>
      <div class="mt-3 flex flex-wrap items-center justify-between gap-4">
        <h1 class="font-display text-3xl font-bold tracking-tight sm:text-4xl" data-testid="status-label">{{ stateView.label }}</h1>
        <span class="chip" :class="stateView.tone"><span class="size-1.5 rounded-full" :class="stateView.dot"></span>{{ status.state }}</span>
      </div>
      <p class="mt-2 text-sm text-muted">{{ stateView.blurb }}</p>

      <dl class="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-[20px] border border-line bg-line">
        <div class="bg-surface-2 p-4">
          <dt class="eyebrow">Created</dt>
          <dd class="mt-1.5 text-sm">{{ absoluteTime(status.createdAt) }}</dd>
        </div>
        <div class="bg-surface-2 p-4">
          <dt class="eyebrow">{{ status.state === 'retrieved' ? 'Retrieved' : status.state === 'pending' ? 'Expires' : 'Expired' }}</dt>
          <dd class="mt-1.5 text-sm">
            <template v-if="status.state === 'retrieved' && status.retrievedAt">{{ absoluteTime(status.retrievedAt) }}</template>
            <template v-else>{{ absoluteTime(status.expiresAt) }}</template>
            <span v-if="status.state === 'pending'" class="block text-xs text-faint">{{ relativeTime(status.expiresAt, now) }}</span>
          </dd>
        </div>
        <div class="bg-surface-2 p-4">
          <dt class="eyebrow">Encrypted size</dt>
          <dd class="mt-1.5 font-mono text-sm">{{ formatBytes(status.size) }}</dd>
        </div>
        <div class="bg-surface-2 p-4">
          <dt class="eyebrow">Passphrase</dt>
          <dd class="mt-1.5 text-sm">{{ status.passphrase ? 'Required' : 'None' }}</dd>
        </div>
      </dl>

      <p v-if="status.acknowledgementRequested && status.state === 'retrieved'" class="mt-4 text-sm" role="status">
        {{ status.acknowledgedAt ? `Recipient confirmed receipt at ${absoluteTime(status.acknowledgedAt)}.` : 'Awaiting recipient acknowledgement.' }}
      </p>
      <p v-if="error" class="mt-4 text-sm text-danger">{{ error }}</p>

      <div class="mt-8 flex flex-col-reverse gap-3 border-t border-line pt-6 sm:flex-row sm:items-center sm:justify-between">
        <RouterLink to="/" class="text-sm text-muted hover:text-fg">← Create another</RouterLink>
        <div class="flex gap-2">
          <button type="button" class="btn btn-ghost btn-sm" @click="load">Refresh</button>
          <button v-if="status.state === 'pending'" type="button" class="btn btn-danger btn-sm" :disabled="deleting" @click="remove">
            {{ deleting ? 'Deleting…' : confirming ? 'Click again to delete' : 'Delete now' }}
          </button>
        </div>
      </div>
    </section>

    <section v-else class="rise card p-8 text-center sm:p-12">
      <p class="eyebrow">Manage link</p>
      <h1 class="font-display mt-2 text-3xl font-bold tracking-tight">Nothing to show</h1>
      <p class="mx-auto mt-3 max-w-md text-sm leading-relaxed text-muted">
        This manage link is invalid, or the secret's record has been purged (we keep status for 7 days after expiry).
      </p>
      <RouterLink to="/" class="btn btn-ghost mt-8">Create a secret</RouterLink>
    </section>
  </div>
</template>
