import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_DOC_LINES, lengthFindings, linkFindings, localLinks } from './docs-check.mjs'

test('flags a doc over the line limit and accepts one at it', () => {
  const atLimit = Array.from({ length: MAX_DOC_LINES }, (_, index) => `line ${index}`).join('\n')
  assert.deepEqual(lengthFindings(`${atLimit}\n`, 'docs/ok.md'), [])
  assert.match(lengthFindings(`${atLimit}\nextra`, 'docs/long.md')[0], /docs\/long.md: 151 lines/)
})

test('collects relative links and skips URLs, anchors, and code', () => {
  const source = [
    '[Domain](domain.md#sale) [Site](https://example.com) [Top](#top) [Mail](mailto:a@b.c)',
    '`[Not](inline.md)`',
    '```md',
    '[Not](fenced.md)',
    '```',
    '[Design](../apps/portal/DESIGN.md)',
    '[Titled](titled.md "A title")',
  ].join('\n')
  assert.deepEqual(localLinks(source), ['domain.md', '../apps/portal/DESIGN.md', 'titled.md'])
})

test('reports links to missing files', () => {
  const exists = path => path.endsWith('/docs/domain.md')
  assert.deepEqual(linkFindings('[Domain](domain.md) [Gone](sprint-1.md)', '/repo/docs/README.md', exists), [
    '/repo/docs/README.md: broken link to sprint-1.md',
  ])
})
