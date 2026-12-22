import { and, eq, inArray } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import type { UserRow } from '../../../directory/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { memberLinkCodes, members } from '../../db/schema.ts'
import { loadMemberById } from '../bookings/index.ts'
import { CODE_LIFETIME_DAYS, digestLinkCode, expireActiveMemberLinkCodes, generateLinkCode } from './codes.ts'

export const issueLinkCode = Effect.fn('MemberLinks.issueLinkCode')(function* (
  organizationId: string,
  memberId: string,
  actorUserId: string,
  now: DateTime.Utc,
) {
  const database = yield* Database
  const member = yield* loadMemberById(organizationId, memberId)
  if (member.userId) {
    return yield* apiError(
      422,
      'member_already_linked',
      `${member.name} is already linked to a sign-in. Unlink first to issue a new code.`,
    )
  }

  const nowIso = DateTime.formatIso(now)
  const expiresAt = DateTime.formatIso(DateTime.add(now, { days: CODE_LIFETIME_DAYS }))
  const code = generateLinkCode()
  const { current: codeDigest } = yield* digestLinkCode(code)

  yield* expireActiveMemberLinkCodes(organizationId, member.id, nowIso)
  yield* database.query((db) =>
    db.insert(memberLinkCodes).values({
      id: crypto.randomUUID(),
      organizationId,
      memberId: member.id,
      createdByUserId: actorUserId,
      codeDigest,
      expiresAt,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
  )
  return { member_id: member.id, code, expires_at: expiresAt }
}, transact)

export const unlinkMember = Effect.fn('MemberLinks.unlinkMember')(function* (
  organizationId: string,
  memberId: string,
  nowIso: string,
) {
  const database = yield* Database
  const member = yield* loadMemberById(organizationId, memberId)
  yield* expireActiveMemberLinkCodes(organizationId, member.id, nowIso)
  yield* database.query((db) =>
    db.update(members).set({ userId: null, updatedAt: nowIso }).where(eq(members.id, member.id)),
  )
  return { ...member, userId: null }
}, transact)

export const redeemLinkCode = Effect.fn('MemberLinks.redeemLinkCode')(function* (
  organization: { id: string; name: string },
  user: UserRow,
  code: string,
  nowIso: string,
) {
  const database = yield* Database
  const { current, previous } = yield* digestLinkCode(code)
  const [match] = yield* database.query((db) =>
    db
      .select({ record: memberLinkCodes, member: members })
      .from(memberLinkCodes)
      .innerJoin(members, and(eq(members.id, memberLinkCodes.memberId), eq(members.organizationId, organization.id)))
      .where(and(eq(memberLinkCodes.organizationId, organization.id), inArray(memberLinkCodes.codeDigest, previous ? [current, previous] : [current])))
      .limit(1),
  )
  if (!match || match.record.usedAt !== null || match.record.expiresAt <= nowIso) {
    return yield* apiError(
      422,
      'link_code_invalid',
      'This code is not valid or has expired. Ask the front desk for a new code.',
    )
  }
  const { record, member } = match
  if (member.userId) {
    return yield* apiError(
      422,
      'member_already_linked',
      'This member record is already linked to another sign-in. Ask the front desk.',
    )
  }

  const [alreadyLinked] = yield* database.query((db) =>
    db
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.organizationId, organization.id), eq(members.userId, user.id)))
      .limit(1),
  )
  if (alreadyLinked) {
    return yield* apiError(
      422,
      'member_already_linked',
      `Your sign-in is already linked to a member of ${organization.name}.`,
    )
  }

  yield* database.batch((db) => [
    db
      .update(memberLinkCodes)
      .set({ usedAt: nowIso, usedByUserId: user.id, updatedAt: nowIso })
      .where(eq(memberLinkCodes.id, record.id)),
    db.update(members).set({ userId: user.id, updatedAt: nowIso }).where(eq(members.id, member.id)),
  ])
  return { ...member, userId: user.id }
}, transact)
