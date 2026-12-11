import { linksOf } from './discovery/html.js'

// Chrome only: the background is a service worker there and has no
// DOMParser. A parsed document runs no script and loads nothing.
browser.runtime.onMessage.addListener((message) => {
  if (message?.type !== 'offscreen:links') return
  return Promise.resolve(linksOf(new DOMParser().parseFromString(message.html, 'text/html')))
})
