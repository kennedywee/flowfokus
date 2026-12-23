import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, gt, isNull } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { Hono } from 'hono'
import { Database } from '../../db/client.ts'
import { occurrences, products, programs } from '../../db/schema.ts'
import { loadProgramHostsMap } from '../../domain/bookings/index.ts'
import { requirePermission } from '../../auth.ts'
import { readJsonObject, requireIdempotencyKey } from '../../../http/idempotency.ts'
import { createProgram, loadProgramDetail, requireProgramHosts, updateProgram } from '../../domain/programs/index.ts'
import { type AppContext, effectHandler } from '../../runtime.ts'

export const staffProgramCrudRoutes = new Hono<AppContext>()

staffProgramCrudRoutes.get(
  '/programs',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = c.env.caller.organization
      const nowIso = DateTime.formatIso(yield* DateTime.now)

      const [orgPrograms, hostsMap, upcomingOccurrences, ticketProducts] = yield* Effect.all(
        [
          database.query((db) =>
            db
              .select()
              .from(programs)
              .where(eq(programs.organizationId, organization.id))
              .orderBy(asc(programs.name), asc(programs.id)),
          ),
          loadProgramHostsMap(organization.id),
          database.query((db) =>
            db
              .select({ programId: occurrences.programId })
              .from(occurrences)
              .where(
                and(
                  eq(occurrences.organizationId, organization.id),
                  isNull(occurrences.cancelledAt),
                  gt(occurrences.endsAt, nowIso),
                ),
              ),
          ),
          database.query((db) =>
            db
              .select({ id: products.id, programId: products.programId })
              .from(products)
              .where(and(eq(products.organizationId, organization.id), eq(products.kind, 'ticket'))),
          ),
        ],
      )
      const ticketOf = new Map(ticketProducts.map(({ id, programId }) => [programId, id]))

      const upcomingCount = new Map<string, number>()
      for (const occ of upcomingOccurrences) {
        upcomingCount.set(occ.programId, (upcomingCount.get(occ.programId) ?? 0) + 1)
      }

      const data: Schemas['ProgramListItem'][] = orgPrograms.map((program) => {
        const hosts = hostsMap.get(program.id) ?? []
        return {
          id: program.id,
          name: program.name,
          description: program.description,
          kind: program.kind,
          location_id: program.locationId,
          capacity: program.capacity,
          duration_minutes: program.durationMinutes,
          host_name: hosts.length > 0 ? hosts.map((h) => h.name).join(', ') : null,
          hosts,
          published: program.published,
          created_at: program.createdAt,
          upcoming_count: upcomingCount.get(program.id) ?? 0,
          ticket_product_id: ticketOf.get(program.id) ?? null,
        }
      })

      return c.json({ data })
    }),
  ),
)

staffProgramCrudRoutes.get(
  '/programs/:id',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = c.env.caller.organization
      const now = yield* DateTime.now
      const detail = yield* loadProgramDetail(organization, c.req.param('id'), now)
      return c.json({ data: detail })
    }),
  ),
)

staffProgramCrudRoutes.post(
  '/programs',
  requirePermission('programs:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      const idempotencyKey = yield* requireIdempotencyKey(c)
      const body = yield* readJsonObject(c)
      const hostIds = yield* requireProgramHosts(organization.id, body.host_ids)
      const now = yield* DateTime.now
      const { programId, created } = yield* createProgram(organization.id, idempotencyKey, body, hostIds, now)
      return c.json({ data: yield* loadProgramDetail(organization, programId, now) }, created ? 201 : 200)
    }),
  ),
)

staffProgramCrudRoutes.patch(
  '/programs/:id',
  requirePermission('programs:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      const programId = c.req.param('id')
      const body = yield* readJsonObject(c)
      const hostIds = yield* requireProgramHosts(organization.id, body.host_ids)
      const now = yield* DateTime.now
      yield* updateProgram(organization.id, programId, body, hostIds, now)
      return c.json({ data: yield* loadProgramDetail(organization, programId, now) })
    }),
  ),
)
