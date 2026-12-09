import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { useClipboard } from '../src/lib/clipboard.ts'

test('a denied clipboard copy leaves no temporary input and does not report success', async (t) => {
  t.mock.getter(globalThis, 'navigator', () => ({
    clipboard: { writeText: async () => { throw new Error('denied') } },
  }))
  const removed = t.mock.fn()
  const focused = t.mock.fn()
  const textarea = { style: {}, setAttribute() {}, select() {}, remove: removed }
  globalThis.document = {
    activeElement: { focus: focused },
    body: { appendChild() {} },
    createElement: () => textarea,
    execCommand: () => false,
  }
  t.after(() => { delete globalThis.document })

  let clipboard
  await renderToString(createSSRApp({
    setup() {
      clipboard = useClipboard(10)
      return () => null
    },
  }))
  await clipboard.copy('example text')
  assert.equal(clipboard.copied.value, false)
  assert.equal(clipboard.copyFailed.value, true)
  assert.equal(removed.mock.callCount(), 1)
  assert.equal(focused.mock.callCount(), 1)
})
