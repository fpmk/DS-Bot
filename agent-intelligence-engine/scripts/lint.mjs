// Lint with the oxlint the repository already installs: the engine keeps no copy of
// its own. Candidates mirror ds-bot/scripts/lint.mjs so both packages agree.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const pkg = resolve(import.meta.dirname, '..')
const repo = resolve(pkg, '..')
const candidates = [
  join(pkg, 'node_modules', 'oxlint', 'bin', 'oxlint'),
  process.env.DSH_HARNESS,
  join(repo, 'ds-bot', 'dev', 'harness', 'node_modules', 'oxlint', 'bin', 'oxlint'),
  join(repo, 'deepseek-harness', 'node_modules', 'oxlint', 'bin', 'oxlint'),
  join(dirname(repo), 'deepseek-harness', 'node_modules', 'oxlint', 'bin', 'oxlint'),
].filter(Boolean)

const bin = candidates.find(candidate => existsSync(candidate))
if (!bin) {
  console.error('lint: no oxlint found; run `npm ci` here or `npm run harness` in ds-bot/')
  process.exit(2)
}
const result = spawnSync(process.execPath, [bin, 'src', 'test', ...process.argv.slice(2)], { cwd: pkg, stdio: 'inherit' })
if (result.error) console.error(`lint: ${result.error.message}`)
process.exit(result.status ?? 1)
