#!/usr/bin/env node
const [slug] = process.argv.slice(2)
const baseUrl = process.env.BACKEND_URL
const secret = process.env.OPERATIONS_SECRET

if (!baseUrl || !secret) {
  console.error('Set BACKEND_URL and OPERATIONS_SECRET.')
  process.exit(1)
}

async function migratePage(query) {
  const url = new URL('/operations/migrations', baseUrl)
  for (const [name, value] of Object.entries(query)) if (value) url.searchParams.set(name, value)
  const response = await fetch(url, { method: 'POST', headers: { 'Flowfokus-Operations-Secret': secret } })
  if (!response.ok) throw new Error(`The backend answered ${response.status}: ${await response.text()}`)
  return response.json()
}

let seen = 0
const failed = []
let after = null
do {
  const page = await migratePage({ slug, after })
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
