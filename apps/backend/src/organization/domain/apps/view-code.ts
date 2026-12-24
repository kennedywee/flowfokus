import { VIEW_HOOKS, VIEW_KIT, VIEW_MODULE } from '@flowfokus/api'
import { transform } from 'sucrase'

type Compiled = { ok: true; code: string } | { ok: false; reason: string }

// WHY: These keep a view on the kit and on `app`, so a view written today also works in a frame of its own later. They are not a wall against hostile code.
const HIDDEN = [
  'window', 'document', 'self', 'globalThis', 'top', 'parent', 'frames', 'opener', 'location', 'history', 'navigator',
  'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'cookieStore', 'fetch', 'XMLHttpRequest', 'WebSocket', 'WebTransport',
  'EventSource', 'RTCPeerConnection', 'Worker', 'SharedWorker', 'BroadcastChannel', 'postMessage', 'open', 'alert', 'confirm', 'prompt',
  'Function', 'Image', 'process', 'module',
]
const KNOWN: ReadonlySet<string> = new Set(['Fragment', ...VIEW_HOOKS, ...Object.keys(VIEW_KIT)])

function findImportProblem(code: string): string | null {
  const other = [...code.matchAll(/\brequire\(\s*(['"])(.*?)\1/g)].find(([, , name]) => name !== VIEW_MODULE)
  if (other) return `can only import from "${VIEW_MODULE}", not from "${other[2]}"`
  const unknown = [...code.matchAll(/\b_flowfokus\d*\.(\w+)/g)].find(([, name]) => !KNOWN.has(name!))
  return unknown ? `imports ${unknown[1]}, which "${VIEW_MODULE}" does not have` : null
}

const wrap = (code: string) =>
  `(function (h, Fragment, require, ${HIDDEN.join(', ')}) { "use strict"; return (() => { const exports = {};\n${code}\nreturn exports.default })() })`

export function compileView(source: string): Compiled {
  if (/<\/script/i.test(source)) return { ok: false, reason: 'cannot have a script tag' }
  try {
    const { code } = transform(source, {
      transforms: ['jsx', 'typescript', 'imports'],
      jsxPragma: 'h',
      jsxFragmentPragma: 'Fragment',
      production: true,
    })
    const problem = findImportProblem(code)
    if (problem) return { ok: false, reason: problem }
    if (!/\bexports\s*\.\s*default\s*=/.test(code)) return { ok: false, reason: 'needs a component as its default export' }
    return { ok: true, code: `export default ${wrap(code)}` }
  } catch (error) {
    return { ok: false, reason: `cannot be read: ${error instanceof Error ? error.message : 'unknown problem'}` }
  }
}
