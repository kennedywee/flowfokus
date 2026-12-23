#!/usr/bin/env node
// Runs one read-only query on the local data. The first argument is a business's slug, or "directory".
// Prints one line per row, with | between values.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const STATE = join(import.meta.dirname, '../.wrangler/state/v3')
const OWNED_TABLES = ['locations', 'members', 'products', 'sale_numbering']
const [target, query] = process.argv.slice(2)
if (!target || !query) {
  console.error('Usage: query.mjs <gym slug | directory> "<SQL>"')
  process.exit(1)
}

const open = (folder) =>
  readdirSync(join(STATE, folder))
    .filter((name) => name.endsWith('.sqlite') && name !== 'metadata.sqlite')
    .map((name) => new DatabaseSync(join(STATE, folder, name), { readOnly: true }))
const has = (db, table) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)

const directory = open('d1/miniflare-D1DatabaseObject').find((db) => has(db, 'organizations'))
if (!directory) throw new Error('No local directory. Run db:prepare:local first.')

function openGym(slug) {
  const gym = directory.prepare('SELECT id FROM organizations WHERE slug = ?').get(slug)
  if (!gym) throw new Error(`No gym is named ${slug}.`)
  const found = open('do/flowfokus-backend-OrganizationObject').find((db) =>
    OWNED_TABLES.some(
      (table) => has(db, table) && db.prepare(`SELECT 1 FROM ${table} WHERE organization_id = ? LIMIT 1`).get(gym.id),
    ),
  )
  if (!found) throw new Error(`${slug} has no records yet. Open it in the portal first.`)
  return found
}

const db = target === 'directory' ? directory : openGym(target)
for (const row of db.prepare(query).all()) console.log(Object.values(row).join('|'))
