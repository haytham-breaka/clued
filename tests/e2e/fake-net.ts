// A fake internet for /setup's downloads, needing no change to the app: the app's fetch goes through
// Node's own proxy support (NODE_USE_ENV_PROXY=1 and HTTPS_PROXY) to a proxy here, which tunnels only
// the hosts a test names to a local HTTPS server, and refuses every other. That server answers for
// them with a certificate from a CA made for this run (openssl), which the app trusts through
// NODE_EXTRA_CA_CERTS. Every host asked for is logged, so a test can say nothing else was reached.

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer as createHttp } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer as createHttps } from 'node:https'
import { connect } from 'node:net'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'

/** Whether openssl is here to make the CA (else the tests that need it skip). */
export const hasOpenssl = (() => {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

export type Asked = { host: string; path: string; range?: string }
export type Route = (req: IncomingMessage, res: ServerResponse) => void

/** Serves `bytes` as a file that is `size` long: zeros before them, with HTTP ranges (206) only. */
export function rangesOnly(bytes: Buffer, size: number): Route {
  const base = size - bytes.length
  return (req, res) => {
    const m = /^bytes=(\d+)-(\d+)$/.exec(String(req.headers.range ?? ''))
    if (!m) return void res.writeHead(400).end('ranges only')
    const from = Number(m[1])
    const to = Math.min(Number(m[2]), size - 1)
    const out = Buffer.alloc(to - from + 1)
    for (let i = from; i <= to; i++) if (i >= base) out[i - from] = bytes[i - base]!
    res.writeHead(206, { 'Content-Range': `bytes ${from}-${to}/${size}`, 'Content-Length': out.length })
    res.end(out)
  }
}

/** A zip (made with its entries at 0) moved to the end of a file `size` long: its offsets shifted to match. */
export function zipAtEnd(zip: Buffer, size: number): Buffer {
  const shift = size - zip.length
  const z = Buffer.from(zip)
  const end = z.length - 22
  const count = z.readUInt16LE(end + 10)
  const cdAt = z.readUInt32LE(end + 16)
  let p = cdAt
  for (let k = 0; k < count; k++) {
    z.writeUInt32LE(z.readUInt32LE(p + 42) + shift, p + 42)
    p += 46 + z.readUInt16LE(p + 28) + z.readUInt16LE(p + 30) + z.readUInt16LE(p + 32)
  }
  z.writeUInt32LE(cdAt + shift, end + 16)
  return z
}

/**
 * Starts the proxy and the server. `routes`: "host/path" → what answers it (anything else on an
 * allowed host is a 404). Only the routes' hosts are tunnelled. `env()` is what the app needs.
 */
export async function fakeNet(dir: string, routes: Record<string, Route>) {
  const d = join(dir, 'net')
  mkdirSync(d, { recursive: true })
  const hosts = [...new Set(Object.keys(routes).map(k => k.split('/')[0]!))]
  const ssl = (...a: string[]) => execFileSync('openssl', a, { cwd: d, stdio: 'pipe' })
  ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2', '-subj', '/CN=clued e2e throwaway CA')
  writeFileSync(join(d, 'leaf.cnf'), `subjectAltName=${hosts.map(h => `DNS:${h}`).join(',')}\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`)
  ssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', `/CN=${hosts[0]}`)
  ssl('x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'leaf.pem', '-days', '2', '-extfile', 'leaf.cnf')

  const asked: Asked[] = []
  /** Every CONNECT and plain request the proxy got, allowed or not: host:port. */
  const proxied: string[] = []
  const server = createHttps({ key: readFileSync(join(d, 'leaf.key')), cert: readFileSync(join(d, 'leaf.pem')) }, (req, res) => {
    const host = String(req.headers.host ?? '').replace(/:443$/, '')
    asked.push({ host, path: req.url ?? '', ...(req.headers.range ? { range: String(req.headers.range) } : {}) })
    const route = routes[`${host}${req.url}`]
    if (route) route(req, res)
    else res.writeHead(404).end('not here')
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const proxy = createHttp((req, res) => {
    proxied.push(String(req.url))
    res.writeHead(403).end('plain HTTP is refused here')
  })
  proxy.on('connect', (req, sock) => {
    const target = String(req.url)
    proxied.push(target)
    if (!hosts.some(h => target === `${h}:443`)) return void sock.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    const up = connect((server.address() as AddressInfo).port, '127.0.0.1', () => {
      sock.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      up.pipe(sock)
      sock.pipe(up)
    })
    up.on('error', () => sock.destroy())
    sock.on('error', () => up.destroy())
  })
  await new Promise<void>(r => proxy.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
  return {
    asked,
    proxied,
    env: (): Record<string, string> => ({ NODE_USE_ENV_PROXY: '1', HTTPS_PROXY: url, https_proxy: url, HTTP_PROXY: url, http_proxy: url, NO_PROXY: '', no_proxy: '', NODE_EXTRA_CA_CERTS: join(d, 'ca.pem') }),
    close: async () => {
      server.closeAllConnections()
      proxy.closeAllConnections()
      await Promise.all([new Promise(r => server.close(r)), new Promise(r => proxy.close(r))])
    },
  }
}
