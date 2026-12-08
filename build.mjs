import { build } from 'esbuild'
import { readdir, readFile, writeFile } from 'node:fs/promises'

const result = await build({
  entryPoints: ['src/app.js'],
  outfile: 'assets/app.js',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'eof',
  metafile: true,
})
const packages = new Set(
  Object.keys(result.metafile.inputs)
    .filter((p) => p.startsWith('node_modules/'))
    .map((p) => p.split('/')[1]),
)
const notices = []
for (const name of [...packages].sort()) {
  const dir = 'node_modules/' + name
  const pkg = JSON.parse(await readFile(dir + '/package.json', 'utf8'))
  const files = (await readdir(dir)).filter((f) =>
    /^(license|licence|copying)(\.|$)/i.test(f),
  )
  const licenses = await Promise.all(
    files.map((f) => readFile(dir + '/' + f, 'utf8')),
  )
  notices.push(
    name + ' ' + pkg.version + '\n' + (licenses.join('\n') || pkg.license),
  )
}
await writeFile('assets/third-party.txt', notices.join('\n\n').trimEnd() + '\n')
