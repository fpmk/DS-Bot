// The browser contribution is hand-written plain JS, so build-free: check it parses and
// still is the module-loader artifact DSH expects, without executing it.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import vm from 'node:vm'

const pkg = resolve(import.meta.dirname, '..')
const source = readFileSync(resolve(pkg, 'client.js'), 'utf8')
new vm.Script(source, { filename: 'client.js' })
if (!source.includes('__ModuleLoader__.load')) {
  console.error("client.js must register through window.__ModuleLoader__.load")
  process.exit(1)
}
if (!source.includes("id: 'agent-intelligence-engine'")) {
  console.error('client.js must declare the package id')
  process.exit(1)
}
console.log('client.js is a valid module-loader artifact')
