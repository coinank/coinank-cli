/**
 * CoinAnk ProChart Local Loopback Workspace Bridge (127.0.0.1 ONLY)
 *
 * Allows an opt-in open ProChart Web / Electron Desktop tab to connect over
 * Server-Sent Events (SSE) + HTTP POST result callbacks so MCP Layer 2 tools
 * can inspect and control the live chart workspace.
 *
 * Security guarantees:
 * - Strictly binds to 127.0.0.1 (never 0.0.0.0 or LAN interfaces)
 * - Validates Origin against an explicit localhost / CoinAnk / Desktop allowlist
 * - Supports optional per-session or static shared auth token (timing-safe check)
 * - Enforces a strict command allowlist (20 prochart_* commands only)
 */

import http from 'node:http'
import crypto from 'node:crypto'

export const DEFAULT_BRIDGE_PORT = 17891
export const BRIDGE_HOST = '127.0.0.1'
export const DEFAULT_COMMAND_TIMEOUT_MS = 10_000
export const DEFAULT_MAX_CLIENTS = 16
const DELEGATED_DAEMON_SERVICE = 'coinank-desktop-mcp-bridge'
const DELEGATED_PROBE_TIMEOUT_MS = 2_000
export const MAX_BODY_BYTES = 512 * 1024
const OVERSIZED_DRAIN_TIMEOUT_MS = 2_000
const MAX_META_JSON_BYTES = 2048

const FORBIDDEN_FETCH_DESTS = Object.freeze(new Set([
  'document',
  'iframe',
  'frame',
  'embed',
  'object',
  'image',
  'script',
  'style',
  'audio',
  'video',
  'font',
  'manifest',
  'paintworklet',
  'report',
  'serviceworker',
  'sharedworker',
  'worker',
]))

const BROWSER_UA_RE = /\b(?:Mozilla|Chrome|Safari|Firefox|Edg|AppleWebKit|Electron)\b/i

const ALLOWED_META_STRING_LIMITS = Object.freeze({
  title: 120,
  origin: 160,
  layoutName: 80,
  symbol: 40,
  exchange: 40,
  interval: 16,
  productType: 16,
  url: 240,
})

export const ALLOWED_BRIDGE_COMMANDS = Object.freeze(new Set([
  'prochart_get_workspace_state',
  'prochart_navigate',
  'prochart_manage_indicators',
  'prochart_add_drawing',
  'prochart_apply_script',
  'prochart_create_alert_draft',
  'prochart_manage_derived_overlay',
  'prochart_set_chart_style',
  'prochart_open_script_screener',
  'prochart_get_dom_signals',
  'prochart_open_options_suite',
  'prochart_open_hl_domino',
  'prochart_set_grid_layout',
  'prochart_open_community_plaza',
  'prochart_get_data_window',
  'prochart_open_funding_matrix',
  'prochart_set_orderflow_layers',
  'prochart_get_order_walls',
  'prochart_control_replay',
  'prochart_capture_chart_snapshot',
]))

const ALLOWED_ORIGIN_PATTERNS = [
  /^https?:\/\/127\.0\.0\.1(?::\d+)?$/i,
  /^https?:\/\/localhost(?::\d+)?$/i,
  /^https?:\/\/\[::1\](?::\d+)?$/i,
  /^https:\/\/(?:[a-z0-9-]+\.)*coinank\.com(?::\d+)?$/i,
  /^app:\/\/coinank$/i,
  /^file:\/\/$/i,
]

const ALLOWED_HOST_PATTERN = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i

export function isAllowedBridgeHost(host) {
  if (!host || typeof host !== 'string') return false
  return ALLOWED_HOST_PATTERN.test(host.trim())
}

export function isAllowedBridgeOrigin(origin) {
  if (!origin) return true // Further guarded by isAllowedBridgeFetchContext()
  const value = String(origin).trim()
  if (value === 'null') return false
  return ALLOWED_ORIGIN_PATTERNS.some((re) => re.test(value))
}

/**
 * Defense-in-depth guard against cross-site browser hijack vectors such as
 * `<iframe src="http://127.0.0.1:17891/events">` or `<img src="...">` where
 * browsers omit the `Origin` header on cross-site GET requests.
 */
export function isAllowedBridgeFetchContext(req, { authenticated = false, isSse = false } = {}) {
  const headers = req?.headers || {}
  const origin = String(headers.origin || '').trim()
  const secFetchSite = String(headers['sec-fetch-site'] || '').trim().toLowerCase()
  const secFetchMode = String(headers['sec-fetch-mode'] || '').trim().toLowerCase()
  const secFetchDest = String(headers['sec-fetch-dest'] || '').trim().toLowerCase()
  const userAgent = String(headers['user-agent'] || '')
  const accept = String(headers.accept || '').toLowerCase()

  // Never allow browser navigation / embedded document / subresource tags to attach to bridge RPC endpoints
  if (secFetchMode === 'navigate' || secFetchMode === 'no-cors') {
    return { allowed: false, reason: 'Navigation or no-cors browser requests are not allowed on CoinAnk MCP bridge' }
  }
  if (secFetchDest && FORBIDDEN_FETCH_DESTS.has(secFetchDest)) {
    return { allowed: false, reason: `Sec-Fetch-Dest "${secFetchDest}" is not allowed on CoinAnk MCP bridge` }
  }

  if (origin) {
    return isAllowedBridgeOrigin(origin)
      ? { allowed: true }
      : { allowed: false, reason: 'Origin not allowed by CoinAnk MCP bridge' }
  }

  // Origin is absent: reject cross-site / same-site / none fetch metadata unless authenticated
  if (secFetchSite && secFetchSite !== 'same-origin' && !authenticated) {
    return {
      allowed: false,
      reason: `Unauthenticated request without Origin and Sec-Fetch-Site="${secFetchSite}" is rejected`,
    }
  }

  // Reject browser-like User-Agent requests that omit Origin when unauthenticated
  if (!authenticated && BROWSER_UA_RE.test(userAgent)) {
    return {
      allowed: false,
      reason: 'Unauthenticated browser request missing Origin header is rejected',
    }
  }

  // Unauthenticated SSE connections without Origin must explicitly negotiate text/event-stream
  if (isSse && !authenticated && !accept.includes('text/event-stream')) {
    return {
      allowed: false,
      reason: 'Unauthenticated SSE request missing Origin and Accept: text/event-stream is rejected',
    }
  }

  return { allowed: true }
}

export function sanitizeClientMeta(rawMeta, prevMeta = {}) {
  const next = {}
  const source = prevMeta && typeof prevMeta === 'object' ? prevMeta : {}
  for (const [key, maxLen] of Object.entries(ALLOWED_META_STRING_LIMITS)) {
    if (typeof source[key] === 'string') next[key] = source[key].slice(0, maxLen)
  }
  if (Number.isInteger(source.gridSize) && source.gridSize >= 1 && source.gridSize <= 16) {
    next.gridSize = source.gridSize
  }

  if (rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)) {
    for (const [key, maxLen] of Object.entries(ALLOWED_META_STRING_LIMITS)) {
      if (rawMeta[key] !== undefined && rawMeta[key] !== null) {
        next[key] = String(rawMeta[key]).slice(0, maxLen)
      }
    }
    if (rawMeta.gridSize !== undefined && rawMeta.gridSize !== null) {
      const gs = Math.trunc(Number(rawMeta.gridSize))
      if (Number.isFinite(gs) && gs >= 1 && gs <= 16) next.gridSize = gs
    }
  }

  if (Buffer.byteLength(JSON.stringify(next), 'utf8') > MAX_META_JSON_BYTES) {
    return {
      title: String(next.title || '').slice(0, 120),
      origin: String(next.origin || '').slice(0, 160),
    }
  }
  return next
}

function safeTokenEquals(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8')
  const bufB = Buffer.from(String(b || ''), 'utf8')
  if (bufA.length === 0 || bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

// Closing the socket while the client is still sending makes it see EPIPE / ECONNRESET instead of the 413.
// Discard the rest of the body first; the time limit stops a client that never finishes.
function drainOversizedBody(req) {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(finish, OVERSIZED_DRAIN_TIMEOUT_MS)
    timer.unref?.()
    req.once('end', finish)
    req.once('close', finish)
    req.on('error', finish)
    req.resume()
  })
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    const onData = (chunk) => {
      total += chunk.length
      if (total > maxBytes) {
        req.off('data', onData)
        req.pause()
        const err = new Error(`Request body too large (limit ${Math.floor(maxBytes / 1024)} KB)`)
        err.statusCode = 413
        err.code = 'PAYLOAD_TOO_LARGE'
        reject(err)
        return
      }
      chunks.push(chunk)
    }
    req.on('data', onData)
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (!text) return resolve({})
      try {
        resolve(JSON.parse(text))
      } catch (err) {
        reject(new Error(`Invalid JSON body: ${err.message}`))
      }
    })
    req.on('error', reject)
  })
}

export class WorkspaceBridge {
  constructor({
    port = process.env.COINANK_MCP_BRIDGE_PORT != null
      ? Number(process.env.COINANK_MCP_BRIDGE_PORT)
      : DEFAULT_BRIDGE_PORT,
    authToken,
    token,
    requireToken = Boolean(process.env.COINANK_MCP_BRIDGE_TOKEN),
    commandTimeoutMs = DEFAULT_COMMAND_TIMEOUT_MS,
    maxClients = DEFAULT_MAX_CLIENTS,
    onDebug = null,
  } = {}) {
    this.requestedPort = Number.isInteger(port) && port >= 0 && port <= 65535 ? port : DEFAULT_BRIDGE_PORT
    this.port = this.requestedPort
    this.host = BRIDGE_HOST
    const resolvedToken = authToken !== undefined
      ? authToken
      : (token !== undefined ? token : (process.env.COINANK_MCP_BRIDGE_TOKEN || ''))
    this.authToken = String(resolvedToken || (requireToken ? crypto.randomBytes(16).toString('hex') : ''))
    this.requireToken = Boolean(requireToken || this.authToken)
    this.commandTimeoutMs = Math.max(500, Math.min(30_000, Number(commandTimeoutMs) || DEFAULT_COMMAND_TIMEOUT_MS))
    this.maxClients = Math.max(1, Math.min(64, Math.trunc(Number(maxClients)) || DEFAULT_MAX_CLIENTS))
    this.onDebug = typeof onDebug === 'function' ? onDebug : null

    this._server = null
    this._status = 'stopped' // 'stopped' | 'listening' | 'delegated' | 'port_in_use' | 'error'
    this._statusError = null
    this._delegatedBaseUrl = ''
    this._delegatedTo = null
    this._clients = new Map() // clientId -> { id, res, connectedAt, lastSeenAt, meta, keepaliveTimer }
    this._pending = new Map() // requestId -> { resolve, reject, timer, clientId, command }
  }

  _debug(...args) {
    if (this.onDebug) {
      try { this.onDebug(...args) } catch (_) {}
    }
  }

  _httpJsonRequest({ method = 'GET', path = '/', port = this.port, headers = {}, body = null, timeoutMs = DELEGATED_PROBE_TIMEOUT_MS }) {
    return new Promise((resolve, reject) => {
      let settled = false
      const finish = (err, val) => {
        if (settled) return
        settled = true
        if (err) reject(err)
        else resolve(val)
      }
      const reqHeaders = { ...headers }
      let payload = null
      if (body != null) {
        payload = typeof body === 'string' ? body : JSON.stringify(body)
        if (!reqHeaders['Content-Type']) {
          reqHeaders['Content-Type'] = 'application/json'
        }
        reqHeaders['Content-Length'] = Buffer.byteLength(payload, 'utf8')
      }
      const req = http.request(
        {
          hostname: BRIDGE_HOST,
          port,
          path,
          method,
          headers: reqHeaders,
        },
        (res) => {
          const chunks = []
          let total = 0
          res.on('data', (chunk) => {
            total += chunk.length
            if (total > 4 * 1024 * 1024) {
              const err = new Error('Delegated bridge response exceeded size limit')
              err.code = 'BRIDGE_UNAVAILABLE'
              req.destroy(err)
              return
            }
            chunks.push(chunk)
          })
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8')
            let json = null
            try { json = text ? JSON.parse(text) : null } catch (_) {}
            finish(null, { status: res.statusCode || 0, headers: res.headers, text, json })
          })
          res.on('error', (err) => finish(err))
        },
      )
      req.setTimeout(timeoutMs, () => {
        const timeoutErr = new Error(`Delegated bridge request ${method} ${path} timed out after ${timeoutMs}ms`)
        timeoutErr.code = 'BRIDGE_TIMEOUT'
        req.destroy(timeoutErr)
      })
      req.on('error', (err) => finish(err))
      if (payload != null) req.write(payload)
      req.end()
    })
  }

  async _probeDelegatedDaemon(port) {
    if (!Number.isInteger(port) || port <= 0) return false
    try {
      const res = await this._httpJsonRequest({
        method: 'GET',
        path: '/health',
        port,
        timeoutMs: DELEGATED_PROBE_TIMEOUT_MS,
      })
      return res.status === 200 && res.json?.ok === true && res.json?.service === DELEGATED_DAEMON_SERVICE
    } catch (_) {
      return false
    }
  }

  getStatus() {
    const clients = []
    for (const c of this._clients.values()) {
      clients.push({
        clientId: c.id,
        connectedAt: c.connectedAt,
        lastSeenAt: c.lastSeenAt,
        meta: c.meta,
      })
    }
    return {
      status: this._status,
      host: this.host,
      port: this.port,
      requireToken: this.requireToken,
      connectedClients: clients.length,
      clientsCount: clients.length,
      clients,
      ...(this._delegatedTo ? { delegatedTo: this._delegatedTo } : {}),
      ...(this._statusError ? { error: this._statusError } : {}),
    }
  }

  async getStatusAsync() {
    const base = this.getStatus()
    if (this._status !== 'delegated' || !this._delegatedBaseUrl) {
      return base
    }
    const delegatedTo = this._delegatedTo || DELEGATED_DAEMON_SERVICE
    try {
      const headers = this.authToken ? { 'X-CoinAnk-MCP-Token': this.authToken } : {}
      const res = await this._httpJsonRequest({
        method: 'GET',
        path: '/clients',
        port: this.port,
        headers,
        timeoutMs: DELEGATED_PROBE_TIMEOUT_MS,
      })
      if (res.status === 200 && res.json && res.json.ok !== false) {
        const clients = Array.isArray(res.json.clients) ? res.json.clients : []
        const clientsCount = Number.isInteger(res.json.clientsCount) ? res.json.clientsCount : clients.length
        return {
          status: 'delegated',
          host: this.host,
          port: this.port,
          requireToken: this.requireToken,
          connectedClients: clientsCount,
          clientsCount,
          clients,
          delegatedTo,
        }
      }
      const errMsg = res.json?.error || `HTTP ${res.status}`
      return {
        status: 'delegated',
        host: this.host,
        port: this.port,
        requireToken: this.requireToken,
        connectedClients: 0,
        clientsCount: 0,
        clients: [],
        delegatedTo,
        error: res.status === 401 || res.status === 403 ? `BRIDGE_AUTH_FAILED: ${errMsg}` : errMsg,
      }
    } catch (err) {
      return {
        status: 'delegated',
        host: this.host,
        port: this.port,
        requireToken: this.requireToken,
        connectedClients: 0,
        clientsCount: 0,
        clients: [],
        delegatedTo,
        error: err?.message || String(err),
      }
    }
  }

  async start() {
    if (this._server || this._status === 'delegated') return this.getStatus()
    this._delegatedBaseUrl = ''
    this._delegatedTo = null
    const srv = http.createServer((req, res) => {
      void this._handleHttp(req, res)
    })
    this._server = srv

    return await new Promise((resolve) => {
      const onError = (err) => {
        this._server = null
        try { srv.close() } catch (_) {}

        if (err?.code === 'EADDRINUSE' && this.requestedPort > 0) {
          void this._probeDelegatedDaemon(this.requestedPort).then((isDesktopDaemon) => {
            if (isDesktopDaemon) {
              this.port = this.requestedPort
              this._status = 'delegated'
              this._statusError = null
              this._delegatedBaseUrl = `http://${BRIDGE_HOST}:${this.requestedPort}`
              this._delegatedTo = DELEGATED_DAEMON_SERVICE
              this._debug(`bridge delegated to ${this._delegatedTo} at ${this._delegatedBaseUrl}`)
            } else {
              this._statusError = err?.message || String(err)
              this._status = 'port_in_use'
              this._delegatedBaseUrl = ''
              this._delegatedTo = null
              this._debug('bridge start warning:', this._status, this._statusError)
            }
            resolve(this.getStatus())
          })
          return
        }

        this._statusError = err?.message || String(err)
        this._status = err?.code === 'EADDRINUSE' ? 'port_in_use' : 'error'
        this._delegatedBaseUrl = ''
        this._delegatedTo = null
        this._debug('bridge start warning:', this._status, this._statusError)
        resolve(this.getStatus())
      }

      srv.once('error', onError)
      srv.listen(this.requestedPort, BRIDGE_HOST, () => {
        srv.off('error', onError)
        const addr = srv.address()
        if (addr && typeof addr === 'object') {
          this.port = addr.port
        }
        this._status = 'listening'
        this._statusError = null
        this._delegatedBaseUrl = ''
        this._delegatedTo = null
        this._debug(`bridge listening on http://${this.host}:${this.port}`)
        resolve(this.getStatus())
      })
    })
  }

  async stop() {
    for (const [reqId, entry] of this._pending.entries()) {
      clearTimeout(entry.timer)
      entry.reject(new Error('Workspace bridge stopped'))
      this._pending.delete(reqId)
    }
    for (const client of this._clients.values()) {
      clearInterval(client.keepaliveTimer)
      try { client.res.end() } catch (_) {}
    }
    this._clients.clear()
    this._status = 'stopped'
    this._delegatedBaseUrl = ''
    this._delegatedTo = null

    if (!this._server) return
    const srv = this._server
    this._server = null
    await new Promise((resolve) => {
      try { srv.close(() => resolve()) } catch (_) { resolve() }
    })
  }

  _applyCorsHeaders(req, res) {
    const origin = req.headers.origin
    if (origin && isAllowedBridgeOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin, Access-Control-Request-Private-Network')
      if (String(req.headers['access-control-request-private-network'] || '').trim().toLowerCase() === 'true') {
        res.setHeader('Access-Control-Allow-Private-Network', 'true')
      }
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CoinAnk-MCP-Token')
    res.setHeader('Cache-Control', 'no-store')
  }

  _checkAuth(req, urlObj) {
    if (!this.requireToken) return true
    const headerToken = req.headers['x-coinank-mcp-token']
    const queryToken = urlObj.searchParams.get('token')
    const supplied = typeof headerToken === 'string' && headerToken ? headerToken : queryToken
    return safeTokenEquals(supplied, this.authToken)
  }

  _sendJson(res, statusCode, body) {
    res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(body))
  }

  async _sendBodyError(req, res, err) {
    if (err?.statusCode !== 413) {
      this._sendJson(res, 400, { ok: false, error: err.message })
      return
    }
    await drainOversizedBody(req)
    if (res.destroyed || res.writableEnded) return
    res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8', Connection: 'close' })
    res.end(JSON.stringify({ ok: false, code: err.code, error: err.message }), () => {
      try { req.socket?.destroy() } catch (_) {}
    })
  }

  async _handleHttp(req, res) {
    if (!isAllowedBridgeHost(req.headers.host)) {
      this._sendJson(res, 403, { ok: false, error: 'Host header not allowed by CoinAnk MCP bridge (loopback only)' })
      return
    }

    const origin = req.headers.origin
    if (!isAllowedBridgeOrigin(origin)) {
      this._sendJson(res, 403, { ok: false, error: 'Origin not allowed by CoinAnk MCP bridge' })
      return
    }

    this._applyCorsHeaders(req, res)

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    let urlObj
    try {
      urlObj = new URL(req.url || '/', `http://${this.host}:${this.port}`)
    } catch (_) {
      this._sendJson(res, 400, { ok: false, error: 'Invalid URL' })
      return
    }

    // Public local health check (never leaks token; still enforces fetch-context anti-probe guard)
    if (req.method === 'GET' && urlObj.pathname === '/health') {
      const healthFetchCtx = isAllowedBridgeFetchContext(req, { authenticated: false, isSse: false })
      if (!healthFetchCtx.allowed) {
        this._sendJson(res, 403, { ok: false, error: healthFetchCtx.reason || 'Request rejected by CoinAnk MCP bridge' })
        return
      }
      this._sendJson(res, 200, {
        ok: true,
        bridge: 'coinank-prochart-mcp',
        protocol: 'sse-rpc-v1',
        clients: this._clients.size,
        requireToken: this.requireToken,
      })
      return
    }

    if (!this._checkAuth(req, urlObj)) {
      this._sendJson(res, 401, { ok: false, error: 'Unauthorized: invalid or missing MCP bridge token' })
      return
    }

    const authenticated = Boolean(this.requireToken)
    const isSse = req.method === 'GET' && urlObj.pathname === '/events'
    const fetchCtx = isAllowedBridgeFetchContext(req, { authenticated, isSse })
    if (!fetchCtx.allowed) {
      this._sendJson(res, 403, { ok: false, error: fetchCtx.reason || 'Request rejected by CoinAnk MCP bridge' })
      return
    }

    if (isSse) {
      this._handleSseConnect(req, res, urlObj)
      return
    }

    if (req.method === 'POST' && urlObj.pathname === '/result') {
      await this._handleCommandResult(req, res)
      return
    }

    if (req.method === 'POST' && urlObj.pathname === '/state') {
      await this._handleClientStateUpdate(req, res)
      return
    }

    this._sendJson(res, 404, { ok: false, error: 'Not found' })
  }

  _handleSseConnect(req, res, urlObj) {
    const requestedId = String(urlObj.searchParams.get('clientId') || '').trim().slice(0, 80)
    const clientId = requestedId || `prochart_${crypto.randomBytes(6).toString('hex')}`

    // Enforce client connection cap (reconnecting an existing clientId is always allowed)
    const prev = this._clients.get(clientId)
    if (!prev && this._clients.size >= this.maxClients) {
      this._sendJson(res, 429, { ok: false, error: `Maximum connected ProChart clients (${this.maxClients}) reached` })
      return
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })

    const now = Date.now()
    const meta = sanitizeClientMeta({
      title: String(urlObj.searchParams.get('title') || '').slice(0, 120),
      origin: String(req.headers.origin || ''),
    })
    const keepaliveTimer = setInterval(() => {
      try {
        res.write(`event: ping\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`)
      } catch (_) {
        this._dropClient(clientId, res)
      }
    }, 15_000)
    keepaliveTimer.unref?.()

    // Install the new client BEFORE closing `prev.res` so async `req_old.on('close')`
    // sees `this._clients.get(clientId)?.res !== prev.res` and never evicts the new socket.
    this._clients.set(clientId, {
      id: clientId,
      res,
      connectedAt: now,
      lastSeenAt: now,
      meta,
      keepaliveTimer,
    })

    if (prev) {
      clearInterval(prev.keepaliveTimer)
      try { prev.res.end() } catch (_) {}
    }

    res.write(`event: connected\ndata: ${JSON.stringify({ clientId, protocol: 'sse-rpc-v1', ts: now })}\n\n`)
    this._debug('ProChart client connected:', clientId)

    req.on('close', () => {
      this._dropClient(clientId, res)
    })
  }

  _dropClient(clientId, expectedRes = null) {
    const client = this._clients.get(clientId)
    if (!client) return
    if (expectedRes && client.res !== expectedRes) return
    clearInterval(client.keepaliveTimer)
    this._clients.delete(clientId)
    this._debug('ProChart client disconnected:', clientId)

    // Fail any in-flight commands targeting this client
    for (const [reqId, entry] of this._pending.entries()) {
      if (entry.clientId === clientId) {
        clearTimeout(entry.timer)
        this._pending.delete(reqId)
        entry.reject(new Error(`ProChart workspace client (${clientId}) disconnected before replying`))
      }
    }
  }

  async _handleCommandResult(req, res) {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      await this._sendBodyError(req, res, err)
      return
    }

    const requestId = typeof body.requestId === 'string' ? body.requestId : ''
    const pending = this._pending.get(requestId)
    if (!pending) {
      this._sendJson(res, 404, { ok: false, error: 'Unknown or expired requestId' })
      return
    }

    const client = this._clients.get(pending.clientId)
    if (client) client.lastSeenAt = Date.now()

    clearTimeout(pending.timer)
    this._pending.delete(requestId)

    if (body.ok === false || body.error) {
      const err = new Error(typeof body.error === 'string' ? body.error : JSON.stringify(body.error))
      pending.reject(err)
    } else {
      pending.resolve(body.result)
    }

    this._sendJson(res, 200, { ok: true })
  }

  async _handleClientStateUpdate(req, res) {
    let body
    try {
      body = await readJsonBody(req)
    } catch (err) {
      await this._sendBodyError(req, res, err)
      return
    }
    const clientId = typeof body.clientId === 'string' ? body.clientId : ''
    const client = this._clients.get(clientId)
    if (!client) {
      this._sendJson(res, 404, { ok: false, error: 'Client not connected' })
      return
    }
    client.lastSeenAt = Date.now()
    if (body.meta && typeof body.meta === 'object') {
      client.meta = sanitizeClientMeta(body.meta, client.meta)
    }
    this._sendJson(res, 200, { ok: true })
  }

  _selectClient(preferredClientId) {
    if (preferredClientId && this._clients.has(preferredClientId)) {
      return this._clients.get(preferredClientId)
    }
    // Pick the most recently active connected ProChart workspace
    let best = null
    for (const client of this._clients.values()) {
      if (!best || client.lastSeenAt >= best.lastSeenAt) {
        best = client
      }
    }
    return best
  }

  async _sendDelegatedCommand(command, params = {}, { clientId, timeoutMs = this.commandTimeoutMs } = {}) {
    const boundedTimeout = Math.max(500, Math.min(30_000, Number(timeoutMs) || this.commandTimeoutMs))
    const headers = { 'Content-Type': 'application/json' }
    if (this.authToken) {
      headers['X-CoinAnk-MCP-Token'] = this.authToken
    }
    let res
    try {
      res = await this._httpJsonRequest({
        method: 'POST',
        path: '/command',
        port: this.port,
        headers,
        body: {
          command,
          params,
          ...(clientId ? { clientId } : {}),
          timeoutMs: boundedTimeout,
        },
        timeoutMs: boundedTimeout + 2_000,
      })
    } catch (netErr) {
      if (netErr?.code === 'BRIDGE_TIMEOUT') {
        const err = new Error(`ProChart workspace command "${command}" timed out after ${boundedTimeout}ms`)
        err.code = 'BRIDGE_TIMEOUT'
        throw err
      }
      const err = new Error(`Delegated desktop MCP bridge unreachable at ${this._delegatedBaseUrl}: ${netErr?.message || String(netErr)}`)
      err.code = 'BRIDGE_UNAVAILABLE'
      err.hint = 'Ensure CoinAnk Desktop MCP Bridge is running in Desktop Settings or restart the MCP server.'
      throw err
    }

    if (res.status === 401 || res.status === 403) {
      const err = new Error(
        res.json?.error || `Desktop MCP bridge rejected request (HTTP ${res.status}): invalid or missing bridge token`,
      )
      err.code = res.json?.code === 'COMMAND_NOT_ALLOWED' ? 'COMMAND_NOT_ALLOWED' : 'BRIDGE_AUTH_FAILED'
      err.hint = 'Ensure COINANK_MCP_BRIDGE_TOKEN matches the token configured in CoinAnk Desktop Settings.'
      throw err
    }

    if (res.status === 503) {
      const err = new Error(
        res.json?.error || 'No live CoinAnk ProChart workspace is connected to the desktop MCP bridge',
      )
      err.code = 'NO_PROCHART_CLIENT'
      err.hint = `Open CoinAnk ProChart in CoinAnk Desktop (or with ?mcpBridge=1) so it connects to ${this._delegatedBaseUrl}.`
      throw err
    }

    if (res.status === 504) {
      const err = new Error(
        res.json?.error || `ProChart workspace command "${command}" timed out after ${boundedTimeout}ms`,
      )
      err.code = 'BRIDGE_TIMEOUT'
      throw err
    }

    if (res.status !== 200 || !res.json || res.json.ok === false || res.json.error) {
      const msg = typeof res.json?.error === 'string'
        ? res.json.error
        : (res.json?.error ? JSON.stringify(res.json.error) : `Desktop MCP bridge error (HTTP ${res.status})`)
      const err = new Error(msg)
      if (res.json?.code) err.code = res.json.code
      else if (res.status >= 500) err.code = 'BRIDGE_UNAVAILABLE'
      throw err
    }

    return res.json.result
  }

  async sendCommand(command, params = {}, { clientId, timeoutMs = this.commandTimeoutMs } = {}) {
    if (!ALLOWED_BRIDGE_COMMANDS.has(command)) {
      const err = new Error(`Command "${command}" is not in the ProChart MCP bridge allowlist`)
      err.code = 'COMMAND_NOT_ALLOWED'
      throw err
    }

    if (this._status === 'delegated' && this._delegatedBaseUrl) {
      return await this._sendDelegatedCommand(command, params, { clientId, timeoutMs })
    }

    if (this._status !== 'listening') {
      const err = new Error(`ProChart workspace bridge is not listening (status: ${this._status})`)
      err.code = 'BRIDGE_UNAVAILABLE'
      err.hint = 'Check COINANK_MCP_BRIDGE_PORT or close another process using that port.'
      throw err
    }

    const client = this._selectClient(clientId)
    if (!client) {
      const err = new Error('No live CoinAnk ProChart workspace is connected to the local MCP bridge')
      err.code = 'NO_WORKSPACE_CONNECTED'
      err.hint = `Open CoinAnk ProChart with ?mcpBridge=1 (or run localStorage.setItem('coinank_mcp_bridge', '1') and refresh) to connect to http://${this.host}:${this.port}.`
      throw err
    }

    const requestId = `cmd_${crypto.randomBytes(8).toString('hex')}`
    const boundedTimeout = Math.max(500, Math.min(30_000, Number(timeoutMs) || this.commandTimeoutMs))

    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(requestId)
        const timeoutErr = new Error(`ProChart workspace command "${command}" timed out after ${boundedTimeout}ms`)
        timeoutErr.code = 'COMMAND_TIMEOUT'
        reject(timeoutErr)
      }, boundedTimeout)

      this._pending.set(requestId, {
        resolve,
        reject,
        timer,
        clientId: client.id,
        command,
      })

      try {
        const frame = JSON.stringify({ requestId, command, params })
        client.res.write(`event: command\ndata: ${frame}\n\n`)
      } catch (writeErr) {
        clearTimeout(timer)
        this._pending.delete(requestId)
        this._dropClient(client.id, client.res)
        reject(new Error(`Failed to dispatch command to ProChart client: ${writeErr.message}`))
      }
    })
  }
}
