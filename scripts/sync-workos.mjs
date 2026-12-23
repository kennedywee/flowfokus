#!/usr/bin/env node
// Retries due WorkOS events, then syncs one business, or every business whose last sync is old.
import { callOperation } from './operations.mjs'

const [slug] = process.argv.slice(2)
const { events, organizations } = (await callOperation('/operations/workos-sync', { slug })).data

console.log(`Events: ${events.retried} retried, ${events.failed} failed.`)
for (const { slug: name, changes, error } of organizations) {
  console.log(error ? `FAILED  ${name}: ${error}` : `ok      ${name}: ${changes} changed`)
}
if (organizations.length === 0) console.log(slug ? `No business is named ${slug}.` : 'No business is due.')
const failed = events.failed > 0 || organizations.some(({ error }) => error) || (slug && organizations.length === 0)
process.exit(failed ? 1 : 0)
