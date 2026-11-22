<script setup lang="ts">
import { RouterLink, RouterView } from 'vue-router'
import LogoMark from './components/LogoMark.vue'
import ThemeToggle from './components/ThemeToggle.vue'
</script>

<template>
  <div class="mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-4 sm:px-6">
    <header class="flex items-center justify-between py-5 sm:py-7">
      <RouterLink to="/" class="group flex items-center gap-2.5" aria-label="Drop home">
        <LogoMark class="size-9 transition-transform duration-300 group-hover:-rotate-6" />
        <span class="font-display text-[1.35rem] font-bold tracking-tight">Drop</span>
        <span class="chip ml-1 hidden sm:inline-flex">E2E · one view</span>
      </RouterLink>
      <ThemeToggle />
    </header>

    <main class="flex-1 pb-16">
      <RouterView v-slot="{ Component }">
        <component :is="Component" />
      </RouterView>
    </main>

    <footer class="flex flex-col items-center justify-between gap-3 border-t border-line py-8 text-sm text-muted sm:flex-row">
      <p>
        Made by
        <a href="https://baniamin.com" class="font-medium text-fg underline decoration-line-strong underline-offset-4 hover:decoration-signal">Baniamin Shams</a>
      </p>
      <p class="eyebrow !tracking-[0.12em]">Encrypted in your browser · key never leaves the link</p>
    </footer>
  </div>
</template>
