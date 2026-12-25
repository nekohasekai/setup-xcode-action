import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readdirSync } from 'node:fs'

const wanted = process.env.VERSION
const arch = process.arch === 'x64' ? 'x86_64' : process.arch
const macOS = execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()

const compareVersions = (a, b) => a.localeCompare(b, 'en', { numeric: true })

const response = await fetch('https://xcodereleases.com/data.json')
if (!response.ok) throw new Error(`xcodereleases.com: HTTP ${response.status}`)

const [xcode] = (await response.json())
  .filter(({ version, links, requires }) =>
    links?.download
    && (links.download.architectures?.includes(arch) ?? true)
    && compareVersions(requires, macOS) <= 0
    && (version.build === wanted
      || version.release.release && (wanted === 'latest' || `${version.number}.`.startsWith(`${wanted}.`))))
  .sort((a, b) =>
    compareVersions(b.version.number, a.version.number)
    || (a.links.download.size ?? 0) - (b.links.download.size ?? 0))
if (!xcode) throw new Error(`no Xcode ${wanted} for macOS ${macOS} (${arch})`)

const { number, build } = xcode.version
const installed = readdirSync('/Applications', { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name.startsWith('Xcode') && entry.name.endsWith('.app'))
  .map((entry) => `/Applications/${entry.name}`)
  .find((path) => existsSync(`${path}/Contents/version.plist`)
    && execFileSync('plutil', ['-extract', 'ProductBuildVersion', 'raw', `${path}/Contents/version.plist`], { encoding: 'utf8' }).trim() === build)

const outputs = {
  version: number,
  build,
  path: installed ?? `/Applications/Xcode_${number}_${build}.app`,
  installed: installed !== undefined,
  url: xcode.links.download.url,
}
console.log(outputs)
appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(outputs).map(([name, value]) => `${name}=${value}\n`).join(''))
