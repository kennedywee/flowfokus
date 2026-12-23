import { DateTime, Effect, Predicate } from 'effect'
import type { OrganizationRow } from '../../../directory/schema.ts'
import { apiError } from '../../../http/errors.ts'
import type { StoredAction, StoredValues } from '../../db/schema.ts'
import type { Asked } from '../decisions/index.ts'
import { addDeskSale } from '../sales/desk-sale.ts'
import { invalidValues } from './rows.ts'

export interface Seller {
  organization: OrganizationRow
  userId: string
  locationId: string
  nowIso: string
}

type SaleParts = NonNullable<StoredAction['sale']>

const readBuyer = Effect.fnUntraced(function* (sale: SaleParts, values: StoredValues) {
  const member = values[sale.member]
  const price = values[sale.price]
  if (Predicate.isString(member) && Predicate.isString(price)) return { memberId: member, priceId: price }
  const missing = [Predicate.isString(member) ? [] : [sale.member], Predicate.isString(price) ? [] : [sale.price]].flat()
  return yield* invalidValues(Object.fromEntries(missing.map((id) => [id, ['is needed for the sale']])))
})

export const requireUnsold = Effect.fnUntraced(function* ({ sale, label }: StoredAction, values: StoredValues) {
  if (sale && values[sale.sale] !== undefined) {
    return yield* apiError(409, 'action_unavailable', `${label} already made a sale for this entry.`)
  }
})

export const listSales = Effect.fnUntraced(function* ({ sale }: StoredAction, values: StoredValues) {
  if (!sale) return []
  const asked: Asked[] = [{ on: 'sale', ...(yield* readBuyer(sale, values)) }]
  return asked
})

export const sell = Effect.fnUntraced(function* ({ sale }: StoredAction, values: StoredValues, seller: Seller) {
  if (!sale) return { values, paidSaleId: null }
  const { memberId, priceId } = yield* readBuyer(sale, values)
  const { saleId, paid } = yield* addDeskSale(
    seller.organization,
    seller.userId,
    crypto.randomUUID(),
    { memberId, locationId: seller.locationId, priceId },
    DateTime.makeUnsafe(seller.nowIso),
  )
  return { values: { ...values, [sale.sale]: saleId }, paidSaleId: paid ? saleId : null }
})
