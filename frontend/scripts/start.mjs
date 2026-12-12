// Starts the whole frontend with one command (called by start-frontend.cmd and start-frontend.sh
// at the repository root). Checks Node, installs or updates the dependencies when needed, then runs
// the app (the console, the festival app and the mock backend all run in the browser) and opens it.
//
//   start-frontend [--lan] [--port 5173] [--prod] [--no-open]
//
//   --lan       also reachable from other devices on the network (a phone, to try the festival app)
//   --port N    the port to use (default 5173; the next free one if it is taken)
//   --prod      build the production version and serve that instead of the dev server
//   --no-open   do not open a browser
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const win = process.platform === 'win32'
const args = process.argv.slice(2)
const has = (flag) => args.includes(flag)
const value = (flag, fallback) => {
  const i = args.findIndex((a) => a === flag || a.startsWith(`${flag}=`))
  if (i < 0) return fallback
  return args[i].includes('=') ? args[i].split('=')[1] : (args[i + 1] ?? fallback)
}

if (has('--help') || has('-h')) {
  console.log('Usage: start-frontend [--lan] [--port 5173] [--prod] [--no-open]')
  process.exit(0)
}

const fail = (msg) => {
  console.error(`\n  ${msg}\n`)
  process.exit(1)
}

// 1. Node: Vite needs 20.19+ or 22.12+.
const [major, minor] = process.versions.node.split('.').map(Number)
const nodeOk = major > 22 || (major === 22 && minor >= 12) || (major === 20 && minor >= 19)
if (!nodeOk) fail(`Node ${process.versions.node} is too old. Install Node 22 LTS (or 20.19+) from https://nodejs.org and run this again.`)

const port = String(Number(value('--port', '5173')) || 5173)
const lan = has('--lan')
const prod = has('--prod')
const open = !has('--no-open')

// npm on Windows is npm.cmd, a batch file, which only cmd.exe can start. Every argument here is a
// fixed flag or a number, so nothing needs escaping.
const npmCall = (npmArgs) => (win ? ['cmd.exe', ['/d', '/s', '/c', 'npm', ...npmArgs]] : ['npm', npmArgs])
const npm = (npmArgs) => spawnSync(...npmCall(npmArgs), { cwd: root, stdio: 'inherit' })

// 2. Dependencies: install when missing, or when package-lock.json changed since the last install.
const lock = join(root, 'package-lock.json')
const installed = join(root, 'node_modules', '.package-lock.json')
const stale = !existsSync(installed) || (existsSync(lock) && statSync(lock).mtimeMs > statSync(installed).mtimeMs)
if (stale) {
  console.log('\n  Installing dependencies (first run, or they changed)…\n')
  const r = npm([existsSync(lock) ? 'ci' : 'install', '--no-audit', '--no-fund'])
  if (r.status !== 0) fail('Installing the dependencies failed. Check your internet connection and run this again.')
}

// 3. The app.
const where = () => {
  const ips = Object.values(networkInterfaces())
    .flat()
    .filter((n) => n && n.family === 'IPv4' && !n.internal)
    .map((n) => `http://${n.address}:${port}`)
  return ips.length ? `\n  On your phone (same network): ${ips.join('  or  ')}` : ''
}

let viteArgs
if (prod) {
  console.log('\n  Building the production version…\n')
  const b = npm(['run', 'build'])
  if (b.status !== 0) fail('The build failed; see the errors above.')
  viteArgs = ['run', 'preview', '--', '--port', port]
} else {
  viteArgs = ['run', 'dev', '--', '--port', port]
}
if (lan) viteArgs.push('--host')
if (open) viteArgs.push('--open')

console.log(`\n  Festival Cortex frontend: http://localhost:${port}${lan ? where() : ''}`)
console.log('  Start page, the console and the festival app all run here, on a built-in demo backend.')
console.log('  Press Ctrl+C to stop.\n')

const child = spawn(...npmCall(viteArgs), { cwd: root, stdio: 'inherit' })
const stop = () => child.kill('SIGINT')
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
child.on('exit', (code) => process.exit(code ?? 0))
