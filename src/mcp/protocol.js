/**
 * CoinAnk ProChart MCP — JSON-RPC 2.0 stdio transport & MCP server core
 *
 * Pure Node 20+ ESM, zero external dependencies.
 * Supports newline-delimited JSON (MCP stdio spec) as well as Content-Length
 * framed messages for broad client compatibility.
 */

import { readFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))

export const SERVER_INFO = Object.freeze({
  name: 'coinank-prochart-mcp',
  version,
})

export const SUPPORTED_PROTOCOL_VERSIONS = Object.freeze([
  '2025-03-26',
  '2024-11-05',
])

const JSONRPC_VERSION = '2.0'
export const MAX_STDIN_BUFFER_BYTES = 4 * 1024 * 1024 // 4 MiB cap to prevent stdin OOM
const HEADER_LINE_RE = /^[A-Za-z][A-Za-z0-9-]*\s*:/

export const RPC_ERROR = Object.freeze({
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
})

function formatError(code, message, data) {
  const err = { code, message: String(message || 'Error') }
  if (data !== undefined) err.data = data
  return err
}

export class McpServer {
  constructor({
    serverInfo = SERVER_INFO,
    instructions = '',
    tools = [],
    resources = [],
    prompts = [],
    maxBufferBytes = MAX_STDIN_BUFFER_BYTES,
    onDebug = null,
  } = {}) {
    this.serverInfo = serverInfo
    this.instructions = instructions
    this.tools = new Map()
    this.resources = new Map()
    this.prompts = new Map()
    this.maxBufferBytes = Math.max(4096, Math.min(64 * 1024 * 1024, Math.trunc(Number(maxBufferBytes)) || MAX_STDIN_BUFFER_BYTES))
    this.onDebug = typeof onDebug === 'function' ? onDebug : null
    this.initialized = false
    this.protocolVersion = SUPPORTED_PROTOCOL_VERSIONS[0]
    this._framingMode = 'ndjson' // 'ndjson' | 'content-length'
    this._buffer = Buffer.alloc(0)
    this._stdout = null
    this._stdin = null
    this._closed = false

    for (const tool of tools) this.registerTool(tool)
    for (const resource of resources) this.registerResource(resource)
    for (const prompt of prompts) this.registerPrompt(prompt)
  }

  _debug(...args) {
    if (this.onDebug) {
      try { this.onDebug(...args) } catch (_) {}
    }
  }

  registerTool(tool) {
    if (!tool?.name || typeof tool.handler !== 'function') {
      throw new TypeError('Tool must have a name and handler function')
    }
    this.tools.set(tool.name, tool)
  }

  registerResource(resource) {
    if (!resource?.uri || typeof resource.read !== 'function') {
      throw new TypeError('Resource must have a uri and read function')
    }
    this.resources.set(resource.uri, resource)
  }

  registerPrompt(prompt) {
    if (!prompt?.name || typeof prompt.get !== 'function') {
      throw new TypeError('Prompt must have a name and get function')
    }
    this.prompts.set(prompt.name, prompt)
  }

  /**
   * Handle a single parsed JSON-RPC 2.0 message.
   * Returns a response object, or null for notifications.
   */
  async handleMessage(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      return {
        jsonrpc: JSONRPC_VERSION,
        id: null,
        error: formatError(RPC_ERROR.INVALID_REQUEST, 'Invalid JSON-RPC request object'),
      }
    }

    const hasId = Object.prototype.hasOwnProperty.call(msg, 'id')
    const id = hasId ? msg.id : undefined
    const method = typeof msg.method === 'string' ? msg.method : ''
    const params = msg.params && typeof msg.params === 'object' ? msg.params : {}

    // Notifications (no id) never get a response
    if (!hasId) {
      if (method === 'notifications/initialized') {
        this.initialized = true
        this._debug('client notifications/initialized')
      } else if (method === 'notifications/cancelled') {
        this._debug('request cancelled', params)
      }
      return null
    }

    if (msg.jsonrpc !== JSONRPC_VERSION || !method) {
      return {
        jsonrpc: JSONRPC_VERSION,
        id,
        error: formatError(RPC_ERROR.INVALID_REQUEST, 'Missing jsonrpc "2.0" or method'),
      }
    }

    try {
      const result = await this._dispatch(method, params)
      return { jsonrpc: JSONRPC_VERSION, id, result }
    } catch (err) {
      const code = Number.isInteger(err?.rpcCode) ? err.rpcCode : RPC_ERROR.INTERNAL_ERROR
      return {
        jsonrpc: JSONRPC_VERSION,
        id,
        error: formatError(code, err?.message || 'Internal error', err?.rpcData),
      }
    }
  }

  async _dispatch(method, params) {
    switch (method) {
      case 'initialize': {
        const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
        if (SUPPORTED_PROTOCOL_VERSIONS.includes(requested)) {
          this.protocolVersion = requested
        } else {
          this.protocolVersion = SUPPORTED_PROTOCOL_VERSIONS[0]
        }
        return {
          protocolVersion: this.protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: this.serverInfo,
          ...(this.instructions ? { instructions: this.instructions } : {}),
        }
      }

      case 'ping':
        return {}

      case 'tools/list': {
        const tools = []
        for (const tool of this.tools.values()) {
          tools.push({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema,
            ...(tool.annotations ? { annotations: tool.annotations } : {}),
          })
        }
        return { tools }
      }

      case 'tools/call': {
        const name = typeof params.name === 'string' ? params.name : ''
        const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {}
        const tool = this.tools.get(name)
        if (!tool) {
          const err = new Error(`Unknown tool: ${name}`)
          err.rpcCode = RPC_ERROR.INVALID_PARAMS
          throw err
        }
        try {
          const out = await tool.handler(args)
          if (out && typeof out === 'object' && Array.isArray(out.content)) {
            return out
          }
          const isError = Boolean(out && typeof out === 'object' && out.ok === false)
          const text = typeof out === 'string' ? out : JSON.stringify(out, null, 2)
          return {
            content: [{ type: 'text', text }],
            isError,
          }
        } catch (toolErr) {
          const payload = {
            ok: false,
            error: toolErr?.message || String(toolErr),
            ...(toolErr?.code ? { code: toolErr.code } : {}),
            ...(toolErr?.hint ? { hint: toolErr.hint } : {}),
          }
          return {
            content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
            isError: true,
          }
        }
      }

      case 'resources/list': {
        const resources = []
        for (const res of this.resources.values()) {
          resources.push({
            uri: res.uri,
            name: res.name,
            description: res.description,
            mimeType: res.mimeType || 'text/plain',
          })
        }
        return { resources }
      }

      case 'resources/read': {
        const uri = typeof params.uri === 'string' ? params.uri : ''
        const res = this.resources.get(uri)
        if (!res) {
          const err = new Error(`Resource not found: ${uri}`)
          err.rpcCode = RPC_ERROR.INVALID_PARAMS
          throw err
        }
        const text = await res.read()
        return {
          contents: [
            {
              uri: res.uri,
              mimeType: res.mimeType || 'text/plain',
              text: typeof text === 'string' ? text : JSON.stringify(text, null, 2),
            },
          ],
        }
      }

      case 'prompts/list': {
        const prompts = []
        for (const prompt of this.prompts.values()) {
          prompts.push({
            name: prompt.name,
            description: prompt.description,
            arguments: Array.isArray(prompt.arguments) ? prompt.arguments : [],
          })
        }
        return { prompts }
      }

      case 'prompts/get': {
        const name = typeof params.name === 'string' ? params.name : ''
        const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {}
        const prompt = this.prompts.get(name)
        if (!prompt) {
          const err = new Error(`Prompt not found: ${name}`)
          err.rpcCode = RPC_ERROR.INVALID_PARAMS
          throw err
        }
        return await prompt.get(args)
      }

      default: {
        const err = new Error(`Method not found: ${method}`)
        err.rpcCode = RPC_ERROR.METHOD_NOT_FOUND
        throw err
      }
    }
  }

  writeMessage(payload) {
    if (!this._stdout || this._closed) return
    const json = JSON.stringify(payload)
    if (this._framingMode === 'content-length') {
      const bytes = Buffer.byteLength(json, 'utf8')
      this._stdout.write(`Content-Length: ${bytes}\r\n\r\n${json}`)
    } else {
      this._stdout.write(`${json}\n`)
    }
  }

  startStdio({ stdin = process.stdin, stdout = process.stdout, onClose = null } = {}) {
    this._stdin = stdin
    this._stdout = stdout
    this._closed = false

    const onData = (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8')
      if (this._buffer.length + buf.length > this.maxBufferBytes) {
        this._buffer = Buffer.alloc(0)
        this.writeMessage({
          jsonrpc: JSONRPC_VERSION,
          id: null,
          error: formatError(
            RPC_ERROR.INVALID_REQUEST,
            `Input frame exceeds maximum buffer size (${this.maxBufferBytes} bytes)`,
          ),
        })
        return
      }
      this._buffer = Buffer.concat([this._buffer, buf])
      this._drainBuffer()
    }

    const onEnd = () => {
      if (this._closed) return
      this._closed = true
      if (typeof onClose === 'function') onClose()
    }

    stdin.on('data', onData)
    stdin.on('end', onEnd)
    stdin.on('close', onEnd)
    stdin.resume()

    return () => {
      this._closed = true
      stdin.off('data', onData)
      stdin.off('end', onEnd)
      stdin.off('close', onEnd)
    }
  }

  _drainBuffer() {
    while (this._buffer.length > 0) {
      // Skip leading CR/LF whitespace between frames
      let start = 0
      while (start < this._buffer.length && (this._buffer[start] === 0x0a || this._buffer[start] === 0x0d)) {
        start++
      }
      if (start > 0) {
        this._buffer = this._buffer.subarray(start)
      }
      if (this._buffer.length === 0) return

      // Check for Content-Length header framing (including leading headers like Content-Type)
      const firstByte = this._buffer[0]
      const looksLikeJson = firstByte === 0x7b || firstByte === 0x5b // '{' or '['
      const prefixEnd = Math.min(128, this._buffer.length)
      const prefix = looksLikeJson ? '' : this._buffer.subarray(0, prefixEnd).toString('ascii')
      if (!looksLikeJson && HEADER_LINE_RE.test(prefix)) {
        const headerEnd = this._buffer.indexOf('\r\n\r\n')
        const altEnd = headerEnd === -1 ? this._buffer.indexOf('\n\n') : -1
        const sepIdx = headerEnd !== -1 ? headerEnd : altEnd
        const sepLen = headerEnd !== -1 ? 4 : 2
        if (sepIdx === -1) return // Wait for complete header block

        const headerText = this._buffer.subarray(0, sepIdx).toString('ascii')
        const match = /^content-length\s*:\s*(\d+)\s*$/im.exec(headerText)
        if (!match) {
          this._buffer = this._buffer.subarray(sepIdx + sepLen)
          this.writeMessage({
            jsonrpc: JSONRPC_VERSION,
            id: null,
            error: formatError(RPC_ERROR.PARSE_ERROR, 'Framed message header missing Content-Length'),
          })
          continue
        }
        const bodyLen = Number(match[1])
        if (!Number.isSafeInteger(bodyLen) || bodyLen < 0 || bodyLen > this.maxBufferBytes) {
          this._buffer = Buffer.alloc(0)
          this.writeMessage({
            jsonrpc: JSONRPC_VERSION,
            id: null,
            error: formatError(
              RPC_ERROR.INVALID_REQUEST,
              `Content-Length (${bodyLen}) exceeds maximum allowed size (${this.maxBufferBytes} bytes)`,
            ),
          })
          return
        }
        const totalLen = sepIdx + sepLen + bodyLen
        if (this._buffer.length < totalLen) return // Wait for full body

        this._framingMode = 'content-length'
        const raw = this._buffer.subarray(sepIdx + sepLen, totalLen).toString('utf8')
        this._buffer = this._buffer.subarray(totalLen)
        this._processRawFrame(raw)
        continue
      }

      // Default: newline-delimited JSON
      const nlIdx = this._buffer.indexOf(0x0a)
      if (nlIdx === -1) return // Wait for newline
      const raw = this._buffer.subarray(0, nlIdx).toString('utf8').trim()
      this._buffer = this._buffer.subarray(nlIdx + 1)
      if (!raw) continue
      this._framingMode = 'ndjson'
      this._processRawFrame(raw)
    }
  }

  _processRawFrame(raw) {
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch (err) {
      this.writeMessage({
        jsonrpc: JSONRPC_VERSION,
        id: null,
        error: formatError(RPC_ERROR.PARSE_ERROR, `JSON parse error: ${err.message}`),
      })
      return
    }

    Promise.resolve()
      .then(() => this.handleMessage(parsed))
      .then((response) => {
        if (response != null) this.writeMessage(response)
      })
      .catch((err) => {
        this._debug('unhandled dispatch error', err)
        if (parsed && Object.prototype.hasOwnProperty.call(parsed, 'id')) {
          this.writeMessage({
            jsonrpc: JSONRPC_VERSION,
            id: parsed.id,
            error: formatError(RPC_ERROR.INTERNAL_ERROR, err?.message || 'Internal error'),
          })
        }
      })
  }
}
