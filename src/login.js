#!/usr/bin/env node
import { createHash, pbkdf2Sync, randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { Session, downloadsURL } from './apple.js'

// RFC 5054, 2048-bit group
const N = BigInt('0x'
  + 'AC6BDB41324A9A9BF166DE5E1389582FAF72B6651987EE07FC3192943DB56050A37329CBB4A099ED8193E0757767A13DD52312AB4B03310D'
  + 'CD7F48A9DA04FD50E8083969EDB767B0CF6095179A163AB3661A05FBD5FAAAE82918A9962F0B93B855F97993EC975EEAA80D740ADBF4FF74'
  + '7359D041D5C33EA71D281E446B14773BCA97B43A23FB801676BD207A436C6481F1D2B9078717461A5B9D32E688F87748544523B524B0D57D'
  + '5EA77A2775D2ECFA032CFBDBF52FB3786160279004E57AE6AF874E7303CE53299CCC041C7BC308D82A5698F3A8D0C38271AE35F8E9DBFBB6'
  + '94B5C803D89F7AE435DE236D525F54759B65E372FCD68EF20FA7111F9E4AFF73')
const g = 2n

const sha256 = (...parts) => parts.reduce((hash, part) => hash.update(part), createHash('sha256')).digest()
const toNumber = (bytes) => BigInt(`0x${bytes.toString('hex')}`)
const pad = (number) => Buffer.from(number.toString(16).padStart(512, '0'), 'hex')
const toBytes = (number) => {
  const hex = number.toString(16)
  return Buffer.from(hex.padStart(hex.length + hex.length % 2, '0'), 'hex')
}
const power = (base, exponent) => {
  let result = 1n
  for (base %= N; exponent > 0n; exponent >>= 1n, base = base * base % N) {
    if (exponent & 1n) result = result * base % N
  }
  return result
}

// Apple counts the leading zero bits of the whole stamp, which has an empty extension, no random
// field and a decimal counter (XcodesLoginKit 2ef7f39, Hashcash.swift).
const mintHashcash = (bits, challenge) => {
  const date = new Date().toISOString().replace(/\D/g, '').slice(2, 14)
  for (let counter = 0; ; counter++) {
    const stamp = `1:${bits}:${date}:${challenge}::${counter}`
    if (createHash('sha1').update(stamp).digest().readUInt32BE() >>> (32 - bits) === 0) return stamp
  }
}

let hidden = false
const prompt = createInterface({
  input: process.stdin,
  output: new Writable({
    write(chunk, _, done) {
      if (!hidden) process.stderr.write(chunk)
      done()
    },
  }),
  terminal: process.stdin.isTTY,
})
const ask = async (question, secret = false) => {
  process.stderr.write(question)
  hidden = secret
  const answer = await prompt.question('')
  hidden = false
  if (secret) process.stderr.write('\n')
  return answer.trim()
}

const auth = 'https://idmsa.apple.com/appleauth/auth'
const session = new Session()

const signIn = async () => {
  const accountName = await ask('Apple ID: ')
  const password = await ask('Password: ', true)

  const signOut = await fetch('https://appstoreconnect.apple.com/logout', { method: 'HEAD', redirect: 'manual' })
  const headers = {
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    'X-Apple-Widget-Key': new URL(signOut.headers.get('Location')).searchParams.get('widgetKey'),
  }
  const send = async (method, path, body, extraHeaders) => {
    const response = await session.fetch(`${auth}${path}`, {
      method,
      headers: { ...headers, ...extraHeaders },
      body: body && JSON.stringify(body),
    })
    const text = await response.text()
    return { status: response.status, headers: response.headers, body: text.startsWith('{') ? JSON.parse(text) : {} }
  }
  const failure = ({ status, body }) =>
    new Error((body.serviceErrors ?? body.service_errors)?.map(({ message }) => message).join(' ') || `Apple answered HTTP ${status}`)

  const challenge = await send('GET', `/signin?widgetKey=${headers['X-Apple-Widget-Key']}`)
  const hashcash = mintHashcash(Number(challenge.headers.get('X-Apple-HC-Bits')), challenge.headers.get('X-Apple-HC-Challenge'))

  const a = toNumber(randomBytes(32))
  const A = power(g, a)
  const init = await send('POST', '/signin/init', {
    a: toBytes(A).toString('base64'),
    accountName,
    protocols: ['s2k', 's2k_fo'],
  })
  if (init.status !== 200) throw failure(init)

  const salt = Buffer.from(init.body.salt, 'base64')
  const B = toNumber(Buffer.from(init.body.b, 'base64'))
  const digest = sha256(password)
  const key = pbkdf2Sync(init.body.protocol === 's2k_fo' ? digest.toString('hex') : digest, salt, init.body.iteration, 32, 'sha256')
  const x = toNumber(sha256(salt, sha256(':', key)))
  const u = toNumber(sha256(pad(A), pad(B)))
  const k = toNumber(sha256(pad(N), pad(g)))
  const S = power(B + N * k - k * power(g, x), a + u * x)
  const K = sha256(toBytes(S))
  const hashN = sha256(pad(N))
  const hashG = sha256(pad(g))
  const m1 = sha256(hashN.map((byte, index) => byte ^ hashG[index]), sha256(accountName), salt, toBytes(A), toBytes(B), K)
  const m2 = sha256(toBytes(A), m1, K)

  const complete = await send('POST', '/signin/complete?isRememberMeEnabled=false', {
    accountName,
    c: init.body.c,
    m1: m1.toString('base64'),
    m2: m2.toString('base64'),
    rememberMe: false,
  }, { 'X-Apple-HC': hashcash })
  if (complete.status === 200) return
  if (complete.status !== 409) throw failure(complete)

  headers['X-Apple-ID-Session-Id'] = complete.headers.get('X-Apple-ID-Session-Id')
  headers.scnt = complete.headers.get('scnt')
  const { body: { trustedPhoneNumbers = [], noTrustedDevices, fsaChallenge } } = await send('GET', '')
  if (fsaChallenge) throw new Error('Accounts with security keys are not supported')

  let phoneNumber = noTrustedDevices ? trustedPhoneNumbers[0] : undefined
  if (noTrustedDevices && trustedPhoneNumbers.length > 1) phoneNumber = await requestSMS(send, trustedPhoneNumbers)
  for (;;) {
    const code = await ask(phoneNumber
      ? `Code sent to ${phoneNumber.numberWithDialCode}: `
      : 'Code shown on your trusted devices, or "sms": ')
    if (code === 'sms') {
      phoneNumber = await requestSMS(send, trustedPhoneNumbers)
      continue
    }
    const verified = await send('POST', `/verify/${phoneNumber ? 'phone' : 'trusteddevice'}/securitycode`, {
      securityCode: { code },
      ...phoneNumber && { phoneNumber: { id: phoneNumber.id }, mode: 'sms' },
    })
    if (verified.status < 300) break
    process.stderr.write(`${failure(verified).message}\n`)
  }
  const trusted = await send('GET', '/2sv/trust')
  if (trusted.status >= 300) throw failure(trusted)
}

const requestSMS = async (send, phoneNumbers) => {
  let phoneNumber = phoneNumbers[0]
  if (phoneNumbers.length > 1) {
    phoneNumbers.forEach(({ numberWithDialCode }, index) => process.stderr.write(`${index + 1}. ${numberWithDialCode}\n`))
    phoneNumber = phoneNumbers[Number(await ask('Send the code to: ')) - 1]
  }
  await send('PUT', '/verify/phone', { phoneNumber: { id: phoneNumber.id }, mode: 'sms' })
  return phoneNumber
}

try {
  await signIn()
  const secret = session.serialize(downloadsURL)
  await session.authorizeDownloads()
  process.stdout.write(`${secret}${process.stdout.isTTY ? '\n' : ''}`)
} catch (error) {
  process.stderr.write(`${error.message}\n`)
  process.exitCode = 1
} finally {
  prompt.close()
}
