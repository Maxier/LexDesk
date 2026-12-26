// Stamp the staged entry page and the probe from one immutable commit.
// Leave local builds without a release marker so they never poll a production endpoint.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const [directory, commit] = process.argv.slice(2)
if (!directory || !/^[0-9a-f]{40}$/.test(commit ?? '')) throw Error('Expected a web build and a full commit SHA')
const file = join(directory, 'index.html')
const html = await readFile(file, 'utf8')
if (html.includes('lexdesk-commit') || html.split('</head>').length !== 2)
  throw Error('Expected one unstamped HTML head')
const tag = '<meta name="lexdesk-commit" content="' + commit + '">'
await writeFile(join(directory, 'version.json'), JSON.stringify({ commit }) + '\n', { flag: 'wx' })
await writeFile(file, html.replace('</head>', tag + '\n  </head>'))
