import { Effect, Predicate } from 'effect'
import { apiError } from '../../http/errors.ts'
import { isValidTimeZone } from '../../http/time.ts'
import { transact } from '../db/client.ts'
import { loadSaleNumbering, saveSaleNumbering } from './sales/index.ts'

const SALE_AFFIX_RE = /^[A-Za-z0-9#/._-]{0,12}$/
const MAX_SALE_NUMBER = 999_999_999

const trimmedText = (value: unknown) => (Predicate.isString(value) ? value.trim() : '')

export const applyOrganizationSettings = Effect.fn('Settings.applyOrganizationSettings')(function* (
  organizationId: string,
  body: Record<string, unknown>,
  nowIso: string,
) {
  const current = yield* loadSaleNumbering(organizationId)
  const numbering = { ...current }
  const directoryUpdates: { timezone?: string; published?: boolean } = {}
  const errors: Record<string, string[]> = {}

  if ('timezone' in body) {
    const timezone = trimmedText(body.timezone)
    if (isValidTimeZone(timezone)) directoryUpdates.timezone = timezone
    else errors.timezone = ['is not a known time zone']
  }
  if ('published' in body) {
    if (Predicate.isBoolean(body.published)) directoryUpdates.published = body.published
    else errors.published = ['must be true or false']
  }
  if ('sale_number_prefix' in body) {
    numbering.prefix = trimmedText(body.sale_number_prefix)
    if (!SALE_AFFIX_RE.test(numbering.prefix)) {
      errors.sale_number_prefix = ['can use up to 12 letters, digits, and # / . _ -']
    }
  }
  if ('sale_number_suffix' in body) {
    numbering.suffix = trimmedText(body.sale_number_suffix)
    if (!SALE_AFFIX_RE.test(numbering.suffix)) {
      errors.sale_number_suffix = ['can use up to 12 letters, digits, and # / . _ -']
    }
  }
  if ('next_sale_number' in body) {
    const next = body.next_sale_number
    if (!Predicate.isNumber(next) || !Number.isInteger(next) || next < 1 || next > MAX_SALE_NUMBER) {
      errors.next_sale_number = ['must be between 1 and 999999999']
    } else if (next < current.nextNumber) {
      errors.next_sale_number = [`can only go up. Sales up to ${current.nextNumber - 1} already have numbers.`]
    } else {
      numbering.nextNumber = next
    }
  }

  if (Object.keys(errors).length > 0) {
    return yield* apiError(422, 'validation_failed', 'Organization is invalid.', errors)
  }
  yield* saveSaleNumbering(organizationId, numbering, nowIso)
  return directoryUpdates
}, transact)
