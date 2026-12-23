import { Effect } from 'effect'
import type { Context } from 'hono'
import { getStaff } from '../auth.ts'
import { loadOccurrenceRoster } from '../domain/bookings/index.ts'
import { addFormsToRoster } from '../domain/forms/index.ts'
import type { AppContext } from '../runtime.ts'

export const loadStaffRoster = Effect.fn('Staff.loadStaffRoster')(function* (
  c: Context<AppContext>,
  occurrenceId: string,
  nowIso: string,
) {
  const { organization, permissions } = yield* getStaff(c)
  const roster = yield* loadOccurrenceRoster(organization.id, occurrenceId, nowIso)
  return c.get('hasForms') && permissions.includes('members:read')
    ? yield* addFormsToRoster(organization.id, roster)
    : roster
})
