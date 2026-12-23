import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { closeGyms, createGym } from '../test/gym.ts'

afterEach(closeGyms)

const benefits = [{ kind: 'gym_access', name: 'Gym access' }]
const variant = (name: string | null) => ({ name, benefits })

async function setup() {
  const { staff } = await createGym()
  const create = (variants: unknown[]) =>
    staff<Schemas['StaffProduct']>('POST', '/staff/products', { name: 'Membership', variants })
  const change = (id: string, variants: unknown[]) =>
    staff<Schemas['StaffProduct']>('PATCH', `/staff/products/${id}`, { variants })
  return { staff, create, change }
}

describe('product variants', () => {
  it.each([
    ['names that differ only by case', [variant('Standard'), variant('standard')]],
    ['a missing name', [variant('Standard'), variant(null)]],
    ['eleven variants', Array.from({ length: 11 }, (_, n) => variant(`Tier ${n}`))],
    ['a variant without benefits', [{ name: 'Empty' }]],
  ])('refuses %s', async (_, variants) => {
    const { create } = await setup()
    expect(await create(variants)).toMatchObject({ status: 422, code: 'validation_failed' })
  })

  it('swaps two names and keeps a name that is left out', async () => {
    const { create, change } = await setup()
    const { data } = await create([variant('Adult'), variant('Student')])
    const [adult, student] = data.variants
    const swapped = await change(data.id, [
      { id: adult!.id, name: 'Student' },
      { id: student!.id, name: 'Adult' },
    ])
    expect(swapped.status).toBe(200)
    const names = (product: Schemas['StaffProduct']) => new Map(product.variants.map(({ id, name }) => [id, name]))
    expect(names(swapped.data)).toEqual(new Map([[adult!.id, 'Student'], [student!.id, 'Adult']]))
    const kept = await change(data.id, [{ id: adult!.id, benefits }])
    expect(names(kept.data).get(adult!.id)).toBe('Student')
  })

  it('refuses one variant listed twice', async () => {
    const { create, change } = await setup()
    const { data } = await create([variant('Adult'), variant('Student')])
    const { id } = data.variants[0]!
    const price = (amount_minor: number) => ({ id, price: { amount_minor, duration_days: 30 } })
    expect(await change(data.id, [price(1500), price(2000)])).toMatchObject({ status: 422, code: 'validation_failed' })
  })

  it('counts variants that the change leaves out', async () => {
    const { create, change } = await setup()
    const { data } = await create([variant('Adult'), variant('Student')])
    expect(await change(data.id, [variant('adult')])).toMatchObject({ status: 422, code: 'validation_failed' })
  })

  it('does not change an archived variant', async () => {
    const { staff, create, change } = await setup()
    const { data } = await create([variant('Adult'), variant('Student')])
    const archived = data.variants[1]!.id
    expect((await staff('POST', `/staff/variants/${archived}/archive`)).status).toBe(200)
    expect((await change(data.id, [{ id: archived, name: 'Senior' }])).status).toBe(404)
  })
})
