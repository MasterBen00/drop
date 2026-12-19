<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'

const role = ref<'sender' | 'recipient'>('recipient')
const state = ref<'pending' | 'retrieved' | 'acknowledged' | 'expired'>('pending')
const revealed = computed(() => state.value === 'retrieved' || state.value === 'acknowledged')
const status = computed(() => ({
  pending: 'Not yet retrieved',
  retrieved: 'Retrieved · waiting for acknowledgement',
  acknowledged: 'Receipt acknowledged',
  expired: 'Expired before retrieval',
}[state.value]))

function reset() {
  state.value = 'pending'
  role.value = 'recipient'
}
</script>

<template>
  <section class="mx-auto max-w-2xl pt-6 sm:pt-12">
    <p class="eyebrow mb-3">Sample walkthrough</p>
    <h1 class="font-display text-4xl font-bold tracking-tight">Try a one-time secret</h1>
    <p class="mt-4 max-w-prose text-muted">Reveal a fictional secret, confirm receipt, then switch to the sender to see the update. This walkthrough runs in this tab.</p>

    <div class="card card-glow mt-7 p-5 sm:p-8">
      <div class="mb-6 flex flex-wrap gap-2" role="group" aria-label="Point of view">
        <button type="button" class="btn btn-sm" :class="role === 'recipient' ? 'btn-primary' : 'btn-ghost'" :aria-pressed="role === 'recipient'" @click="role = 'recipient'">Recipient</button>
        <button type="button" class="btn btn-sm" :class="role === 'sender' ? 'btn-primary' : 'btn-ghost'" :aria-pressed="role === 'sender'" @click="role = 'sender'">Sender</button>
      </div>
      <div role="status">
        <h2 class="font-display text-2xl font-semibold">{{ role === 'sender' ? 'Sample secret status' : 'Sample secret' }}</h2>
        <p class="mt-2 text-sm text-muted">{{ status }}</p>
        <p v-if="role === 'recipient' && revealed" class="mt-4 rounded-2xl bg-surface-2 p-4 font-mono text-sm">The book club meets in room 42.</p>
      </div>
      <div class="mt-5 flex flex-wrap items-center gap-2">
        <button v-if="role === 'recipient' && state === 'pending'" type="button" class="btn btn-primary btn-sm" @click="state = 'retrieved'">Reveal sample</button>
        <button v-if="role === 'recipient' && state === 'retrieved'" type="button" class="btn btn-primary btn-sm" @click="state = 'acknowledged'">Confirm receipt</button>
        <button v-if="role === 'sender' && state === 'pending'" type="button" class="btn btn-ghost btn-sm" @click="state = 'expired'">Simulate expiration</button>
        <button v-if="state !== 'pending'" type="button" class="btn btn-ghost btn-sm" @click="reset">Restart walkthrough</button>
      </div>
    </div>
    <RouterLink to="/" class="btn btn-ghost mt-5">Create a secret link</RouterLink>
  </section>
</template>
