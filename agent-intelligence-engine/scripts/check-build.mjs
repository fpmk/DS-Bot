// The installed package runs lib/, which is committed next to src/. Fail when the
// committed build no longer matches the source, the same way ds-bot checks client.js.
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const pkg = resolve(import.meta.dirname, '..')
execFileSync(process.execPath, [resolve(pkg, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.json'], { cwd: pkg, stdio: 'inherit' })
try {
  execFileSync('git', ['diff', '--exit-code', '--', 'lib'], { cwd: pkg, stdio: 'inherit' })
} catch {
  console.error('lib/ is stale: run `npm run build` and commit lib/ with the source change')
  process.exit(1)
}
