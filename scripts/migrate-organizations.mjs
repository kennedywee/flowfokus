#!/usr/bin/env node
import { callOperation } from './operations.mjs'

const [slug] = process.argv.slice(2)

let seen = 0
const failed = []
let after = null
do {
  const page = await callOperation('/operations/migrations', { slug, after })
  for (const { slug: name, version, restore_point: restorePoint, error } of page.data) {
    seen += 1
    if (error) failed.push(name)
    console.log(error ? `FAILED  ${name}: ${error}` : `ok      ${name} ${version}${restorePoint ? ` (restore point ${restorePoint})` : ''}`)
  }
  after = page.next
} while (after)

if (slug && seen === 0) failed.push(slug)
console.log(`${seen - failed.length} of ${seen} organizations are on the current schema.`)
process.exit(failed.length > 0 ? 1 : 0)
