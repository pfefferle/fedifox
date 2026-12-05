import { AP_ACCEPT, AP_CONTENT_TYPE, COLLECTION_PAGE_LIMIT, isApMediaType } from '../constants.js'
import { FedifoxError } from '../errors.js'
import { hostOf, originOf } from '../url.js'
import { extractCandidates, linksOf } from '../discovery/html.js'
import { headerCandidates } from '../discovery/resolver.js'
import { hasApi, intentTemplates } from '../intents.js'

// The bearer token is only ever sent to the account's own server: its proxy,
// its outbox, or any URL on the actor's origin (own collections). Everything
// else — foreign objects, actors, page URLs — is fetched unauthenticated so a
// crafted page can never make fedifox hand its token to a third party.
export function bearerAllowed (account, url) {
  if (!hasApi(account)) return false
  if (url === account.proxyUrl || url === account.outbox) return true
  const origin = originOf(url)
  return origin !== null && origin === originOf(account.actorId)
}

function itemId (item) {
  if (typeof item === 'string') return item
  if (!item || typeof item !== 'object') return null
  if (item.object && (item.type === 'Like' || item.type === 'Announce' || item.type === 'Follow')) return itemId(item.object)
  return item.id || null
}

// onUnauthorized(account) → new access token or null. When set, a 401 on a
// request that carried the bearer triggers one refresh and one retry.
export function createClient ({ fetch = globalThis.fetch, getAccessToken = async (account) => account.accessToken, onUnauthorized = null, htmlLinks = (html) => linksOf(new DOMParser().parseFromString(html, 'text/html')) } = {}) {
  // Never send the user's site cookies: a page must not be able to make the
  // extension act with the user's session, and logged-in sessions change what
  // servers answer (Mastodon replies 406 to content negotiation with one).
  async function request (url, init, step) {
    try {
      return await fetch(url, { credentials: 'omit', ...init })
    } catch (cause) {
      throw new FedifoxError(`Could not reach ${hostOf(url)}`, { step, status: undefined, detail: cause?.message, cause })
    }
  }

  async function authorizedRequest (url, init, step, account) {
    if (!bearerAllowed(account, url)) return request(url, init, step)
    const withToken = (token) => ({ ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } })
    const res = await request(url, withToken(await getAccessToken(account)), step)
    if (res.status !== 401 || !onUnauthorized) return res
    const token = await onUnauthorized(account)
    if (!token) return res
    return request(url, withToken(token), step)
  }

  async function readJson (res, step, url) {
    const contentType = res.headers.get('content-type')
    if (!res.ok) {
      throw new FedifoxError(`${hostOf(url)} answered ${res.status}`, { step, status: res.status, detail: `${url} -> ${res.status}` })
    }
    if (step !== 'webfinger' && !isApMediaType(contentType)) {
      throw new FedifoxError(`${hostOf(url)} did not return an ActivityPub document`, { step, status: res.status, detail: `content-type: ${contentType}` })
    }
    try { return await res.json() } catch (cause) {
      throw new FedifoxError(`${hostOf(url)} returned invalid JSON`, { step, status: res.status, detail: String(cause), cause })
    }
  }

  async function fetchObject (url, { account } = {}) {
    const step = 'fetch-object'
    let res
    // The proxy is for objects on other servers and answers from the server's
    // cache. The account's own documents (its collections) are read directly,
    // so an action that was just undone does not still look done.
    if (account?.proxyUrl && originOf(url) !== originOf(account.actorId)) {
      res = await authorizedRequest(account.proxyUrl, {
        method: 'POST',
        headers: { Accept: AP_ACCEPT, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ id: url }).toString()
      }, step, account)
    } else {
      res = await authorizedRequest(url, { headers: { Accept: AP_ACCEPT } }, step, account)
    }
    return readJson(res, step, url)
  }

  // Every outgoing activity names the account as actor: some servers (ONI) do
  // not fill it in from the token. attributedTo is the server's job (AP §6.2).
  async function postActivity (account, activity) {
    const outgoing = { ...activity, actor: account.actorId }
    const res = await authorizedRequest(account.outbox, {
      method: 'POST',
      headers: { 'Content-Type': AP_CONTENT_TYPE, Accept: AP_ACCEPT },
      body: JSON.stringify(outgoing)
    }, 'post-activity', account)
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new FedifoxError(`${hostOf(account.outbox)} rejected the ${activity.type} (${res.status})`, { step: 'post-activity', status: res.status, detail })
    }
    let activityId = res.headers.get('location')
    if (!activityId) {
      const text = await res.text().catch(() => '')
      try { activityId = JSON.parse(text).id || null } catch { activityId = null }
    }
    return { activityId, status: res.status }
  }

  async function walkCollection (url, { account, limit = COLLECTION_PAGE_LIMIT } = {}) {
    const items = []
    let page = await fetchObject(url, { account })
    let pages = 0
    let next = page.first
    const collect = (p) => { for (const it of p.orderedItems || p.items || []) { const id = itemId(it); if (id) items.push(id) } }
    if (!next) { collect(page); return { items, complete: true } }
    while (next && pages < limit) {
      page = typeof next === 'string' ? await fetchObject(next, { account }) : next
      collect(page)
      pages++
      next = page.next
    }
    return { items, complete: !next }
  }

  async function containsId (url, id, opts) {
    const { items, complete } = await walkCollection(url, opts)
    return { found: items.includes(id), complete }
  }

  // → { actorUrl, intents }: the actor behind a handle, and the pages its
  // server offers for activities (FEP-3b86).
  async function webfingerAccount (handle) {
    const clean = handle.trim().replace(/^acct:/i, '').replace(/^@/, '')
    const [user, domain] = clean.split('@')
    // A handle can come from a link in a web page: the domain must not smuggle
    // a path into the request, and the answer must be a web address.
    if (!user || !domain || /[/?#\\]/.test(domain)) throw new FedifoxError(`"${handle}" is not a user@domain handle`, { step: 'webfinger' })
    const url = `https://${domain}/.well-known/webfinger?resource=${encodeURIComponent(`acct:${clean}`)}`
    const res = await request(url, { headers: { Accept: 'application/jrd+json, application/json' } }, 'webfinger')
    const jrd = await readJson(res, 'webfinger', url)
    const link = (jrd.links || []).find((l) => l.rel === 'self' && isApMediaType(l.type))
    if (!/^https?:\/\//i.test(link?.href)) throw new FedifoxError(`${domain} has no ActivityPub actor for ${clean}`, { step: 'webfinger', detail: JSON.stringify(jrd.links || []) })
    return { actorUrl: link.href, intents: intentTemplates(jrd) }
  }

  // The ActivityPub alternates a web page names in its Link header and its
  // <link rel="alternate"> elements, for a page that does not answer content
  // negotiation itself. Fetched like any page: no cookies, no bearer.
  async function alternatesOf (url) {
    const none = { objectCandidates: [], headerLinks: [] }
    let res
    try { res = await request(url, { headers: { Accept: 'text/html' } }, 'alternates') } catch { return none }
    const base = res.url || url
    const headerLinks = headerCandidates(res.headers.get('link'), base)
    if (!res.ok || !/^text\/html\b/i.test(res.headers.get('content-type') || '')) return { ...none, headerLinks }
    const { objectCandidates } = extractCandidates(await htmlLinks(await res.text()), base)
    return { objectCandidates, headerLinks }
  }

  const webfinger = async (handle) => (await webfingerAccount(handle)).actorUrl

  return { fetchObject, postActivity, walkCollection, containsId, webfinger, webfingerAccount, alternatesOf }
}
