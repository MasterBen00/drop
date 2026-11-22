<script setup lang="ts">
import { useId } from 'vue'
const gid = `drop-g-${useId()}`
</script>

<template>
  <svg viewBox="0 0 64 64" aria-hidden="true">
    <defs>
      <linearGradient :id="gid" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#7c6cff" />
        <stop offset=".5" stop-color="#5b8cff" />
        <stop offset="1" stop-color="#22d3ee" />
      </linearGradient>
    </defs>
    <rect width="64" height="64" rx="18" :fill="`url(#${gid})`" />
    <path d="M32 10.5c-1 1.2-14.5 16.6-14.5 27.3a14.5 14.5 0 0 0 29 0C46.5 27.1 33 11.7 32 10.5Z" fill="#fff" />
    <circle cx="32" cy="36" r="4.2" fill="#5b8cff" />
    <path d="M30.2 38.5h3.6l1.2 7.5h-6z" fill="#5b8cff" />
  </svg>
</template>
