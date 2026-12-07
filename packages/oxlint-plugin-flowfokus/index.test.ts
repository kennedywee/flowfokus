import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'

const ROOT = resolve(import.meta.dirname, '../..')
const PLUGIN_PATH = resolve(import.meta.dirname, 'index.js')
const OXLINT_BIN = resolve(ROOT, 'node_modules/.bin/oxlint')

function lintSnippet(rule: string, relativePath: string, code: string) {
  const dir = mkdtempSync(join(tmpdir(), 'oxlint-flowfokus-'))
  try {
    const configPath = join(dir, '.oxlintrc.json')
    const filePath = join(dir, relativePath)
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(
      configPath,
      JSON.stringify({
        jsPlugins: [PLUGIN_PATH],
        rules: {
          [`flowfokus/${rule}`]: 'error',
        },
      }),
    )
    writeFileSync(filePath, code)
    try {
      const stdout = execFileSync(OXLINT_BIN, ['--config', configPath, '--format', 'json', filePath], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      return JSON.parse(stdout).diagnostics ?? []
    } catch (error) {
      const stdout = (error as { stdout?: string }).stdout ?? '{}'
      return JSON.parse(stdout).diagnostics ?? []
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('@flowfokus/oxlint-plugin', () => {
  test('no-external-icon-imports flags external icon libraries and allows components/ui/icon', () => {
    const bad = lintSnippet(
      'no-external-icon-imports',
      'src/features/sales/SalesList.tsx',
      `import { Plus } from 'lucide-react'\nexport { Plus }`,
    )
    const good = lintSnippet(
      'no-external-icon-imports',
      'src/features/sales/SalesList.tsx',
      `import { Icon } from '@/components/ui/icon'\nexport { Icon }`,
    )
    expect(bad).toHaveLength(1)
    expect(bad[0].message).toContain('@/components/ui/icon')
    expect(good).toHaveLength(0)
  })

  test('prefer-ui-wrappers flags direct @ui-sdk imports outside allowed files', () => {
    const bad = lintSnippet(
      'prefer-ui-wrappers',
      'src/features/sales/SalesList.tsx',
      `import { Dialog } from '@ui-sdk/react/dialog'\nexport { Dialog }`,
    )
    const goodWrapper = lintSnippet(
      'prefer-ui-wrappers',
      'src/components/ui/dialog.tsx',
      `import { Dialog } from '@ui-sdk/react/dialog'\nexport { Dialog }`,
    )
    const goodToast = lintSnippet(
      'prefer-ui-wrappers',
      'src/components/Toast.tsx',
      `import { ToastProvider } from '@ui-sdk/react/toast'\nexport { ToastProvider }`,
    )
    expect(bad).toHaveLength(1)
    expect(bad[0].message).toContain('@/components/ui/*')
    expect(goodWrapper).toHaveLength(0)
    expect(goodToast).toHaveLength(0)
  })

  test('no-browser-storage flags localStorage, sessionStorage, and indexedDB', () => {
    const bad = lintSnippet(
      'no-browser-storage',
      'src/lib/auth.ts',
      `export function read() { return localStorage.getItem('token') ?? window.sessionStorage.getItem('id') ?? indexedDB.databases() }`,
    )
    const good = lintSnippet(
      'no-browser-storage',
      'src/lib/auth.ts',
      `export function read(config: { sessionStorageFactory?: () => void }) { return config.sessionStorageFactory }`,
    )
    expect(bad).toHaveLength(3)
    expect(bad[0].message).toContain('BFF session cookie')
    expect(good).toHaveLength(0)
  })

  test('no-preview-import-in-live flags imports from features/preview outside preview and components', () => {
    const badAlias = lintSnippet(
      'no-preview-import-in-live',
      'src/features/sales/SalesList.tsx',
      `import { sampleSales } from '@/features/preview/sales'\nexport { sampleSales }`,
    )
    const badRelative = lintSnippet(
      'no-preview-import-in-live',
      'src/features/sales/SalesList.tsx',
      `import { sampleSales } from '../preview/sales'\nexport { sampleSales }`,
    )
    const goodInsidePreview = lintSnippet(
      'no-preview-import-in-live',
      'src/features/preview/View.tsx',
      `import { sampleSales } from './sales'\nexport { sampleSales }`,
    )
    expect(badAlias).toHaveLength(1)
    expect(badRelative).toHaveLength(1)
    expect(badAlias[0].message).toContain('features/preview')
    expect(goodInsidePreview).toHaveLength(0)
  })

  test('no-color-in-inline-style flags hex, functional colors, swatches, and named colors while allowing layout styles', () => {
    const bad = lintSnippet(
      'no-color-in-inline-style',
      'src/features/sales/Row.tsx',
      `export function Row() { return <div style={{ color: '#fff', background: 'oklch(0.5 0.1 200)', borderColor: 'var(--swatch-zinc-900)', fill: 'red' }} /> }`,
    )
    const good = lintSnippet(
      'no-color-in-inline-style',
      'src/features/sales/Row.tsx',
      `export function Row({ width }: { width: number }) { return <div style={{ width, flexGrow: 1, color: 'currentColor' }} /> }`,
    )
    expect(bad).toHaveLength(4)
    expect(bad[0].message).toContain('styles/primitives.css')
    expect(good).toHaveLength(0)
  })

  test('no-comments flags regular comments and TODO while allowing WHY: and TypeScript directives', () => {
    const bad = lintSnippet(
      'no-comments',
      'src/lib/view.ts',
      `// fetch members\n// TODO: clean up\n/* block comment */\nexport const x = 1`,
    )
    const good = lintSnippet(
      'no-comments',
      'src/lib/view.ts',
      `// WHY: Safari drops focus on detached popovers unless deferred one frame\n// @ts-expect-error intentional check\nexport const x = 1`,
    )
    expect(bad).toHaveLength(3)
    expect(bad[0].message).toContain('WHY:')
    expect(good).toHaveLength(0)
  })

  test('no-inline-disable flags inline lint suppressions while allowing WHY: and @ts-expect-error', () => {
    const bad = lintSnippet(
      'no-inline-disable',
      'src/lib/view.ts',
      `// oxlint-disable-next-line typescript/no-explicit-any\n// eslint-disable-next-line typescript/no-explicit-any\n// biome-ignore lint/suspicious/noExplicitAny: legacy\nexport const x = 1`,
    )
    const good = lintSnippet(
      'no-inline-disable',
      'src/lib/view.ts',
      `// WHY: Safari drops focus unless deferred one frame\n// @ts-expect-error intentional check\nexport const x = 1`,
    )
    expect(bad).toHaveLength(3)
    expect(bad[0].message).toContain('Fix the underlying lint issue instead')
    expect(good).toHaveLength(0)
  })

  test('no-use-effect flags React useEffect imports and calls while allowing external stores and ref callbacks', () => {
    const bad = lintSnippet(
      'no-use-effect',
      'src/components/View.tsx',
      `import * as React from 'react'\nimport { useEffect } from 'react'\nexport function View() { useEffect(() => {}, []); React.useEffect(() => {}, []); return null }`,
    )
    const good = lintSnippet(
      'no-use-effect',
      'src/components/View.tsx',
      `import { useSyncExternalStore } from 'react'\nexport function View() { useSyncExternalStore(() => () => {}, () => true, () => false); return <div ref={(el) => () => void el} /> }`,
    )
    expect(bad).toHaveLength(3)
    expect(bad[0].message).toContain('useEffect')
    expect(good).toHaveLength(0)
  })

  test('client-calls-bff flags fetch, direct Rails clients, server runtime imports, re-exports, and Rails URLs in client files', () => {
    const bad = lintSnippet(
      'client-calls-bff',
      'src/features/sales/SalesList.tsx',
      `import { createFlowfokusClient } from '@flowfokus/api'\nimport { callStaff } from '../../server/rails'\nexport { callStaff as leakedStaff } from '../../server/rails'\nexport * from '../../server/rails'\nexport { createFlowfokusClient as leakedClient } from '@flowfokus/api'\nexport async function load() { void callStaff; void createFlowfokusClient; return fetch('http://127.0.0.1:4000/staff/sales') }`,
    )
    const goodServerFn = lintSnippet(
      'client-calls-bff',
      'src/lib/staff.functions.ts',
      `import { callStaff } from '../server/rails'\nexport { callStaff }`,
    )
    const goodTypeImport = lintSnippet(
      'client-calls-bff',
      'src/components/AccessUnavailable.tsx',
      `import type { UnavailableReason } from '../server/access'\nexport type { UnavailableReason }\nexport type { OtherReason } from '../server/access'\nexport type * from '../server/access'`,
    )
    expect(bad).toHaveLength(7)
    expect(goodServerFn).toHaveLength(0)
    expect(goodTypeImport).toHaveLength(0)
  })

  test('use-generated-api-types flags hand-written OpenAPI schema types while allowing Schemas derivations', () => {
    const bad = lintSnippet(
      'use-generated-api-types',
      'src/features/members/types.ts',
      `export interface Member { id: string; name: string }\nexport type ProductKind = 'membership' | 'pass'`,
    )
    const good = lintSnippet(
      'use-generated-api-types',
      'src/features/members/types.ts',
      `import type { Schemas } from '@flowfokus/api'\nexport type Member = Schemas['Member']\nexport type ProductKind = Exclude<Schemas['ProductKind'], 'ticket'>`,
    )
    expect(bad).toHaveLength(2)
    expect(bad[0].message).toContain('Schemas["Member"]')
    expect(good).toHaveLength(0)
  })
})
