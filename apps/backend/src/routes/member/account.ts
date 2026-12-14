import type { Schemas } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Database, mapGuardError } from '../../db/client.ts'
import { memberLinkCodes, members } from '../../db/schema.ts'
import { digestLinkCode } from '../../domain/member-links/index.ts'
import { loadMemberDetail } from '../../domain/serializers/index.ts'
import type { AppContext } from '../../env.ts'
import { getActor, getMember, getStaffOrganization, requireMember, requireMemberUser } from '../../http/auth.ts'
import { apiError } from '../../http/errors.ts'
import { readJsonObject } from '../../http/idempotency.ts'
import { rateLimit } from '../../http/rate-limit.ts'
import { effectHandler } from '../../http/runtime.ts'

export const memberAccountRoutes = new Hono<AppContext>()

memberAccountRoutes.post(
  '/link',
  requireMemberUser,
  rateLimit('MEMBER_LINK_RATE_LIMIT', (c) => c.get('user')?.id),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const user = yield* getActor(c)
      const body = yield* readJsonObject(c)
      const code = Predicate.isString(body.code) ? body.code : ''
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const digest = yield* digestLinkCode(code)

      const codeRows = yield* database.query((db) =>
        db
          .select()
          .from(memberLinkCodes)
          .where(and(eq(memberLinkCodes.organizationId, organization.id), eq(memberLinkCodes.codeDigest, digest)))
          .limit(1),
      )
      const record = codeRows[0]
      if (!record || record.usedAt !== null || record.expiresAt <= nowIso) {
        return yield* apiError(
          422,
          'link_code_invalid',
          'This code is not valid or has expired. Ask the front desk for a new code.',
        )
      }

      const memberRows = yield* database.query((db) =>
        db
          .select()
          .from(members)
          .where(and(eq(members.organizationId, organization.id), eq(members.id, record.memberId)))
          .limit(1),
      )
      const member = memberRows[0]
      if (!member) {
        return yield* apiError(
          422,
          'link_code_invalid',
          'This code is not valid or has expired. Ask the front desk for a new code.',
        )
      }
      if (member.userId) {
        return yield* apiError(
          422,
          'member_already_linked',
          'This member record is already linked to another sign-in. Ask the front desk.',
        )
      }

      const alreadyLinked = yield* database.query((db) =>
        db
          .select({ id: members.id })
          .from(members)
          .where(and(eq(members.organizationId, organization.id), eq(members.userId, user.id)))
          .limit(1),
      )
      if (alreadyLinked[0]) {
        return yield* apiError(
          422,
          'member_already_linked',
          `Your sign-in is already linked to a member of ${organization.name}.`,
        )
      }

      yield* database
        .batch((db) => [
          db
            .update(memberLinkCodes)
            .set({ usedAt: nowIso, usedByUserId: user.id, updatedAt: nowIso })
            .where(eq(memberLinkCodes.id, record.id)),
          db.update(members).set({ userId: user.id, updatedAt: nowIso }).where(eq(members.id, member.id)),
        ])
        .pipe(
          mapGuardError('link_code_used', () =>
            apiError(422, 'link_code_invalid', 'This code is not valid or has expired. Ask the front desk for a new code.'),
          ),
          mapGuardError('member_already_linked', () =>
            apiError(422, 'member_already_linked', 'This member record is already linked to another sign-in. Ask the front desk.'),
          ),
          mapGuardError('members.organization_id, members.user_id', () =>
            apiError(422, 'member_already_linked', `Your sign-in is already linked to a member of ${organization.name}.`),
          ),
        )

      const { account } = yield* loadMemberDetail(organization.id, { ...member, userId: user.id }, nowIso)
      return c.json({ data: account }, 201)
    }),
  ),
)

memberAccountRoutes.get(
  '/profile',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const member = yield* getMember(c)
      const data: Schemas['Member'] = {
        id: member.id,
        name: member.name,
        email: member.email,
        created_at: member.createdAt,
      }
      return c.json({ data })
    }),
  ),
)

memberAccountRoutes.get(
  '/account',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const member = yield* getMember(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const { account } = yield* loadMemberDetail(organization.id, member, nowIso)
      return c.json({ data: account })
    }),
  ),
)
