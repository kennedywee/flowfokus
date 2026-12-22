import { asc, eq, gt } from 'drizzle-orm'
import { Effect } from 'effect'
import { Hono, type MiddlewareHandler } from 'hono'
import { Directory } from '../../directory/client.ts'
import { organizations } from '../../directory/schema.ts'
import { ApiEnv } from '../../env.ts'
import { jsonError } from '../../http/errors.ts'
import { matchesSecret } from '../../http/secrets.ts'
import type { OrganizationNamespace } from '../../organization/caller.ts'
import { effectHandler, type GatewayContext } from '../runtime.ts'
import { runWorkosSync } from '../workos-sync/run.ts'

const PAGE_SIZE = 25

export const operationsRoutes = new Hono<GatewayContext>()

const requireOperationsSecret: MiddlewareHandler<GatewayContext> = async (c, next) => {
  if (!matchesSecret(c.req.header('Flowfokus-Operations-Secret'), c.env.OPERATIONS_SECRET)) {
    return jsonError(c, 404, 'not_found', 'The record was not found.')
  }
  await next()
}

const wakeOrganization = (namespace: OrganizationNamespace, { id, slug }: { id: string; slug: string }) =>
  Effect.promise(() =>
    namespace
      .getByName(id)
      .status()
      .then(
        ({ version, restore_point }) => ({ slug, version, restore_point, error: null }),
        (error: unknown) => ({
          slug,
          version: null,
          restore_point: null,
          error: error instanceof Error ? error.message : String(error),
        }),
      ),
  )

operationsRoutes.post(
  '/migrations',
  requireOperationsSecret,
  effectHandler((c) =>
    Effect.gen(function* () {
      const directory = yield* Directory
      const env = yield* ApiEnv
      const slug = c.req.query('slug')
      const after = c.req.query('after')
      const page = yield* directory.query((db) =>
        db
          .select({ id: organizations.id, slug: organizations.slug })
          .from(organizations)
          .where(slug ? eq(organizations.slug, slug) : after ? gt(organizations.slug, after) : undefined)
          .orderBy(asc(organizations.slug))
          .limit(PAGE_SIZE),
      )
      const data = yield* Effect.forEach(page, (organization) => wakeOrganization(env.ORGANIZATIONS, organization), {
        concurrency: 5,
      })
      const next = !slug && page.length === PAGE_SIZE ? page.at(-1)!.slug : null
      return c.json({ data, next })
    }),
  ),
)

operationsRoutes.post(
  '/workos-sync',
  requireOperationsSecret,
  effectHandler((c) => runWorkosSync({ slug: c.req.query('slug') }).pipe(Effect.map((data) => c.json({ data })))),
)
