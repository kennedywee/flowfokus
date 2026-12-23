import type { Schemas } from '@flowfokus/api'
import { DateTime, Effect } from 'effect'
import { Hono } from 'hono'
import { joinGym } from '../../domain/member-links/index.ts'
import { loadMemberDetail } from '../../domain/serializers/index.ts'
import { getMember, requireMember } from '../../auth.ts'
import { apiError } from '../../../http/errors.ts'
import { readJsonObject } from '../../../http/idempotency.ts'
import { type AppContext, effectHandler } from '../../runtime.ts'

export const memberAccountRoutes = new Hono<AppContext>()

memberAccountRoutes.post(
  '/join',
  effectHandler((c) =>
    Effect.gen(function* () {
      const { caller } = c.env
      if (caller.area !== 'member' || !caller.verifiedEmail) {
        return yield* apiError(500, 'internal_error', 'Something went wrong.')
      }
      const { organization, user, verifiedEmail } = caller
      const body = yield* readJsonObject(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const member = yield* joinGym(organization, { id: user.id, verifiedEmail }, body.name, nowIso)
      const { account } = yield* loadMemberDetail(organization.id, member, nowIso)
      return c.json({ data: account })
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
      const organization = c.env.caller.organization
      const member = yield* getMember(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const { account } = yield* loadMemberDetail(organization.id, member, nowIso)
      return c.json({ data: account })
    }),
  ),
)
