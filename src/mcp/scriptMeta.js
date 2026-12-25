/** Script language and header detection. */

/** Leading `//` comment lines and the first line of code. */
function readScriptHeader(code) {
  let comments = ''
  for (const line of code.split('\n')) {
    const text = line.trim()
    if (!text) continue
    if (!text.startsWith('//')) return { comments, statement: text }
    comments += `${text}\n`
  }
  return { comments, statement: '' }
}

function detectScriptLanguage(code, hint = 'auto') {
  const normalizedHint = String(hint || 'auto').trim().toLowerCase()
  if (normalizedHint === 'pine' || normalizedHint === 'pinescript') return 'pine'
  if (normalizedHint === 'js' || normalizedHint === 'javascript') return 'js'

  const { comments, statement } = readScriptHeader(String(code || ''))
  if (/^\/\/\s*@version\s*=/m.test(comments)) return 'pine'
  if (/^(?:indicator|study|strategy)\s*\(/m.test(statement)) return 'pine'
  if (/\b(?:ta\.[a-zA-Z_]+|input\.(?:int|float|bool|string|source))\s*\(/.test(code) && !/^\/\/\s*@indicator\s*\(/m.test(comments)) {
    return 'pine'
  }
  return 'js'
}

function extractIndicatorAnnotation(jsCode) {
  const m = /\/\/\s*@(indicator|strategy)\s*\(\s*["']([^"']+)["'](?:\s*,\s*pane\s*=\s*["'](main|sub)["'])?\s*\)/i.exec(String(jsCode || ''))
  if (!m) return { kind: 'indicator', name: 'Custom Script', pane: 'sub', explicit: false }
  return {
    kind: m[1].toLowerCase(),
    name: m[2].trim(),
    // Like the script engine: strategies go on the main chart unless told otherwise.
    pane: m[3]?.toLowerCase() || (m[1].toLowerCase() === 'strategy' ? 'main' : 'sub'),
    explicit: true,
  }
}

/** Arguments of the Pine declaration by name; strings keep their quotes. */
function readPineDeclaration(source) {
  const start = /^(indicator|study|strategy)\s*\(/m.exec(source)
  if (!start) return { kind: 'indicator', args: {} }
  const parts = ['']
  let depth = 0
  // Tokens: a string, a comment, or any single character.
  const token = /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\/[^\n]*|[\s\S]/y
  token.lastIndex = start.index + start[0].length
  for (let m; (m = token.exec(source));) {
    const text = m[0]
    if (text.startsWith('//')) continue
    if (text === ')' && depth === 0) break
    if (text === '(' || text === '[') depth++
    if (text === ')' || text === ']') depth--
    if (text === ',' && depth === 0) parts.push('')
    else parts[parts.length - 1] += text
  }
  const args = {}
  parts.forEach((part, index) => {
    const named = /^\s*([A-Za-z_]\w*)\s*=(?!=)([\s\S]*)$/.exec(part)
    const key = named ? named[1] : ['title', 'shorttitle', 'overlay'][index]
    if (key) args[key] = (named ? named[2] : part).trim()
  })
  return { kind: start[1], args }
}

const readString = (literal) => /^(["'])([\s\S]*)\1$/.exec(literal || '')?.[2].replace(/\\(.)/g, '$1').trim()

/**
 * Read what the chart page needs to know before mounting a script. The page itself transpiles and
 * validates the source, so nothing is checked here.
 */
export function readScriptMeta({ code, language = 'auto' } = {}) {
  const source = typeof code === 'string' ? code : ''
  const detectedLanguage = detectScriptLanguage(source, language)
  let annotation = extractIndicatorAnnotation(source)
  if (detectedLanguage === 'pine') {
    const { kind, args } = readPineDeclaration(source)
    // Like the page's transpiler: strategies go on the main chart unless told otherwise.
    const onMain = /^(?:true|false)$/.test(args.overlay) ? args.overlay === 'true' : kind === 'strategy'
    annotation = {
      name: readString(args.shorttitle) || readString(args.title) || 'Custom Script',
      pane: onMain ? 'main' : 'sub',
    }
  }
  return { detectedLanguage, annotation }
}
