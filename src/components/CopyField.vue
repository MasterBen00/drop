<script setup lang="ts">
import { useId } from 'vue'
import { useClipboard } from '../lib/clipboard'

const props = defineProps<{ label: string; value: string; hint?: string; accent?: boolean }>()
const inputId = useId()
const { copied, copyFailed, copy } = useClipboard()
</script>

<template>
  <div>
    <div class="mb-2 flex items-baseline justify-between gap-3">
      <label :for="inputId" class="eyebrow">{{ props.label }}</label>
      <span v-if="props.hint" class="text-xs text-faint">{{ props.hint }}</span>
    </div>
    <div
      class="flex items-center gap-2 rounded-[20px] border bg-surface-2 p-1.5 pl-4"
      :class="props.accent ? 'border-signal/40 shadow-[0_0_0_4px_rgb(91_140_255/0.08)]' : 'border-line'"
    >
      <input
        :id="inputId"
        :value="props.value"
        readonly
        class="min-w-0 flex-1 bg-transparent font-mono text-[0.8125rem] text-fg outline-none"
        @focus="($event.target as HTMLInputElement).select()"
      />
      <button type="button" class="btn btn-sm shrink-0" :aria-label="`Copy ${props.label.toLowerCase()}`" :class="props.accent ? 'btn-primary' : 'btn-ghost'" @click="copy(props.value)">
        {{ copied ? 'Copied ✓' : 'Copy' }}
      </button>
    </div>
    <p role="status" :class="copyFailed ? 'mt-2 text-xs text-danger' : 'sr-only'">
      {{ copyFailed ? 'Could not copy. Select and copy the link manually.' : copied ? `${props.label} copied.` : '' }}
    </p>
  </div>
</template>
