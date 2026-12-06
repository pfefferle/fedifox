import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../src/content.js', import.meta.url), 'utf8')

// The content script in a page that is nothing but its click listeners: a
// click runs the capture listeners on the document, then the page's own
// handler on the element, then the document's bubble listeners.
async function page ({ hooked = true } = {}) {
  const listeners = []
  const sent = []
  const context = vm.createContext({
    URL,
    console: { debug () {}, warn () {} },
    location: { href: 'https://site.test/page' },
    document: {
      baseURI: 'https://site.test/page',
      querySelectorAll: () => [],
      addEventListener: (type, fn, capture = false) => listeners.push({ type, fn, capture })
    },
    browser: {
      runtime: {
        getURL: (path) => new URL(`../${path}`, import.meta.url).href,
        onMessage: { addListener () {} },
        async sendMessage (message) {
          if (message.type === 'link:hooked') return { hooked }
          if (message.type === 'link:clicked') sent.push(message.link)
          return { ok: true }
        }
      },
      storage: { onChanged: { addListener () {} } }
    }
  })
  vm.runInContext(source, context, { importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER })
  await new Promise((resolve) => setTimeout(resolve))

  // → what became of the click: what the add-on was sent, whether the page's
  // own handler ran, and whether the browser's default was cancelled.
  function click ({ anchor = null, action = null, cancels = false, trusted = true }) {
    sent.length = 0
    let handled = false
    let stopped = false
    const event = {
      isTrusted: trusted,
      defaultPrevented: false,
      target: { closest: (selector) => selector.startsWith('indie-action') ? action && selector.includes(`[do="${action.do}" i]`) ? action.element : null : anchor },
      preventDefault () { this.defaultPrevented = true },
      stopPropagation () { stopped = true }
    }
    const run = (capture) => { for (const l of listeners) if (!stopped && l.type === 'click' && Boolean(l.capture) === capture) l.fn(event) }
    run(true)
    if (!stopped) {
      handled = true
      if (cancels) event.preventDefault()
    }
    run(false)
    return { sent: [...sent], handled, cancelled: event.defaultPrevented }
  }
  return { click }
}

const element = (attributes) => ({ getAttribute: (name) => attributes[name] ?? null })
const follow = { do: 'follow', element: element({ do: 'follow', with: 'https://y.test/users/bob' }) }
const followLink = 'web+action:follow?with=https%3A%2F%2Fy.test%2Fusers%2Fbob'
const fediLink = element({ href: 'web+follow:https://y.test/users/bob' })

// An <indie-action> wraps the page's own way to do the action, and that is
// usually a script that cancels the click (a dialog, a share sheet). The
// add-on takes the click before the page sees it, whatever the page would do.
test('a web action is taken over whether or not the page handles the click itself', async () => {
  const { click } = await page()
  for (const cancels of [true, false]) {
    assert.deepEqual(click({ action: follow, cancels }), { sent: [followLink], handled: false, cancelled: true }, `page cancels: ${cancels}`)
  }
})

test('a fediverse link the page handled itself is left to the page', async () => {
  const { click } = await page()
  assert.deepEqual(click({ anchor: fediLink, cancels: true }), { sent: [], handled: true, cancelled: true })
  assert.deepEqual(click({ anchor: fediLink }), { sent: ['web+follow:https://y.test/users/bob'], handled: true, cancelled: true })
})

test('a fediverse link inside a web action is opened once, as the link', async () => {
  const { click } = await page()
  assert.deepEqual(click({ anchor: fediLink, action: follow }).sent, ['web+follow:https://y.test/users/bob'])
})

test('clicks stay with the page without an account, from a script, and for other verbs', async () => {
  const untouched = { sent: [], handled: true, cancelled: false }
  const disconnected = await page({ hooked: false })
  assert.deepEqual(disconnected.click({ action: follow }), untouched)
  assert.deepEqual(disconnected.click({ anchor: fediLink }), untouched)
  const { click } = await page()
  assert.deepEqual(click({ action: follow, trusted: false }), untouched)
  assert.deepEqual(click({ anchor: fediLink, trusted: false }), untouched)
  assert.deepEqual(click({ action: { do: 'bookmark', element: element({ do: 'bookmark' }) } }), untouched)
})
