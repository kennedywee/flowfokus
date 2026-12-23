import { expect } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import type { Gym } from './gym.ts'

type Detail = Schemas['AppDetail']
type Page = Schemas['AppPageView']

export async function startLockers({ staff }: Gym) {
  const { status, data } = await staff<Detail>('POST', '/staff/apps', { blueprint: 'locker-rentals' })
  expect(status).toBe(201)
  return { detail: data, path: `/staff/apps/${data.app.id}`, manifest: data.draft! }
}

export async function openLockers(gym: Gym) {
  const { path, manifest } = await startLockers(gym)
  const { status, data } = await gym.staff<Detail>('POST', `${path}/apply`, { revision: 1 })
  expect(status).toBe(200)
  const page = async (query = '') => (await gym.staff<Page>('GET', `/staff/app-pages/locker-rentals/lockers${query}`)).data
  const table = (await page()).blocks.find((block) => block.table)!.table!
  return { path, manifest, detail: data, page, entries: `/staff/objects/${table.object_id}/entries` }
}
