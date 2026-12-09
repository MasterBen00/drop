import { onBeforeUnmount, ref } from 'vue'

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const previous = document.activeElement as HTMLElement | null
    const field = document.createElement('textarea')
    field.value = text
    field.readOnly = true
    field.style.position = 'fixed'
    field.style.opacity = '0'
    try {
      document.body.appendChild(field)
      field.select()
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      field.remove()
      previous?.focus?.({ preventScroll: true })
    }
  }
}

export function useClipboard(resetMs = 1800) {
  const copied = ref(false)
  const copyFailed = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  let attempt = 0

  async function copy(text: string) {
    const current = ++attempt
    clearTimeout(timer)
    copied.value = false
    copyFailed.value = false
    const success = await writeClipboard(text)
    if (current !== attempt) return
    copied.value = success
    copyFailed.value = !success
    if (success) timer = setTimeout(() => (copied.value = false), resetMs)
  }

  onBeforeUnmount(() => {
    attempt++
    clearTimeout(timer)
  })
  return { copied, copyFailed, copy }
}
