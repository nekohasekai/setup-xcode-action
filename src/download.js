import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { Session } from './apple.js'

const { SESSION, URL: url, XCODE: destination, RUNNER_TEMP: temporary } = process.env

if (!SESSION) {
  console.log('::error::This runner does not have the requested Xcode and `session` is empty. See https://github.com/nekohasekai/setup-xcode-action#session')
  process.exit(1)
}

const session = Session.parse(SESSION)
try {
  await session.authorizeDownloads()
} catch (error) {
  console.log(`::error::${error.message}. Sign in again: https://github.com/nekohasekai/setup-xcode-action#session`)
  process.exit(1)
}

const directory = mkdtempSync(`${temporary}/xcode-`)
const archive = `${directory}/Xcode.xip`

console.time('Download')
const status = execFileSync('curl', [
  '--config', '-', '--silent', '--show-error', '--fail', '--retry', '5', '--retry-all-errors', '--continue-at', '-',
  '--output', archive, '--write-out', '%{http_code}', url,
], { input: `header = "Cookie: ${session.cookieHeader(url)}"\n`, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'] })
if (!status.startsWith('2')) throw new Error(`${url}: HTTP ${status}`)
console.timeEnd('Download')
console.log(`${(statSync(archive).size / 2 ** 30).toFixed(2)} GiB`)

console.time('Expand')
execFileSync('xip', ['--expand', archive], { cwd: directory, stdio: 'inherit' })
console.timeEnd('Expand')

renameSync(`${directory}/${readdirSync(directory).find((name) => name.endsWith('.app'))}`, destination)
rmSync(directory, { recursive: true })
