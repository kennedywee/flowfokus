import { readFileSync } from 'node:fs'
import { posix, resolve } from 'node:path'

const EXTERNAL_ICON_PACKAGES = new Set([
  'lucide',
  'lucide-react',
  'hugeicons-react',
  'react-icons',
  'phosphor-react',
  'feather-icons',
  'react-feather',
  'iconoir-react',
  'simple-icons',
  '@radix-ui/react-icons',
])

const EXTERNAL_ICON_PATTERN = /(?:^|\/)(?:lucide|hugeicons|heroicons|phosphor|tabler\/icons|react-icons|feather-icons|iconoir|iconify)(?:$|\/|-)/i

const COLOR_STYLE_PROPERTIES = new Set([
  'color',
  'background',
  'backgroundColor',
  'borderColor',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
  'outlineColor',
  'fill',
  'stroke',
  'accentColor',
  'caretColor',
  'textDecorationColor',
])

const CSS_NAMED_COLORS = new Set([
  'aliceblue', 'antiquewhite', 'aqua', 'aquamarine', 'azure', 'beige', 'bisque', 'black', 'blanchedalmond',
  'blue', 'blueviolet', 'brown', 'burlywood', 'cadetblue', 'chartreuse', 'chocolate', 'coral', 'cornflowerblue',
  'cornsilk', 'crimson', 'cyan', 'darkblue', 'darkcyan', 'darkgoldenrod', 'darkgray', 'darkgreen', 'darkgrey',
  'darkkhaki', 'darkmagenta', 'darkolivegreen', 'darkorange', 'darkorchid', 'darkred', 'darksalmon', 'darkseagreen',
  'darkslateblue', 'darkslategray', 'darkslategrey', 'darkturquoise', 'darkviolet', 'deeppink', 'deepskyblue',
  'dimgray', 'dimgrey', 'dodgerblue', 'firebrick', 'floralwhite', 'forestgreen', 'fuchsia', 'gainsboro',
  'ghostwhite', 'gold', 'goldenrod', 'gray', 'green', 'greenyellow', 'grey', 'honeydew', 'hotpink', 'indianred',
  'indigo', 'ivory', 'khaki', 'lavender', 'lavenderblush', 'lawngreen', 'lemonchiffon', 'lightblue', 'lightcoral',
  'lightcyan', 'lightgoldenrodyellow', 'lightgray', 'lightgreen', 'lightgrey', 'lightpink', 'lightsalmon',
  'lightseagreen', 'lightskyblue', 'lightslategray', 'lightslategrey', 'lightsteelblue', 'lightyellow', 'lime',
  'limegreen', 'linen', 'magenta', 'maroon', 'mediumaquamarine', 'mediumblue', 'mediumorchid', 'mediumpurple',
  'mediumseagreen', 'mediumslateblue', 'mediumspringgreen', 'mediumturquoise', 'mediumvioletred', 'midnightblue',
  'mintcream', 'mistyrose', 'moccasin', 'navajowhite', 'navy', 'oldlace', 'olive', 'olivedrab', 'orange',
  'orangered', 'orchid', 'palegoldenrod', 'palegreen', 'paleturquoise', 'palevioletred', 'papayawhip',
  'peachpuff', 'peru', 'pink', 'plum', 'powderblue', 'purple', 'rebeccapurple', 'red', 'rosybrown', 'royalblue',
  'saddlebrown', 'salmon', 'sandybrown', 'seagreen', 'seashell', 'sienna', 'silver', 'skyblue', 'slateblue',
  'slategray', 'slategrey', 'snow', 'springgreen', 'steelblue', 'tan', 'teal', 'thistle', 'tomato', 'turquoise',
  'violet', 'wheat', 'white', 'whitesmoke', 'yellow', 'yellowgreen',
])

const HEX_COLOR_RE = /#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})\b/i
const FUNC_COLOR_RE = /\b(?:oklch|oklab|rgb|rgba|hsl|hsla|lab|lch|hwb|color)\s*\(/i
const SWATCH_RE = /var\(\s*--swatch-/
const STORAGE_GLOBALS = new Set(['localStorage', 'sessionStorage', 'indexedDB'])
const GLOBAL_OBJECTS = new Set(['window', 'globalThis', 'self'])
const API_URL_RE = /^https?:\/\/(?:(?:127\.0\.0\.1|localhost|backend):4000|api\.flowfokus\.com)(?:\/|$)/i

const GENERATED_SCHEMA_NAMES = loadGeneratedSchemaNames()

function loadGeneratedSchemaNames() {
  const schemaPath = resolve(import.meta.dirname, '../api/src/schema.d.ts')
  try {
    const src = readFileSync(schemaPath, 'utf8')
    const block = src.match(/schemas:\s*\{([\s\S]*?)\n    \};/)
    if (!block) return new Set()
    return new Set([...block[1].matchAll(/^ {8}([A-Za-z0-9_]+):/gm)].map((match) => match[1]))
  } catch {
    return new Set()
  }
}

function normalizePath(filePath) {
  return (filePath ?? '').replaceAll('\\', '/')
}

function isPortalIconSource(source, filename) {
  if (source === '@/components/ui/icon' || source === '@/components/ui/icon.tsx') return true
  if (!source.startsWith('.')) return false
  const resolved = posix.resolve(posix.dirname(filename || '/src/unknown.tsx'), source)
  return /(?:^|\/)components\/ui\/icon(?:\.tsx)?$/.test(resolved)
}

function isExternalIconImport(source, filename) {
  if (typeof source !== 'string' || isPortalIconSource(source, filename)) return false
  if (EXTERNAL_ICON_PACKAGES.has(source)) return true
  if (source.startsWith('.') || source.startsWith('@/')) return false
  return EXTERNAL_ICON_PATTERN.test(source)
}

function isUiSdkImport(source) {
  return source === '@ui-sdk/core' || source === '@ui-sdk/react' || (typeof source === 'string' && source.startsWith('@ui-sdk/'))
}

function isUiSdkAllowedFile(filename) {
  return /(?:^|\/)components\/ui\/[^/]+\.[cm]?[jt]sx?$/.test(filename) ||
    /(?:^|\/)components\/(?:Toast|Combobox|ContextSwitcher)\.tsx$/.test(filename)
}

function isPreviewImport(source, filename) {
  if (typeof source !== 'string') return false
  if (/(?:^|\/)features\/preview(?:\/|$)/.test(source)) return true
  if (!source.startsWith('.')) return false
  const resolved = posix.resolve(posix.dirname(filename || '/src/unknown.tsx'), source)
  return /(?:^|\/)features\/preview(?:\/|$)/.test(resolved)
}

function getJsxAttrName(attr) {
  if (attr?.type !== 'JSXAttribute') return null
  return attr.name?.type === 'JSXIdentifier' ? attr.name.name : null
}

function getPropertyName(prop) {
  if (!prop || prop.type !== 'Property' || prop.computed) return null
  if (prop.key?.type === 'Identifier') return prop.key.name
  if (prop.key?.type === 'Literal' && typeof prop.key.value === 'string') return prop.key.value
  return null
}

function inspectStyleColorString(text, propName, node, context) {
  if (SWATCH_RE.test(text)) {
    context.report({
      node,
      message: 'Do not reference raw swatch tokens in inline styles. Use a semantic role from `styles/tokens.css` via a CSS class instead.',
    })
    return
  }
  if (HEX_COLOR_RE.test(text) || FUNC_COLOR_RE.test(text)) {
    context.report({
      node,
      message: 'Do not put colour values in TSX inline styles. Move the colour to `styles/primitives.css`, expose a semantic role in `styles/tokens.css`, and apply a CSS class instead.',
    })
    return
  }
  if (propName && COLOR_STYLE_PROPERTIES.has(propName)) {
    const trimmed = text.trim().toLowerCase()
    if (CSS_NAMED_COLORS.has(trimmed)) {
      context.report({
        node,
        message: 'Do not put colour values in TSX inline styles. Move the colour to `styles/primitives.css`, expose a semantic role in `styles/tokens.css`, and apply a CSS class instead.',
      })
    }
  }
}

function unwrapExpr(node) {
  let current = node
  while (
    current &&
    (current.type === 'TSAsExpression' ||
      current.type === 'TSTypeAssertion' ||
      current.type === 'TSSatisfiesExpression' ||
      current.type === 'ParenthesizedExpression')
  ) {
    current = current.expression
  }
  return current
}

function inspectStyleValue(valueNode, propName, context) {
  const node = unwrapExpr(valueNode)
  if (!node) return
  if (node.type === 'Literal' && typeof node.value === 'string') {
    inspectStyleColorString(node.value, propName, node, context)
    return
  }
  if (node.type === 'TemplateLiteral') {
    const combined = (node.quasis ?? []).map((q) => q.value?.raw ?? '').join(' ')
    inspectStyleColorString(combined, propName, node, context)
    return
  }
  if (node.type === 'ConditionalExpression') {
    inspectStyleValue(node.consequent, propName, context)
    inspectStyleValue(node.alternate, propName, context)
    return
  }
  if (node.type === 'LogicalExpression') {
    inspectStyleValue(node.left, propName, context)
    inspectStyleValue(node.right, propName, context)
    return
  }
  if (node.type === 'ObjectExpression') {
    for (const prop of node.properties ?? []) {
      if (prop.type === 'Property') {
        inspectStyleValue(prop.value, getPropertyName(prop), context)
      }
    }
  }
}

function isGlobalIdentifierRef(node) {
  const parent = node.parent
  if (!parent) return true
  if (parent.type === 'MemberExpression' && parent.property === node && !parent.computed) return false
  if (parent.type === 'Property' && parent.key === node && !parent.computed) return false
  if (parent.type === 'MethodDefinition' && parent.key === node && !parent.computed) return false
  if (parent.type === 'PropertyDefinition' && parent.key === node && !parent.computed) return false
  if (parent.type === 'VariableDeclarator' && parent.id === node) return false
  if (parent.type === 'FunctionDeclaration' || parent.type === 'FunctionExpression' || parent.type === 'ArrowFunctionExpression') {
    if (parent.id === node || parent.params?.includes(node)) return false
  }
  if (parent.type === 'ImportSpecifier' || parent.type === 'ImportDefaultSpecifier' || parent.type === 'ImportNamespaceSpecifier') return false
  if (parent.type === 'ExportSpecifier') return false
  if (parent.type.startsWith('TS')) return false
  return true
}

function isServerModuleSource(source, filename) {
  if (typeof source !== 'string') return false
  if (/(?:^|\/)server(?:\/|$)/.test(source)) return true
  if (!source.startsWith('.')) return false
  const resolved = posix.resolve(posix.dirname(filename || '/src/unknown.tsx'), source)
  return /(?:^|\/)src\/server(?:\/|$)/.test(resolved)
}

function isAllowedServerBridgeFile(filename) {
  return /(?:^|\/)src\/start\.ts$/.test(filename) ||
    /(?:^|\/)src\/lib\/[^/]+\.functions\.ts$/.test(filename) ||
    /(?:^|\/)src\/routes\/(?:sign-in|sign-out|callback|auth\/[^/]+|\$org\/view-code\/[^/]+)\.ts$/.test(filename)
}

function isTypeOnlyImport(node) {
  if (node.importKind === 'type') return true
  const specifiers = node.specifiers ?? []
  return specifiers.length > 0 && specifiers.every((spec) => spec.importKind === 'type')
}

function isTypeOnlyExport(node) {
  if (node.exportKind === 'type') return true
  const specifiers = node.specifiers ?? []
  return specifiers.length > 0 && specifiers.every((spec) => spec.exportKind === 'type')
}

function astReferencesIdentifier(node, allowedNames) {
  if (!node || typeof node !== 'object') return false
  if (node.type === 'Identifier' && allowedNames.has(node.name)) return true
  if (node.type === 'TSQualifiedName') {
    return astReferencesIdentifier(node.left, allowedNames)
  }
  for (const key of Object.keys(node)) {
    if (key === 'parent') continue
    const child = node[key]
    if (Array.isArray(child)) {
      if (child.some((item) => astReferencesIdentifier(item, allowedNames))) return true
    } else if (child && typeof child.type === 'string') {
      if (astReferencesIdentifier(child, allowedNames)) return true
    }
  }
  return false
}

const DERIVED_TYPE_ROOTS = new Set(['Schemas', 'components', 'operations', 'paths', 'Awaited', 'ReturnType', 'Parameters'])

const INLINE_DISABLE_PATTERN = /^\s*(?:(?:oxlint|eslint)-(?:disable|enable)(?:-next-line|-line)?|biome-ignore)\b/i

const ALLOWED_COMMENT_PATTERNS = [
  /^\s*WHY:\s*\S/,
  /^\s*@ts-(?:expect-error|ignore|nocheck|check)\b/,
  /^\s*\/\s*<reference\b/,
  /^\s*@vite-ignore\s*$/,
  /^\s*(?:v8|c8|istanbul)\s+ignore\b/i,
]

const plugin = {
  meta: {
    name: 'flowfokus',
    version: '0.1.0',
  },
  rules: {
    'no-external-icon-imports': {
      meta: {
        type: 'problem',
        docs: { description: 'Require portal icons to come from @/components/ui/icon.' },
        schema: [],
      },
      create(context) {
        const filename = normalizePath(context.filename)
        function checkSource(node, source) {
          if (!isExternalIconImport(source, filename)) return
          context.report({
            node,
            message: `Import portal icons only from \`@/components/ui/icon\` (see AGENTS.md). Add new icons to the Paper "Icons" page and \`apps/portal/src/components/ui/icon.tsx\` instead of importing \`${source}\`.`,
          })
        }
        return {
          ImportDeclaration(node) {
            checkSource(node, node.source?.value)
          },
          ExportNamedDeclaration(node) {
            checkSource(node, node.source?.value)
          },
          ExportAllDeclaration(node) {
            checkSource(node, node.source?.value)
          },
        }
      },
    },

    'prefer-ui-wrappers': {
      meta: {
        type: 'problem',
        docs: { description: 'Disallow direct @ui-sdk/* imports outside components/ui/, Toast.tsx, Combobox.tsx, and ContextSwitcher.tsx.' },
        schema: [],
      },
      create(context) {
        const filename = normalizePath(context.filename)
        if (isUiSdkAllowedFile(filename)) return {}

        function checkSource(node, source) {
          if (!isUiSdkImport(source)) return
          context.report({
            node,
            message: `Do not import \`${source}\` directly. Import the Flowfokus wrapper from \`@/components/ui/*\` instead (only \`components/ui/*\`, \`Toast.tsx\`, \`Combobox.tsx\`, and \`ContextSwitcher.tsx\` may import \`@ui-sdk/*\`).`,
          })
        }
        return {
          ImportDeclaration(node) {
            checkSource(node, node.source?.value)
          },
          ExportNamedDeclaration(node) {
            checkSource(node, node.source?.value)
          },
          ExportAllDeclaration(node) {
            checkSource(node, node.source?.value)
          },
        }
      },
    },

    'no-browser-storage': {
      meta: {
        type: 'problem',
        docs: { description: 'Disallow localStorage, sessionStorage, and indexedDB for credentials or tokens.' },
        schema: [],
      },
      create(context) {
        return {
          Identifier(node) {
            if (!STORAGE_GLOBALS.has(node.name)) return
            if (!isGlobalIdentifierRef(node)) return
            context.report({
              node,
              message: `Do not use \`${node.name}\` in browser code. Keep credentials and tokens on the server in the encrypted BFF session cookie (and display preferences in server cookies, see AGENTS.md).`,
            })
          },
          MemberExpression(node) {
            if (node.object?.type !== 'Identifier' || !GLOBAL_OBJECTS.has(node.object.name)) return
            const propName = !node.computed && node.property?.type === 'Identifier'
              ? node.property.name
              : node.computed && node.property?.type === 'Literal' && typeof node.property.value === 'string'
                ? node.property.value
                : null
            if (propName && STORAGE_GLOBALS.has(propName)) {
              context.report({
                node,
                message: `Do not use \`${propName}\` in browser code. Keep credentials and tokens on the server in the encrypted BFF session cookie (and display preferences in server cookies, see AGENTS.md).`,
              })
            }
          },
        }
      },
    },

    'no-preview-import-in-live': {
      meta: {
        type: 'problem',
        docs: { description: 'Disallow importing features/preview from live features or routes.' },
        schema: [],
      },
      create(context) {
        const filename = normalizePath(context.filename)
        if (/(?:^|\/)features\/(?:preview|components)(?:\/|$)/.test(filename)) return {}

        function checkSource(node, source) {
          if (!isPreviewImport(source, filename)) return
          context.report({
            node,
            message: `Live features must not import \`${source}\` from \`features/preview\`. Call an API-backed server function in \`src/lib/*.functions.ts\` instead; keep sample data and simulated actions in \`features/preview\`.`,
          })
        }
        return {
          ImportDeclaration(node) {
            checkSource(node, node.source?.value)
          },
          ExportNamedDeclaration(node) {
            checkSource(node, node.source?.value)
          },
          ExportAllDeclaration(node) {
            checkSource(node, node.source?.value)
          },
          ImportExpression(node) {
            if (node.source?.type === 'Literal') checkSource(node, node.source.value)
          },
        }
      },
    },

    'no-color-in-inline-style': {
      meta: {
        type: 'problem',
        docs: { description: 'Disallow colour values and raw swatches in TSX inline styles.' },
        schema: [],
      },
      create(context) {
        return {
          JSXAttribute(node) {
            if (getJsxAttrName(node) !== 'style') return
            if (node.value?.type !== 'JSXExpressionContainer') return
            inspectStyleValue(node.value.expression, null, context)
          },
        }
      },
    },

    'no-comments': {
      meta: {
        type: 'problem',
        docs: { description: 'Disallow code comments except machine directives and WHY: comments.' },
        schema: [],
      },
      create(context) {
        return {
          Program() {
            const comments = context.sourceCode?.getAllComments?.() ?? []
            for (const comment of comments) {
              if (comment.type === 'Shebang') continue
              const value = comment.value ?? ''
              if (INLINE_DISABLE_PATTERN.test(value)) continue
              if (ALLOWED_COMMENT_PATTERNS.some((pattern) => pattern.test(value))) continue

              context.report({
                loc: comment.loc,
                message: 'Do not write comments in code. Express intent through naming or commit/PR messages. Only machine directives and `WHY:` comments are allowed.',
              })
            }
          },
        }
      },
    },

    'no-inline-disable': {
      meta: {
        type: 'problem',
        docs: { description: 'Disallow inline lint disable directives.' },
        schema: [],
      },
      create(context) {
        return {
          Program() {
            const comments = context.sourceCode?.getAllComments?.() ?? []
            for (const comment of comments) {
              if (comment.type === 'Shebang') continue
              const value = comment.value ?? ''
              if (!INLINE_DISABLE_PATTERN.test(value)) continue

              context.report({
                loc: comment.loc,
                message: 'Do not disable lint rules inline. Fix the underlying lint issue instead.',
              })
            }
          },
        }
      },
    },

    'no-use-effect': {
      meta: {
        type: 'problem',
        docs: { description: 'Disallow useEffect in favour of render derivation, event handlers, useSyncExternalStore, or ref cleanups.' },
        schema: [],
      },
      create(context) {
        const message =
          'Do not use `useEffect`. Compute derived values during render, handle side effects in event handlers or route loaders, use `useSyncExternalStore` for external subscriptions, or use React 19 ref cleanup callbacks for DOM bindings.'
        return {
          ImportDeclaration(node) {
            if (node.source?.value !== 'react') return
            for (const spec of node.specifiers ?? []) {
              if (spec.type === 'ImportSpecifier' && spec.imported?.name === 'useEffect') {
                context.report({ node: spec, message })
              }
            }
          },
          CallExpression(node) {
            const callee = node.callee
            const isUseEffect =
              (callee?.type === 'Identifier' && callee.name === 'useEffect') ||
              (callee?.type === 'MemberExpression' &&
                !callee.computed &&
                callee.property?.type === 'Identifier' &&
                callee.property.name === 'useEffect')
            if (isUseEffect) context.report({ node, message })
          },
        }
      },
    },

    'client-calls-bff': {
      meta: {
        type: 'problem',
        docs: { description: 'Ensure browser/client code calls the BFF server functions rather than the API directly.' },
        schema: [],
      },
      create(context) {
        const filename = normalizePath(context.filename)
        const allowServerImport = isAllowedServerBridgeFile(filename)

        function checkServerSource(node, source, { isTypeOnly, isNamedExport = false, isExportAll = false } = {}) {
          if (typeof source !== 'string') return
          if (source === 'openapi-fetch') {
            context.report({
              node,
              message: 'Do not create an API client in client code. Call a BFF server function in `src/lib/*.functions.ts` instead; only `src/server/` talks to the API.',
            })
            return
          }
          if (source === '@flowfokus/api' && !isTypeOnly) {
            const createsClient = isExportAll
              ? true
              : (node.specifiers ?? []).some((spec) =>
                  isNamedExport
                    ? spec.type === 'ExportSpecifier' && spec.exportKind !== 'type' && spec.local?.name === 'createFlowfokusClient'
                    : spec.type === 'ImportSpecifier' && spec.importKind !== 'type' && spec.imported?.name === 'createFlowfokusClient',
                )
            if (createsClient) {
              context.report({
                node,
                message: 'Do not create an API client in client code. Call a BFF server function in `src/lib/*.functions.ts` instead; only `src/server/` talks to the API.',
              })
              return
            }
          }
          if (!allowServerImport && !isTypeOnly && isServerModuleSource(source, filename)) {
            context.report({
              node,
              message: `Do not import server module \`${source}\` into client code. Call a BFF server function in \`src/lib/*.functions.ts\` instead (\`import type\` is allowed).`,
            })
          }
        }

        return {
          CallExpression(node) {
            const callee = node.callee
            const isFetch =
              (callee?.type === 'Identifier' && callee.name === 'fetch') ||
              (callee?.type === 'MemberExpression' &&
                callee.object?.type === 'Identifier' &&
                GLOBAL_OBJECTS.has(callee.object.name) &&
                !callee.computed &&
                callee.property?.type === 'Identifier' &&
                callee.property.name === 'fetch')
            if (isFetch) {
              context.report({
                node,
                message: 'Do not call `fetch()` directly in client code. Call a BFF server function in `src/lib/*.functions.ts` instead; only `src/server/` talks to the API.',
              })
            }
          },
          ImportDeclaration(node) {
            checkServerSource(node, node.source?.value, { isTypeOnly: isTypeOnlyImport(node) })
          },
          ExportNamedDeclaration(node) {
            if (!node.source) return
            checkServerSource(node, node.source.value, { isTypeOnly: isTypeOnlyExport(node), isNamedExport: true })
          },
          ExportAllDeclaration(node) {
            if (!node.source) return
            checkServerSource(node, node.source.value, { isTypeOnly: node.exportKind === 'type', isExportAll: true })
          },
          ImportExpression(node) {
            const source = node.source?.type === 'Literal' ? node.source.value : null
            if (!allowServerImport && isServerModuleSource(source, filename)) {
              context.report({
                node,
                message: `Do not import server module \`${source}\` into client code. Call a BFF server function in \`src/lib/*.functions.ts\` instead (\`import type\` is allowed).`,
              })
            }
          },
          Literal(node) {
            if (typeof node.value !== 'string' || !API_URL_RE.test(node.value)) return
            context.report({
              node,
              message: 'Do not reference the API URL directly in client code. Call a BFF server function in `src/lib/*.functions.ts` instead.',
            })
          },
        }
      },
    },

    'use-generated-api-types': {
      meta: {
        type: 'problem',
        docs: { description: 'Require generated OpenAPI types from @flowfokus/api instead of hand-written API types.' },
        schema: [],
      },
      create(context) {
        return {
          TSInterfaceDeclaration(node) {
            const name = node.id?.name
            if (!name || !GENERATED_SCHEMA_NAMES.has(name)) return
            const derived = (node.extends ?? []).some((ext) => astReferencesIdentifier(ext, DERIVED_TYPE_ROOTS))
            if (derived) return
            context.report({
              node: node.id,
              message: `Do not hand-write API type \`${name}\`. Import \`Schemas["${name}"]\` from \`@flowfokus/api\` (generated by \`bun run contract:types\`) instead.`,
            })
          },
          TSTypeAliasDeclaration(node) {
            const name = node.id?.name
            if (!name || !GENERATED_SCHEMA_NAMES.has(name)) return
            if (astReferencesIdentifier(node.typeAnnotation, DERIVED_TYPE_ROOTS)) return
            context.report({
              node: node.id,
              message: `Do not hand-write API type \`${name}\`. Import \`Schemas["${name}"]\` from \`@flowfokus/api\` (generated by \`bun run contract:types\`) instead.`,
            })
          },
        }
      },
    },
  },
}

export default plugin
