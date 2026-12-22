import { createHmac } from 'node:crypto'
import { and, eq, gt, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { memberLinkCodes } from '../../db/schema.ts'
import { ApiEnv } from '../../../env.ts'

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const CODE_LENGTH = 12
const DEFAULT_LINK_SECRET = 'flowfokus-member-link-local-secret'

export const CODE_LIFETIME_DAYS = 7

export function generateLinkCode(): string {
  const bytes = new Uint8Array(CODE_LENGTH)
  crypto.getRandomValues(bytes)
  let raw = ''
  for (const byte of bytes) {
    raw += CODE_ALPHABET[byte % CODE_ALPHABET.length] ?? '2'
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`
}

export const digestLinkCode = Effect.fn('MemberLinks.digestLinkCode')(function* (code: string) {
  const env = yield* ApiEnv
  const normalized = code.toUpperCase().replace(/[^0-9A-Z]/g, '')
  return createHmac('sha256', env.WORKER_SECRET || DEFAULT_LINK_SECRET)
    .update(`member-link:${normalized}`)
    .digest('hex')
})

export const expireActiveMemberLinkCodes = Effect.fn('MemberLinks.expireActive')(function* (
  organizationId: string,
  memberId: string,
  nowIso: string,
) {
  const database = yield* Database
  yield* database.query((db) =>
    db
      .update(memberLinkCodes)
      .set({ expiresAt: nowIso, updatedAt: nowIso })
      .where(
        and(
          eq(memberLinkCodes.organizationId, organizationId),
          eq(memberLinkCodes.memberId, memberId),
          isNull(memberLinkCodes.usedAt),
          gt(memberLinkCodes.expiresAt, nowIso),
        ),
      ),
  )
})
