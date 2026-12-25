export const downloadsURL = 'https://developer.apple.com/services-account/QH65B2/downloadws/listDownloads.action'

export class Session {
  #cookies

  constructor(cookies = []) {
    this.#cookies = cookies
  }

  static parse(secret) {
    return new Session(JSON.parse(Buffer.from(secret, 'base64url')))
  }

  serialize(url) {
    return Buffer.from(JSON.stringify(this.#matching(url))).toString('base64url')
  }

  cookieHeader(url) {
    return this.#matching(url).map(({ name, value }) => `${name}=${value}`).join('; ')
  }

  async fetch(url, { headers, ...init } = {}) {
    const response = await fetch(url, {
      redirect: 'manual',
      ...init,
      headers: { ...headers, Cookie: this.cookieHeader(url) },
    })
    for (const header of response.headers.getSetCookie()) this.#store(url, header)
    return response
  }

  // The endpoint authorizes the session for download.developer.apple.com with the ADCDownloadAuth
  // cookie, and reports a missing sign-in as HTTP 200 with a nonzero resultCode.
  async authorizeDownloads() {
    const response = await this.fetch(downloadsURL, { method: 'POST' })
    const result = response.ok ? await response.json() : { resultCode: response.status, resultString: response.statusText }
    if (result.resultCode !== 0) throw new Error(`Apple refused the session: ${result.userString ?? result.resultString} (${result.resultCode})`)
  }

  #matching(url) {
    const { hostname } = new URL(url)
    return this.#cookies.filter(({ domain }) => hostname === domain || domain.startsWith('.') && `.${hostname}`.endsWith(domain))
  }

  #store(url, header) {
    const [pair, ...attributes] = header.split(';').map((part) => part.trim())
    const separator = pair.indexOf('=')
    const name = pair.slice(0, separator)
    const value = pair.slice(separator + 1)
    const domain = attributes.find((attribute) => /^domain=/i.test(attribute))?.slice('domain='.length)
    const cookie = { name, value, domain: domain ? `.${domain.replace(/^\./, '')}` : new URL(url).hostname }
    this.#cookies = this.#cookies.filter((other) => other.name !== name || other.domain !== cookie.domain)
    if (value && !attributes.some((attribute) => /^max-age=0$/i.test(attribute))) this.#cookies.push(cookie)
  }
}
