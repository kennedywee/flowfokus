import { Predicate } from 'effect'

const MAX_KEY = 60
const KEY_RE = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/

export const isKey = (value: unknown): value is string =>
  Predicate.isString(value) && value.length <= MAX_KEY && KEY_RE.test(value)

export function freeKey(name: string, fallback: string, taken: ReadonlySet<string>): string {
  const plain = name
    .normalize('NFKD')
    .replace(/\p{Mn}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_KEY - 5)
    .replace(/^-+|-+$/g, '')
  const base = plain || fallback
  if (!taken.has(base)) return base
  let n = 2
  while (taken.has(`${base}-${n}`)) n += 1
  return `${base}-${n}`
}
