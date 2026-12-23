import { afterEach, expect, it } from 'bun:test'
import { closeGyms, createGym, MEMBER_ID, recordSale } from '../test/gym.ts'
import { CHAINSAW_ID, IRONGATE_ID } from '../test/platform.ts'

afterEach(closeGyms)

it('keeps the records of each business in its own database', async () => {
  const gym = await createGym()
  await recordSale(gym)
  const names = (id: string) => gym.organization(id).sqlite.query('SELECT id FROM members').values().flat()
  expect(names(CHAINSAW_ID)).toContain(MEMBER_ID)
  expect(names(IRONGATE_ID)).not.toContain(MEMBER_ID)
  expect(gym.organization(IRONGATE_ID).sqlite.query('SELECT count(*) FROM sales').values()).toEqual([[0]])
})
