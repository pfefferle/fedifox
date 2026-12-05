import * as oauth from './vendor/oauth4webapi.js'
import { createStore } from './state/storage.js'
import { createClient } from './client/activitypub.js'
import { createSession } from './auth/session.js'
import { createResolver } from './discovery/resolver.js'
import { createActions } from './actions.js'
import { createRouter, iconsOf } from './messages.js'

const store = createStore(browser.storage.local)
// No request made by the extension carries the user's site cookies — not
// discovery, not OAuth; only bearer tokens identify the user.
const fetchWithoutCookies = (url, init = {}) => fetch(url, { credentials: 'omit', ...init })
// The session uses a plain client (login has no token yet); everything else
// goes through a client that refreshes tokens transparently.
const session = createSession({ store, client: createClient({ fetch: fetchWithoutCookies }), browser, oauth, fetch: fetchWithoutCookies })
// A service worker (Chrome) has no DOMParser: there an offscreen document
// reads the links of a page.
const htmlLinks = globalThis.DOMParser ? undefined : async (html) => {
  if (!await browser.offscreen.hasDocument()) {
    await browser.offscreen.createDocument({ url: 'src/offscreen.html', reasons: ['DOM_PARSER'], justification: 'Read the <link> elements of a page a fediverse link points to.' })
  }
  return browser.runtime.sendMessage({ type: 'offscreen:links', html })
}
const client = createClient({
  fetch: fetchWithoutCookies,
  htmlLinks,
  getAccessToken: (account) => session.ensureFreshToken(account),
  onUnauthorized: (account) => session.forceRefresh(account)
})
const resolver = createResolver({ client, store })
const actions = createActions({ client, store })
const router = createRouter({ store, session, resolver, actions, client, browser, iconChanged: () => syncMenu() })

browser.runtime.onMessage.addListener((message, sender) => router.handle(message, sender))

browser.webRequest.onHeadersReceived.addListener((details) => {
  const header = (name) => (details.responseHeaders || []).find((h) => h.name.toLowerCase() === name)?.value || ''
  router.recordHeaderLinks(details.tabId, header('link'), details.url)
  router.recordContentType(details.tabId, header('content-type'))
}, { urls: ['<all_urls>'], types: ['main_frame'] }, ['responseHeaders'])

// Fires after both tabs.onUpdated "loading" events, so the result is not
// discarded as stale; only raw ActivityPub documents are resolved here.
browser.webNavigation.onCompleted.addListener((details) => {
  if (details.frameId === 0) router.pageLoaded(details.tabId, details.url)
})

browser.tabs.onRemoved.addListener((tabId) => router.forgetTab(tabId))
// In-page (history API) navigations load no new document, so neither the
// content script nor onHeadersReceived run again; ask for discovery anew.
browser.webNavigation.onHistoryStateUpdated.addListener((details) => {
  if (details.frameId === 0) router.tabNavigated(details.tabId)
})

browser.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'loading') {
    // Firefox fires this twice per navigation (before and after the response),
    // so only the tab's resolved resource is cleared here — the Link header
    // captured by onHeadersReceived (which fires in between) must survive.
    router.clearResource(tabId)
    browser.action.setIcon({ tabId, path: iconsOf(browser).none }).catch(() => {})
    browser.pageAction?.hide(tabId)
    syncMenu()
  }
})

const MENU = [
  { id: 'fedifox-like', title: 'Like on the fediverse', name: 'like' },
  { id: 'fedifox-share', title: 'Share on the fediverse', name: 'share' },
  { id: 'fedifox-copy', title: 'Copy fediverse link', name: 'copy' }
]
browser.runtime.onInstalled.addListener(() => {
  for (const item of MENU) browser.contextMenus.create({ id: item.id, title: item.title, contexts: ['page'], visible: false })
})
const showMenu = async (tab) => {
  const visible = Boolean(tab?.id != null && await router.hasResource(tab.id))
  for (const item of MENU) await browser.contextMenus.update(item.id, { visible })
}
// Firefox asks when the menu opens. Chrome cannot, so there the items follow
// the tab that is in front: whenever its icon changes, and when another tab
// or window comes to the front.
let syncMenu = () => {}
if (browser.contextMenus.onShown) {
  browser.contextMenus.onShown.addListener(async (info, tab) => {
    await showMenu(tab)
    await browser.contextMenus.refresh()
  })
} else {
  syncMenu = () => browser.tabs.query({ active: true, lastFocusedWindow: true })
    .then(([tab]) => showMenu(tab))
    .catch((e) => console.debug('fedifox: could not update the menu', e?.message))
  browser.tabs.onActivated.addListener(syncMenu)
  browser.windows.onFocusChanged.addListener(syncMenu)
}
browser.contextMenus.onClicked.addListener(async (info, tab) => {
  const item = MENU.find((m) => m.id === info.menuItemId)
  if (!item || !tab?.id) return
  if (item.name === 'copy') {
    const { resource } = await router.handle({ type: 'tab:resource', tabId: tab.id })
    if (resource) {
      try {
        await navigator.clipboard.writeText(resource.id)
      } catch (e) {
        console.warn('fedifox:', e.message, e)
      }
    }
    return
  }
  const res = await router.handle({ type: 'action:run', tabId: tab.id, name: item.name })
  if (res.error) {
    console.warn('fedifox:', res.error.message, res.error)
    await browser.action.setTitle({ tabId: tab.id, title: `FediFox — ${res.error.message}` }).catch(() => {})
  } else {
    await browser.action.setTitle({ tabId: tab.id, title: 'FediFox' }).catch(() => {})
  }
})
