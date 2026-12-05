// Builds the Chrome add-on into dist/chrome: the same src/ as Firefox, a
// manifest derived from manifest.json, and the icons as PNG files.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

export const ICON_SIZES = [16, 32, 48, 128]
// Chrome takes no SVG icons: `icons/symbol.svg` → { 16: 'icons/symbol-16.png', … }
const pngs = (svg) => Object.fromEntries(ICON_SIZES.map((size) => [size, svg.replace(/\.svg$/, `-${size}.png`)]))

export function chromeManifest (manifest) {
  // Firefox only: its id and data collection settings, and the address bar
  // icon. A protocol handler has to be an absolute chrome-extension://<id>/
  // address in Chrome, and the id is not fixed without a `key`; the clicks
  // on fediverse links are taken over by the content script either way.
  // eslint-disable-next-line no-unused-vars
  const { browser_specific_settings, page_action, protocol_handlers, ...shared } = manifest
  return {
    ...shared,
    // The browser namespace is there since 148; since 157 the service worker
    // can also write to the clipboard.
    minimum_chrome_version: '157',
    icons: pngs(Object.values(manifest.icons)[0]),
    action: { ...manifest.action, default_icon: pngs(manifest.action.default_icon) },
    background: { service_worker: manifest.background.scripts[0], type: manifest.background.type },
    // To parse HTML outside the service worker (src/offscreen.js).
    permissions: [...manifest.permissions, 'offscreen']
  }
}

async function build () {
  const { Resvg } = await import('@resvg/resvg-js')
  const out = join(root, 'dist', 'chrome')
  const manifest = chromeManifest(JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')))
  await rm(out, { recursive: true, force: true })
  await mkdir(join(out, 'icons'), { recursive: true })
  await cp(join(root, 'src'), join(out, 'src'), { recursive: true })
  await cp(join(root, 'LICENSE'), join(out, 'LICENSE'))
  for (const icons of [manifest.icons, manifest.action.default_icon]) {
    // The popup shows the SVG itself.
    const svg = icons[ICON_SIZES[0]].replace(/-\d+\.png$/, '.svg')
    await cp(join(root, svg), join(out, svg))
    const source = await readFile(join(root, svg))
    for (const [size, png] of Object.entries(icons)) {
      await writeFile(join(out, png), new Resvg(source, { fitTo: { mode: 'width', value: Number(size) } }).render().asPng())
    }
  }
  await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  console.log(`built ${out}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await build()
