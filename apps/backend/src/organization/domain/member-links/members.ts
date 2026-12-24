import { and, eq, sql } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import type { OrganizationRow } from '../../../directory/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { type MemberRow, members } from '../../db/schema.ts'
import { startForNewMember } from '../automations/index.ts'
import { loadMemberById } from '../bookings/index.ts'
import { byMember, byStaff } from '../events/index.ts'
import { checkDetails, readBirthday, readEmail, readName } from './details.ts'

const invalid = (errors: Record<string, string[]>) => apiError(422, 'validation_failed', 'Member is invalid.', errors)

const findByEmail = Effect.fnUntraced(function* (organizationId: string, email: string) {
  const database = yield* Database
  const [member] = yield* database.query((db) =>
    db
      .select()
      .from(members)
      .where(and(eq(members.organizationId, organizationId), sql`lower(${members.email}) = ${email}`))
      .limit(1),
  )
  return member
})

const saveMember = Effect.fnUntraced(function* (member: MemberRow, change: Partial<MemberRow>, nowIso: string) {
  const database = yield* Database
  const next = { ...change, updatedAt: nowIso }
  const own = and(eq(members.organizationId, member.organizationId), eq(members.id, member.id))
  yield* database.query((db) => db.update(members).set(next).where(own))
  return { ...member, ...next }
})

export const createMember = Effect.fn('Members.create')(function* (
  organizationId: string,
  input: { name: unknown; email: unknown; userId?: string; addedByUserId?: string },
  nowIso: string,
) {
  const details = { name: readName(input.name), email: readEmail(input.email) }
  const errors = checkDetails(details)
  if (Object.keys(errors).length > 0) return yield* invalid(errors)
  if (yield* findByEmail(organizationId, details.email)) {
    return yield* invalid({ email: ['is already used by another member'] })
  }
  const member: MemberRow = {
    id: crypto.randomUUID(),
    organizationId,
    userId: input.userId ?? null,
    ...details,
    signInBlockedAt: null,
    birthday: null,
    marketingOptOutAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  }
  const database = yield* Database
  yield* database.query((db) => db.insert(members).values(member))
  const actor = input.addedByUserId === undefined ? byMember(member.id) : byStaff(input.addedByUserId)
  yield* startForNewMember(organizationId, member.id, { actor, nowIso })
  return member
}, transact)

export const updateMember = Effect.fn('Members.update')(function* (
  organizationId: string,
  memberId: string,
  body: Record<string, unknown>,
  nowIso: string,
) {
  const member = yield* loadMemberById(organizationId, memberId)
  const name = body.name === undefined ? member.name : readName(body.name)
  const email = body.email === undefined ? member.email : readEmail(body.email)
  const birthday = body.birthday === undefined ? member.birthday : readBirthday(body.birthday, nowIso)
  const optOut = body.marketing_opt_out ?? member.marketingOptOutAt !== null
  const errors = checkDetails({ name, email })
  if (birthday === undefined) errors.birthday = ['is not a valid date in the past']
  if (!Predicate.isBoolean(optOut)) errors.marketing_opt_out = ['must be true or false']
  if (birthday === undefined || Object.keys(errors).length > 0) return yield* invalid(errors)
  const marketingOptOutAt = optOut ? (member.marketingOptOutAt ?? nowIso) : null
  const holder = yield* findByEmail(organizationId, email.toLowerCase())
  if (holder && holder.id !== member.id) return yield* invalid({ email: ['is already used by another member'] })
  const sameEmail = email.toLowerCase() === member.email.toLowerCase()
  const signInBlockedAt = sameEmail ? member.signInBlockedAt : null
  return yield* saveMember(member, { name, email, birthday, marketingOptOutAt, signInBlockedAt }, nowIso)
}, transact)

export const unlinkMember = Effect.fn('Members.unlink')(function* (organizationId: string, memberId: string, nowIso: string) {
  const member = yield* loadMemberById(organizationId, memberId)
  return yield* saveMember(member, { userId: null, signInBlockedAt: nowIso }, nowIso)
}, transact)

export const allowSignIn = Effect.fn('Members.allowSignIn')(function* (organizationId: string, memberId: string, nowIso: string) {
  const member = yield* loadMemberById(organizationId, memberId)
  return yield* saveMember(member, { signInBlockedAt: null }, nowIso)
}, transact)

export const joinGym = Effect.fn('Members.join')(function* (
  organization: Pick<OrganizationRow, 'id' | 'name' | 'published'>,
  user: { id: string; verifiedEmail: string },
  name: unknown,
  nowIso: string,
) {
  const database = yield* Database
  const [linked] = yield* database.query((db) =>
    db
      .select()
      .from(members)
      .where(and(eq(members.organizationId, organization.id), eq(members.userId, user.id)))
      .limit(1),
  )
  if (linked) return linked

  const email = readEmail(user.verifiedEmail)
  const known = yield* findByEmail(organization.id, email)
  if (known) {
    if (known.userId || known.signInBlockedAt) {
      return yield* apiError(422, 'join_refused', `This email cannot open an account at ${organization.name}. Ask the front desk.`)
    }
    return yield* saveMember(known, { userId: user.id }, nowIso)
  }
  if (!organization.published) {
    return yield* apiError(422, 'join_refused', `${organization.name} does not take new members online yet.`)
  }
  return yield* createMember(organization.id, { name, email, userId: user.id }, nowIso)
}, transact)
