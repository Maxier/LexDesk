import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

// Run on the emitted mini program, including builds with a custom UNI_OUTPUT_DIR.
const root = resolve(process.argv[2] || process.env.UNI_OUTPUT_DIR || 'dist/build/mp-weixin')
const json = name => JSON.parse(readFileSync(join(root, name), 'utf8'))
const files = readdirSync(root, { recursive: true }).filter(f => statSync(join(root, f)).isFile())
const bytes = list => list.reduce((sum, f) => sum + statSync(join(root, f)).size, 0)
const total = bytes(files)
const media = bytes(files.filter(f => /\.(png|jpe?g|gif|svg|webp|mp3|wav|aac)$/i.test(f)))
console.log(`Weixin output: ${total} bytes, media: ${media} bytes`)
const settings = json('project.config.json').setting
if (existsSync(join(root, 'project.private.config.json'))) {
  Object.assign(settings, json('project.private.config.json').setting)
}
for (const key of ['minified', 'minifyWXML', 'minifyWXSS']) assert.equal(settings[key], true, key)
assert.equal(json('app.json').lazyCodeLoading, 'requiredComponents')
assert.ok(total < 1_500_000, 'Check main package size')
assert.ok(media <= 200_000, 'Check image and audio size')

// Cover both states of conditional icons, even when the login page is skipped.
for (const path of [
  'oa/user-round.png', 'oa/lock-keyhole.png', 'oa/eye.png', 'oa/eye-off.png',
  'oa/shield-check.png', 'icons/forward.png', 'compact/coral-file-text.png',
  'compact/sky-file-text.png', 'compact/teal-circle-check.png', 'compact/slate-ellipsis.png',
  'universe/clear-list.svg', 'universe/skyline.svg', 'universe/headquarters.jpg',
]) assert.ok(statSync(join(root, 'static', path)).size > 0, path)
