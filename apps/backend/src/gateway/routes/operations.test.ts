import { afterEach, describe, expect, it } from 'bun:test'
import type { SchemaStatus } from '../../organization/db/migrator.ts'
import { closeTestPlatforms, createTestPlatform, IRONGATE_ID } from '../../test/platform.ts'

const SECRET = 'operations-secret-for-tests-0123456789'

afterEach(closeTestPlatforms)

type Report = { data: { slug: string; version: string | null; error: string | null }[]; next: string | null }

async function migrate(query = '', secret = SECRET, configured: string | undefined = SECRET) {
  const { app, env } = createTestPlatform({ env: { OPERATIONS_SECRET: configured } })
  const { ORGANIZATIONS } = env
  env.ORGANIZATIONS = {
    getByName: (id) =>
      id === IRONGATE_ID
        ? {
            handle: () => Promise.reject(new Error('Migration 0001_x failed: disk trouble')),
            standingShapeVersions: () => Promise.resolve([]),
            runAgentTool: () => Promise.reject(new Error('Migration 0001_x failed: disk trouble')),
            status: (): Promise<SchemaStatus> => Promise.reject(new Error('Migration 0001_x failed: disk trouble')),
          }
        : ORGANIZATIONS.getByName(id),
  }
  const headers = { 'Flowfokus-Operations-Secret': secret }
  const response = await app.request(`/operations/migrations${query}`, { method: 'POST', headers }, env)
  return { status: response.status, body: (await response.json()) as Report }
}

describe('POST /operations/migrations', () => {
  it('reports the version or the failure of every business', async () => {
    const { status, body } = await migrate()
    expect(status).toBe(200)
    expect(body.next).toBeNull()
    expect(body.data).toMatchObject([
      { slug: 'chainsaw', version: expect.any(String), error: null },
      { slug: 'irongate', version: null, error: 'Migration 0001_x failed: disk trouble' },
      { slug: 'sunrise', version: expect.any(String), error: null },
    ])
  })

  it('moves one business first', async () => {
    const { body } = await migrate('?slug=chainsaw')
    expect(body.data.map(({ slug }) => slug)).toEqual(['chainsaw'])
  })

  it('stays hidden without the right secret', async () => {
    expect((await migrate('', 'wrong')).status).toBe(404)
    expect((await migrate('', '', '')).status).toBe(404)
    expect((await migrate('', 'short', 'short')).status).toBe(404)
  })
})
