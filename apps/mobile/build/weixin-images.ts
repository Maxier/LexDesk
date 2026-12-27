import { existsSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'
import jpeg from 'jpeg-js'

export function weixinImages(): Plugin {
  return {
    name: 'weixin-images',
    apply: 'build',
    // uni:copy copies all of static asynchronously. Leave watch builds intact
    // because subsequent incremental builds can introduce new image references.
    writeBundle: {
      order: 'post',
      sequential: true,
      handler({ dir }, bundle) {
        if (this.meta.watchMode || !dir || !existsSync(join(dir, 'app.json'))) return
        const code = Object.values(bundle).map(file =>
          file.type === 'chunk' ? file.code : file.source.toString()
        ).join('\n')
        // A dynamic prefix like '/static/icons/' keeps its entire directory.
        const refs = Array.from(code.matchAll(/static\/[\w./-]*/g), match => match[0])
        if (!refs.length) return
        for (const group of ['compact', 'icons', 'oa', 'office', 'universe']) {
          const folder = join(dir, 'static', group)
          if (!existsSync(folder)) continue
          for (const name of readdirSync(folder)) {
            if (!/\.(?:png|jpg|svg)$/i.test(name)) continue
            const path = `static/${group}/${name}`
            const output = join(folder, name)
            if (!refs.some(ref => path.startsWith(ref))) {
              unlinkSync(output)
            } else if (path === 'static/universe/headquarters.jpg') {
              const original = readFileSync(output)
              if (original.length > 175_000) {
                writeFileSync(output, jpeg.encode(jpeg.decode(original), 72).data)
              }
            }
          }
        }
      },
    },
  }
}
