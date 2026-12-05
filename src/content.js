// Content scripts are classic scripts; dynamic import() pulls in the ESM code.
const modules = import(browser.runtime.getURL('src/discovery/html.js'))

// <link>/<a rel> elements describe the document that was loaded; after an
// in-page (history API) navigation they are stale, so only the URL is sent
// and the background falls back to content negotiation.
const documentHref = location.href

async function discover () {
  const { extractCandidates, linksOf } = await modules
  const links = location.href === documentHref ? linksOf(document) : []
  const { objectCandidates, actorCandidates } = extractCandidates(links, document.baseURI)
  console.debug('fedifox: candidates', { objectCandidates, actorCandidates })
  try {
    const res = await browser.runtime.sendMessage({ type: 'page:discovered', url: location.href, objectCandidates, actorCandidates })
    console.debug('fedifox: background answered', res)
  } catch (e) {
    // background not ready or page is privileged
    console.debug('fedifox: could not reach background', e?.message)
  }
}

// The background loses its per-tab state when Firefox suspends the event
// page; it then asks for discovery to be run again.
browser.runtime.onMessage.addListener((message) => {
  if (message?.type === 'page:rediscover') discover().catch((e) => console.warn('fedifox: discovery failed', e))
})

discover().catch((e) => console.warn('fedifox: discovery failed', e))

// A click on a fediverse link is passed to the background, which opens the
// popup over this page, so the page is not left — but only while an account
// is connected; without one the links are left to Firefox. The answer is
// kept, because a click has to be cancelled synchronously.
const LINKS = ['web+ap', 'web+activitypub', 'web+follow', 'web+like', 'web+share', 'web+action', 'acct', 'fedi']
  .map((scheme) => `a[href^="${scheme}:" i]`).join(', ')
// The same for web actions (indieweb.org/webactions): a click inside an
// <indie-action do with> is passed on as a `web+action:` link. Only for
// these verbs; any other is left to what the element wraps.
const VERBS = ['follow', 'like', 'favorite', 'repost', 'reply']
  .map((verb) => `indie-action[do="${verb}" i]`).join(', ')
// `with` is a URL like href; without one the action is about this page.
const actionLink = (el) => {
  try {
    const target = new URL(el.getAttribute('with') || location.href, document.baseURI)
    return `web+action:${el.getAttribute('do').toLowerCase()}?with=${encodeURIComponent(target.href)}`
  } catch { return null }
}
let hooked = false
const askHooked = () => browser.runtime.sendMessage({ type: 'link:hooked' })
  .then((res) => { hooked = Boolean(res?.hooked) })
  .catch(() => { hooked = false })
askHooked()
browser.storage.onChanged.addListener((changes) => {
  if (changes.accounts || changes.selectedActorId) askHooked()
})

// Clicks made by script are ignored, and so are clicks the page handled itself.
document.addEventListener('click', (e) => {
  if (!hooked || !e.isTrusted || e.defaultPrevented) return
  const anchor = e.target.closest?.(LINKS)
  const link = anchor ? anchor.getAttribute('href') : actionLink(e.target.closest?.(VERBS))
  if (!link) return
  e.preventDefault()
  browser.runtime.sendMessage({ type: 'link:clicked', link })
    .then((res) => { if (res?.error) console.warn('fedifox: cannot open link', res.error.message) })
    .catch((err) => console.debug('fedifox: could not reach background', err?.message))
})
