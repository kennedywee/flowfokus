import { createHmac } from 'node:crypto'
import { and, eq, gt, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { memberLinkCodes } from '../../db/schema.ts'
import { ApiEnv, isLocalEnv } from '../../../env.ts'
import { apiError } from '../../../http/errors.ts'
import { usableSecret } from '../../../http/secrets.ts'

const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const CODE_LENGTH = 12
const LOCAL_LINK_SECRET = 'flowfokus-member-link-local-secret'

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

// WHY: The first digest uses the current secret. The second keeps codes made before a secret rotation valid.
export const digestLinkCode = Effect.fn('MemberLinks.digestLinkCode')(function* (code: string) {
  const env = yield* ApiEnv
  const secret = usableSecret(env.WORKER_SECRET) ?? (isLocalEnv(env) ? LOCAL_LINK_SECRET : null)
  if (!secret) return yield* apiError(503, 'auth_unavailable', 'Link codes are not configured.')
  const normalized = code.toUpperCase().replace(/[^0-9A-Z]/g, '')
  const digest = (key: string) => createHmac('sha256', key).update(`member-link:${normalized}`).digest('hex')
  const previous = usableSecret(env.WORKER_SECRET_PREVIOUS)
  return { current: digest(secret), previous: previous ? digest(previous) : null }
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
