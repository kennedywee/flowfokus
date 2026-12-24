import { VIEW_KIT, VIEW_REFUSED, VIEW_SHARED_PROPS } from '@flowfokus/api'

const MAX_OUTLINE = 8000

// WHY: This draws a view once as text. It finds a crash before staff do, and shows the assistant what its view says.
export const drawModule = (compiled: string) => `${compiled.replace('export default ', 'const make = ')}
const KIT = ${JSON.stringify(VIEW_KIT)}
const REFUSED = ${JSON.stringify(VIEW_REFUSED)}
const SHARED = ${JSON.stringify(VIEW_SHARED_PROPS)}
const LISTS = { Bars: ['items'], Tabs: ['items'], Select: ['options'], Menu: ['items'], Board: ['columns', 'cards'], Schedule: ['columns', 'items'] }
const Fragment = { fragment: true }
const parts = Object.fromEntries(Object.keys(KIT).map((kit) => [kit, { kit }]))
const start = (value) => (typeof value === 'function' ? value() : value)
const hooks = {
  useState: (value) => [start(value), () => {}],
  useReducer: (_reduce, value, prepare) => [prepare ? prepare(value) : value, () => {}],
  useMemo: (make) => make(),
  useCallback: (run) => run,
}
const h = (type, props, ...children) => ({ node: true, type, props: { ...props, ...(children.length > 0 ? { children } : {}) } })

function draw(node, css) {
  if (node === null || node === undefined || typeof node === 'boolean') return []
  if (Array.isArray(node)) return node.flatMap((item) => draw(item, css))
  if (typeof node !== 'object') return [String(node)]
  if (!node.node) throw new Error('A plain object cannot be shown. Show one of its values: ' + JSON.stringify(node).slice(0, 80))
  const { type, props } = node
  if (type === undefined) throw new Error('A component is used that does not exist')
  if (type === Fragment) return draw(props.children, css)
  if (typeof type === 'function') return draw(type(props), css)
  if (typeof type === 'string') {
    if (REFUSED.tags.includes(type)) throw new Error('A view cannot use <' + type + '>')
    const refused = REFUSED.props.find((name) => props[name] !== undefined)
    if (refused) throw new Error('<' + type + '> cannot have ' + refused + ' in a view')
    return draw(props.children, css)
  }
  const { kit } = type
  const extra = Object.keys(props).find((name) => !KIT[kit].includes(name) && !SHARED.includes(name))
  if (extra) throw new Error(kit + ' has no prop ' + extra + '. It has ' + KIT[kit].join(', '))
  const missing = LISTS[kit]?.find((name) => !Array.isArray(props[name]))
  if (missing) throw new Error(kit + ' needs a list as ' + missing)
  if (kit === 'Style') return css.push(String(props.css)), []
  if (kit === 'Dialog' && !props.open) return []
  const say = (_key, value) => (value?.node ? draw(value, css).join(' ') : value)
  const shown = KIT[kit].flatMap((name) => {
    const value = props[name]
    return value === undefined || value === null || typeof value === 'function' ? [] : [name + '=' + JSON.stringify(value, say)]
  })
  return ['[' + [kit, ...shown].join(' ') + ']', ...draw(props.children, css)]
}

export default {
  draw(input) {
    const View = make(h, Fragment, () => ({ Fragment, ...hooks, ...parts }))
    if (typeof View !== 'function') throw new Error('The default export is not a component')
    const early = (name) => () => { throw new Error('app.' + name + ' works after a click, not while the view draws') }
    const app = Object.fromEntries(['run', 'add', 'change', 'open', 'checkIn', 'goTo'].map((name) => [name, early(name)]))
    const css = []
    const outline = draw(h(View, { ...input, app }), css).join('\\n').slice(0, ${MAX_OUTLINE})
    return { outline, css }
  },
}
`
