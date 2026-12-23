import { afterEach, describe, expect, it } from 'bun:test'
import type { runWorkosSync } from './run.ts'
import type { Effect } from 'effect'
import { closeTestPlatforms, createTestPlatform, CHAINSAW_ID } from '../../test/platform.ts'

const NOW = new Date('2026-12-14T04:00:00.000Z')
const BASE = 'https://workos-api.test'
const SECRET = 'operations-secret-for-tests-0123456789'
const KENNEDY_ID = '00000000-0000-4000-8000-000000000004'

type Json = Record<string, unknown>
type Result = Effect.Success<ReturnType<typeof runWorkosSync>>

const user = (id: string, extra: Json = {}) => ({
  id,
  email: `${id}@example.test`,
  first_name: id,
  last_name: null,
  updated_at: '2026-12-13T00:00:00.000Z',
  ...extra,
})
const membership = (id: string, userId: string, role: string, extra: Json = {}) => ({
  id,
  user_id: userId,
  organization_id: 'org_chainsaw',
  role: { slug: role },
  status: 'active',
  updated_at: '2026-12-13T00:00:00.000Z',
  ...extra,
})
const page = (data: Json[], after: unknown = null) => ({ data, list_metadata: { after } })

describe('WorkOS sync', () => {
  const originalFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = originalFetch
    closeTestPlatforms()
  })

  function setup(answer: (path: string, query: URLSearchParams) => Json | null) {
    globalThis.fetch = ((input: string) => {
      const url = new URL(input)
      const body = answer(url.pathname, url.searchParams)
      return Promise.resolve(new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 404 }))
    }) as typeof fetch
    const platform = createTestPlatform({
      now: () => NOW,
      env: { WORKOS_API_KEY: 'sk_test_mock', WORKOS_API_BASE_URL: BASE, OPERATIONS_SECRET: SECRET },
    })
    const sync = async (query = '?slug=chainsaw') => {
      const response = await platform.app.request(
        `/operations/workos-sync${query}`,
        { method: 'POST', headers: { 'Flowfokus-Operations-Secret': SECRET } },
        platform.env,
      )
      expect(response.status).toBe(200)
      return ((await response.json()) as { data: Result }).data
    }
    const staff = () =>
      platform.directory
        .query(
          `SELECT users.workos_id AS user, m.workos_id AS id, role, status FROM organization_memberships m
           JOIN users ON users.id = m.user_id
           WHERE organization_id = '${CHAINSAW_ID}' AND m.workos_deleted_at IS NULL ORDER BY 1`,
        )
        .all()
    return { ...platform, sync, staff }
  }

  const gym = (memberships: Json[], people: Json[]) => (path: string) => {
    if (path === '/organizations/org_chainsaw') return { id: 'org_chainsaw', name: 'Chainsaw' }
    if (path === '/user_management/organization_memberships') return page(memberships)
    if (path === '/user_management/users') return page(people)
    return null
  }

  it('adds new staff, updates changed staff, removes staff who left, and is safe to repeat', async () => {
    const { sync, staff, directory } = setup(
      gym(
        [membership('om_k', 'user_kennedy', 'manager'), membership('om_new', 'user_new', 'receptionist', { status: 'pending' })],
        [user('user_kennedy', { first_name: 'Ken' }), user('user_new')],
      ),
    )
    directory.exec(`
      INSERT INTO users (id, workos_id, email, created_at, updated_at)
        VALUES ('u-left', 'user_left', 'left@example.test', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
      INSERT INTO organization_memberships (id, organization_id, user_id, workos_id, role, created_at, updated_at)
        VALUES ('m-left', '${CHAINSAW_ID}', 'u-left', 'om_left', 'owner', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
    `)

    const first = await sync()
    expect(first.organizations).toMatchObject([{ slug: 'chainsaw', error: null }])
    expect(staff()).toEqual([
      { user: 'user_kennedy', id: 'om_k', role: 'manager', status: 'active' },
      { user: 'user_new', id: 'om_new', role: 'receptionist', status: 'pending' },
    ])
    expect(directory.query(`SELECT first_name AS n FROM users WHERE id = '${KENNEDY_ID}'`).get()).toEqual({ n: 'Ken' })
    expect(directory.query(`SELECT workos_deleted_at AS n FROM users WHERE id = 'u-left'`).get()).toEqual({
      n: NOW.toISOString(),
    })
    expect((await sync()).organizations).toEqual([{ slug: 'chainsaw', changes: 0, error: null }])
  })

  it('reads every page of staff', async () => {
    const { sync, staff } = setup((path, query) => {
      const answer = gym([], [user('user_kennedy'), user('user_two')])(path)
      if (path !== '/user_management/organization_memberships') return answer
      expect(query.get('statuses')).toBe('active,inactive,pending')
      return query.get('after')
        ? page([membership('om_2', 'user_two', 'manager')])
        : page([membership('om_k', 'user_kennedy', 'owner')], 'om_k')
    })
    await sync()
    expect(staff()).toHaveLength(2)
  })

  it('changes nothing when a list has no clear end, repeats a cursor, or a read fails', async () => {
    const broken: Json[] = [
      { data: [] },
      page([], 'om_1'),
      page([membership('om_x', 'user_x', 'owner')], 'om_again'),
      page([{ id: 'om_without_user' }]),
    ]
    for (const answer of broken) {
      const { sync, staff } = setup((path) =>
        path === '/user_management/organization_memberships' ? answer : gym([], [])(path),
      )
      const before = staff()
      const { organizations } = await sync()
      expect(organizations[0]?.error).toContain('incomplete')
      expect(staff()).toEqual(before)
    }
  })

  it('keeps a row that changed after the read began', async () => {
    const { sync, staff, directory } = setup(gym([], []))
    directory.exec(`UPDATE organization_memberships SET updated_at = '2026-12-14T04:00:01.000Z'`)
    const before = staff()
    await sync()
    expect(staff()).toEqual(before)
  })

  it('never restores a membership that was deleted', async () => {
    const { sync, staff, directory } = setup(
      gym([membership('om_gone', 'user_kennedy', 'owner')], [user('user_kennedy')]),
    )
    directory.exec(
      `UPDATE organization_memberships SET workos_id = 'om_gone', workos_deleted_at = '2026-12-13T00:00:00.000Z' WHERE user_id = '${KENNEDY_ID}'`,
    )
    await sync()
    expect(staff()).toEqual([])
  })

  it('marks the business deleted when WorkOS no longer has it', async () => {
    const { sync, directory } = setup(() => null)
    await sync()
    expect(
      directory.query(`SELECT workos_deleted_at AS n FROM organizations WHERE id = '${CHAINSAW_ID}'`).get(),
    ).toEqual({ n: NOW.toISOString() })
  })

  it('syncs only gyms whose last sync is old, and retries events that are due', async () => {
    const { sync, directory } = setup(gym([], [user('user_kennedy')]))
    directory.exec(`
      UPDATE organizations SET workos_synced_at = '2026-12-14T03:00:00.000Z';
      INSERT INTO workos_events (id, workos_id, event_type, subject_id, occurred_at, payload, status, attempts, created_at, updated_at)
      SELECT id, id, 'user.updated', 'user_kennedy', '2026-12-14T03:00:00.000Z',
        '{"data":{"id":"user_kennedy","first_name":"' || id || '"}}', status, attempts, updated_at, updated_at
      FROM (
        SELECT 'lost' AS id, 'pending' AS status, 1 AS attempts, '2026-12-14T03:50:00.000Z' AS updated_at
        UNION ALL SELECT 'fresh', 'pending', 1, '2026-12-14T03:59:00.000Z'
        UNION ALL SELECT 'waiting', 'failed', 5, '2026-12-14T03:40:00.000Z'
        UNION ALL SELECT 'given-up', 'failed', 20, '2026-12-13T00:00:00.000Z'
      );
    `)
    expect(await sync('')).toEqual({ events: { retried: 1, failed: 0 }, organizations: [] })
    expect(directory.query(`SELECT id FROM workos_events WHERE status = 'processed'`).all()).toEqual([{ id: 'lost' }])
    expect(directory.query(`SELECT first_name AS n FROM users WHERE id = '${KENNEDY_ID}'`).get()).toEqual({ n: 'lost' })
  })
})
