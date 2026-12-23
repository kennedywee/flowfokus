import type { Permission } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import type { Context } from 'hono'
import type { UserRow } from '../directory/schema.ts'
import { type ApiError, apiError } from '../http/errors.ts'
import type { Caller, StaffCaller } from './caller.ts'
import { Database } from './db/client.ts'
import { type MemberRow, members } from './db/schema.ts'
import { type AppContext, effectMiddleware } from './runtime.ts'

const wrongArea = () => apiError(500, 'internal_error', 'Something went wrong.')

export const requireArea = (area: Caller['area']) =>
  effectMiddleware((c) => (c.env.caller.area === area ? Effect.void : Effect.fail(wrongArea())))

export const requirePermission = (permission: Permission) =>
  effectMiddleware((c) =>
    getStaff(c).pipe(
      Effect.filterOrFail(
        (staff) => staff.permissions.includes(permission),
        () => apiError(403, 'forbidden', `This action needs the ${permission} permission.`),
      ),
      Effect.asVoid,
    ),
  )

export const requireMember = effectMiddleware((c) =>
  Effect.gen(function* () {
    const { organization } = c.env.caller
    const user = yield* getActor(c)
    const database = yield* Database
    const [member] = yield* database.query((db) =>
      db
        .select()
        .from(members)
        .where(and(eq(members.organizationId, organization.id), eq(members.userId, user.id)))
        .limit(1),
    )
    if (!member) {
      return yield* apiError(
        403,
        'member_not_linked',
        `Your sign-in is not linked to a member of ${organization.name} yet. Enter the code from the front desk.`,
      )
    }
    c.set('member', member)
  }),
)

export function getStaff(c: Context<AppContext>): Effect.Effect<StaffCaller, ApiError> {
  const { caller } = c.env
  return caller.area === 'staff' ? Effect.succeed(caller) : Effect.fail(wrongArea())
}

export function getActor(c: Context<AppContext>): Effect.Effect<UserRow, ApiError> {
  const { caller } = c.env
  return caller.area === 'public' ? Effect.fail(wrongArea()) : Effect.succeed(caller.user)
}

export function getMember(c: Context<AppContext>): Effect.Effect<MemberRow, ApiError> {
  const member = c.get('member')
  return member ? Effect.succeed(member) : Effect.fail(wrongArea())
}
