import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromeManifest, ICON_SIZES } from '../scripts/chrome.js'

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'))
const chrome = chromeManifest(manifest)

// What the Chrome build does with each key of manifest.json. A key that is
// added there fails here until it is decided.
const KEYS = {
  manifest_version: 'same',
  name: 'same',
  version: 'same',
  description: 'same',
  content_scripts: 'same',
  host_permissions: 'same',
  web_accessible_resources: 'same',
  // Chrome takes no SVG icons.
  icons: 'changed',
  action: 'changed',
  // A service worker instead of an event page.
  background: 'changed',
  // `offscreen`, to parse HTML outside the service worker.
  permissions: 'changed',
  // Firefox only.
  browser_specific_settings: 'dropped',
  page_action: 'dropped',
  // Chrome wants an absolute chrome-extension://<id>/ address, and the id is
  // not fixed without a `key`.
  protocol_handlers: 'dropped'
}

test('the Chrome manifest decides every key of manifest.json', () => {
  assert.deepEqual(Object.keys(manifest).sort(), Object.keys(KEYS).sort())
  for (const [key, decision] of Object.entries(KEYS)) {
    if (decision === 'same') assert.deepEqual(chrome[key], manifest[key], key)
    if (decision === 'changed') assert.notDeepEqual(chrome[key], manifest[key], key)
    if (decision === 'dropped') assert.ok(!(key in chrome), key)
  }
  assert.deepEqual(Object.keys(chrome).filter((key) => !(key in manifest)), ['minimum_chrome_version'])
})

test('the Chrome manifest runs the same background script as a service worker', () => {
  assert.deepEqual(chrome.background, { service_worker: manifest.background.scripts[0], type: 'module' })
  assert.deepEqual(chrome.permissions, [...manifest.permissions, 'offscreen'])
  assert.equal(chrome.action.default_popup, manifest.action.default_popup)
  assert.equal(chrome.action.default_title, manifest.action.default_title)
})

test('every icon of the Chrome manifest is a PNG the build renders', () => {
  const rendered = (name) => ICON_SIZES.map((size) => `icons/${name}-${size}.png`)
  assert.deepEqual(Object.values(chrome.icons), rendered('symbol-color'))
  assert.deepEqual(Object.values(chrome.action.default_icon), rendered('symbol'))
  assert.deepEqual(Object.keys(chrome.icons).map(Number), ICON_SIZES)
  // The names come from the SVG the Firefox manifest uses for the same icon.
  assert.equal(manifest.icons[48], 'icons/symbol-color.svg')
  assert.equal(manifest.action.default_icon, 'icons/symbol.svg')
  assert.doesNotMatch(JSON.stringify(chrome), /\.svg/)
})

// Chrome has no browser.pageAction, no contextMenus.onShown and no DOMParser
// in the background; what is used of them has to be asked for first.
test('the background only uses Firefox-only APIs behind a check', () => {
  const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
  for (const path of ['background.js', 'messages.js']) {
    assert.doesNotMatch(read(path), /browser\.pageAction\./, path)
    assert.doesNotMatch(read(path), /\.svg/, path)
  }
  const background = read('background.js')
  assert.match(background, /if \(browser\.contextMenus\.onShown\)/)
  assert.equal(background.match(/contextMenus\.(onShown\.|refresh)/g).length, 2)
  assert.match(background, /globalThis\.DOMParser \?/)
})
