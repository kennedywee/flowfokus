import type { Permission, Schemas } from '@flowfokus/api'
import { and, asc, desc, eq, gt, isNotNull, isNull, or } from 'drizzle-orm'
import { Effect, Option, Predicate, Schema } from 'effect'
import { Database } from '../db/client.ts'
import {
  bookings,
  checkouts,
  entitlements,
  entitlementUsages,
  features,
  fulfillments,
  locations,
  members,
  membershipPeriods,
  memberships,
  occurrences,
  payments,
  prices,
  productBenefits,
  products,
  productVariants,
  programs,
  refunds,
  saleLineItems,
  sales,
  users,
} from '../db/schema.ts'
import type { MemberRow, OrganizationRow, UserRow } from '../env.ts'
import { formatActorName } from '../http/auth.ts'
import { apiError } from '../http/errors.ts'
import { loadPriceWithProductAndVariant } from './queries.ts'

export const FEATURE_LIST: Record<Schemas['FeatureKey'], { name: string; description: string }> = {
  gym_site: {
    name: 'Gym site',
    description: "Public pages, the shop, and the member area at the gym's own address.",
  },
}

export function isKnownFeatureKey(key: string): key is Schemas['FeatureKey'] {
  return key === 'gym_site'
}

const StringArrayFromJson = Schema.fromJsonString(Schema.Array(Schema.String))
const JsonRecordFromString = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
const JsonArrayFromString = Schema.fromJsonString(Schema.Array(Schema.Unknown))
const decodeStringArrayOption = Schema.decodeUnknownOption(StringArrayFromJson)
const decodeJsonRecordOption = Schema.decodeUnknownOption(JsonRecordFromString)
const decodeJsonArrayOption = Schema.decodeUnknownOption(JsonArrayFromString)

export function parseStringArray(raw: string): string[] {
  const decoded = decodeStringArrayOption(raw)
  if (Option.isSome(decoded)) return [...decoded.value]
  const fallback = decodeJsonArrayOption(raw)
  if (Option.isSome(fallback)) {
    return fallback.value.filter((item): item is string => Predicate.isString(item))
  }
  return []
}

export function toProgramKind(kind: string | null): Schemas['ProgramKind'] | null {
  if (kind === 'group_class' || kind === 'event' || kind === 'appointment') return kind
  return null
}

export function toProductKind(kind: string): Schemas['ProductKind'] {
  if (kind === 'pass' || kind === 'ticket') return kind
  return 'membership'
}

export function toBenefitKind(kind: string): Schemas['BenefitKind'] {
  return kind === 'program_access' ? 'program_access' : 'gym_access'
}

function toPaymentMethod(method: string): Schemas['PaymentMethod'] {
  if (method === 'bank_transfer' || method === 'online') return method
  return 'cash'
}

function toChannel(channel: string): Schemas['SaleChannel'] {
  return channel === 'online' ? 'online' : 'desk'
}

function toFeatureState(state: string): Schemas['FeatureState'] {
  if (state === 'labs' || state === 'on') return state
  return 'off'
}

interface StoredBenefitTerm {
  kind: Schemas['BenefitKind']
  name: string
  usage_limit: number | null
  location_id: string | null
  program_ids: string[]
  program_kind: Schemas['ProgramKind'] | null
}

export interface StoredLineTerms {
  kind: Schemas['ProductKind']
  duration_days: number | null
  benefits: StoredBenefitTerm[]
}

export function parseLineTerms(raw: string): StoredLineTerms {
  const parsed = Option.getOrUndefined(decodeJsonRecordOption(raw))
  if (!parsed) {
    return { kind: 'membership', duration_days: null, benefits: [] }
  }
  const kind = toProductKind(Predicate.isString(parsed.kind) ? parsed.kind : 'membership')
  const durationDays = Predicate.isNumber(parsed.duration_days) ? parsed.duration_days : null
  const rawBenefits = Array.isArray(parsed.benefits) ? parsed.benefits : []
  const benefits: StoredBenefitTerm[] = rawBenefits
    .filter((item): item is Record<string, unknown> => Predicate.isObject(item))
    .map((item) => ({
      kind: toBenefitKind(Predicate.isString(item.kind) ? item.kind : 'gym_access'),
      name: Predicate.isString(item.name) ? item.name : '',
      usage_limit: Predicate.isNumber(item.usage_limit) ? item.usage_limit : null,
      location_id: Predicate.isString(item.location_id) ? item.location_id : null,
      program_ids: Array.isArray(item.program_ids)
        ? item.program_ids.filter((id): id is string => Predicate.isString(id))
        : [],
      program_kind: toProgramKind(Predicate.isString(item.program_kind) ? item.program_kind : null),
    }))
  return { kind, duration_days: durationDays, benefits }
}

export interface StoredAttendee {
  member_id?: string | null
  guest_name?: string | null
  guest_email?: string | null
}

const StoredAttendeeSchema = Schema.Struct({
  member_id: Schema.optional(Schema.NullOr(Schema.String)),
  guest_name: Schema.optional(Schema.NullOr(Schema.String)),
  guest_email: Schema.optional(Schema.NullOr(Schema.String)),
})
const decodeAttendeeOption = Schema.decodeUnknownOption(StoredAttendeeSchema)

export function parseAttendees(raw: string): StoredAttendee[] {
  const items = Option.getOrUndefined(decodeJsonArrayOption(raw))
  if (!items) return []
  const result: StoredAttendee[] = []
  for (const item of items) {
    const decoded = decodeAttendeeOption(item)
    if (Option.isSome(decoded)) result.push(decoded.value)
  }
  return result
}

export const loadFeatureList = Effect.fn('Serializers.loadFeatureList')(function* (organizationId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db.select().from(features).where(eq(features.organizationId, organizationId)),
  )
  const byKey = new Map(rows.map((row) => [row.key, row]))
  const keys = Object.keys(FEATURE_LIST) as Schemas['FeatureKey'][]
  return keys.map((key): Schemas['DeveloperFeature'] => {
    const row = byKey.get(key)
    const state = toFeatureState(row?.state ?? 'off')
    const enabled = state === 'labs' && Boolean(row?.enabled)
    return {
      key,
      name: FEATURE_LIST[key].name,
      description: FEATURE_LIST[key].description,
      state,
      enabled,
      in_effect: state === 'on' || (state === 'labs' && enabled),
    }
  })
})

export const serializeStaffOrganization = Effect.fn('Serializers.serializeStaffOrganization')(function* (
  organization: OrganizationRow,
  user: UserRow,
  permissions: Permission[],
  demo: boolean,
) {
  const database = yield* Database
  const [orgLocations, featureList] = yield* Effect.all(
    [
      database.query((db) =>
        db
          .select()
          .from(locations)
          .where(eq(locations.organizationId, organization.id))
          .orderBy(asc(locations.name)),
      ),
      loadFeatureList(organization.id),
    ],
    { concurrency: 'unbounded' },
  )

  const result: Schemas['StaffOrganization'] = {
    id: organization.id,
    slug: organization.slug,
    name: organization.name,
    timezone: organization.timezone,
    currency: organization.currency,
    published: organization.published,
    sale_number_prefix: organization.saleNumberPrefix,
    sale_number_suffix: organization.saleNumberSuffix,
    next_sale_number: organization.nextSaleNumber,
    locations: orgLocations.map((loc) => ({ id: loc.id, name: loc.name, address: loc.address })),
    features: featureList.filter((f) => f.in_effect).map((f) => f.key),
    labs: featureList
      .filter((f) => f.state === 'labs')
      .map((f) => ({ key: f.key, name: f.name, description: f.description, enabled: f.enabled })),
    actor: {
      name: formatActorName(user),
      email: user.email,
      demo,
      permissions,
    },
  }
  return result
})

export function serializePrice(price: typeof prices.$inferSelect): Schemas['Price'] {
  return {
    id: price.id,
    variant_id: price.variantId,
    label: price.label,
    amount_minor: price.amountMinor,
    currency: price.currency,
    duration_days: price.durationDays,
    available: price.available && price.archivedAt === null,
    archived_at: price.archivedAt,
  }
}

function serializeBenefit(benefit: typeof productBenefits.$inferSelect): Schemas['Benefit'] {
  return {
    id: benefit.id,
    kind: toBenefitKind(benefit.kind),
    name: benefit.name,
    usage_limit: benefit.usageLimit,
    location_id: benefit.locationId,
    program_ids: parseStringArray(benefit.programIds),
    program_kind: toProgramKind(benefit.programKind),
  }
}

export const loadStaffProducts = Effect.fn('Serializers.loadStaffProducts')(function* (
  organizationId: string,
  productId?: string,
) {
  const database = yield* Database
  const productFilter = productId
    ? and(eq(products.organizationId, organizationId), eq(products.id, productId))
    : and(
        eq(products.organizationId, organizationId),
        or(eq(products.kind, 'membership'), eq(products.kind, 'pass')),
      )

  const [productRows, variantRows, benefitRows, priceRows] = yield* Effect.all(
    [
      database.query((db) =>
        db.select().from(products).where(productFilter).orderBy(asc(products.position), asc(products.name)),
      ),
      database.query((db) =>
        db
          .select()
          .from(productVariants)
          .where(
            productId
              ? and(eq(productVariants.organizationId, organizationId), eq(productVariants.productId, productId))
              : eq(productVariants.organizationId, organizationId),
          )
          .orderBy(asc(productVariants.position), asc(productVariants.createdAt)),
      ),
      database.query((db) =>
        db
          .select()
          .from(productBenefits)
          .where(
            productId
              ? and(eq(productBenefits.organizationId, organizationId), eq(productBenefits.productId, productId))
              : eq(productBenefits.organizationId, organizationId),
          )
          .orderBy(asc(productBenefits.createdAt)),
      ),
      database.query((db) =>
        db
          .select()
          .from(prices)
          .where(
            productId
              ? and(eq(prices.organizationId, organizationId), eq(prices.productId, productId))
              : eq(prices.organizationId, organizationId),
          )
          .orderBy(asc(prices.amountMinor), asc(prices.createdAt)),
      ),
    ],
    { concurrency: 'unbounded' },
  )

  const benefitsByVariant = new Map<string, Schemas['Benefit'][]>()
  for (const row of benefitRows) {
    const list = benefitsByVariant.get(row.variantId) ?? []
    list.push(serializeBenefit(row))
    benefitsByVariant.set(row.variantId, list)
  }

  const pricesByVariant = new Map<string, Schemas['Price'][]>()
  for (const row of priceRows) {
    const list = pricesByVariant.get(row.variantId) ?? []
    list.push(serializePrice(row))
    pricesByVariant.set(row.variantId, list)
  }

  const variantsByProduct = new Map<string, (typeof productVariants.$inferSelect)[]>()
  for (const row of variantRows) {
    const list = variantsByProduct.get(row.productId) ?? []
    list.push(row)
    variantsByProduct.set(row.productId, list)
  }

  return productRows.map((product): Schemas['StaffProduct'] => {
    const pVariants = variantsByProduct.get(product.id) ?? []
    const defaultVariant = pVariants.find((v) => v.archivedAt === null) ?? pVariants[0]
    const allPrices = pVariants
      .flatMap((v) => pricesByVariant.get(v.id) ?? [])
      .sort((a, b) => a.amount_minor - b.amount_minor)

    return {
      id: product.id,
      name: product.name,
      description: product.description,
      published: product.published,
      kind: toProductKind(product.kind),
      program_id: product.programId,
      benefits: defaultVariant ? (benefitsByVariant.get(defaultVariant.id) ?? []) : [],
      prices: allPrices,
      variants: pVariants.map((variant) => ({
        id: variant.id,
        name: variant.name,
        archived_at: variant.archivedAt,
        benefits: benefitsByVariant.get(variant.id) ?? [],
        prices: pricesByVariant.get(variant.id) ?? [],
      })),
    }
  })
})

export function serializeEntitlement(
  row: typeof entitlements.$inferSelect,
  nowIso: string,
): Schemas['Entitlement'] {
  const remaining = row.usageLimit === null ? null : row.usageLimit - row.usedCount
  const active = row.startsAt <= nowIso && nowIso < row.endsAt
  return {
    id: row.id,
    kind: toBenefitKind(row.kind),
    name: row.name,
    starts_at: row.startsAt,
    ends_at: row.endsAt,
    location_id: row.locationId,
    usage_limit: row.usageLimit,
    used_count: row.usedCount,
    remaining,
    active,
    program_ids: parseStringArray(row.programIds),
    program_kind: toProgramKind(row.programKind),
    occurrence_id: row.occurrenceId,
  }
}

function bookingStatus(
  booking: typeof bookings.$inferSelect,
  nowIso: string,
): Schemas['BookingStatus'] {
  if (booking.cancelledAt !== null) return 'cancelled'
  if (booking.attendedAt !== null) return 'attended'
  if (booking.confirmedAt !== null) return 'confirmed'
  if (booking.heldUntil !== null && booking.heldUntil > nowIso) return 'held'
  return 'expired'
}

export const serializeBookings = Effect.fn('Serializers.serializeBookings')(function* (
  organizationId: string,
  bookingRows: (typeof bookings.$inferSelect)[],
  nowIso: string,
) {
  if (bookingRows.length === 0) {
    return { staff: [] as Schemas['Booking'][], member: [] as Schemas['MemberBooking'][] }
  }

  const database = yield* Database
  const [orgMembers, orgOccurrences, orgPrograms, orgLocations, orgEntitlements, orgUsages] = yield* Effect.all(
    [
      database.query((db) => db.select().from(members).where(eq(members.organizationId, organizationId))),
      database.query((db) => db.select().from(occurrences).where(eq(occurrences.organizationId, organizationId))),
      database.query((db) => db.select().from(programs).where(eq(programs.organizationId, organizationId))),
      database.query((db) => db.select().from(locations).where(eq(locations.organizationId, organizationId))),
      database.query((db) => db.select().from(entitlements).where(eq(entitlements.organizationId, organizationId))),
      database.query((db) =>
        db.select().from(entitlementUsages).where(eq(entitlementUsages.organizationId, organizationId)),
      ),
    ],
    { concurrency: 'unbounded' },
  )

  const memberMap = new Map(orgMembers.map((m) => [m.id, m]))
  const occMap = new Map(orgOccurrences.map((o) => [o.id, o]))
  const progMap = new Map(orgPrograms.map((p) => [p.id, p]))
  const locMap = new Map(orgLocations.map((l) => [l.id, l]))
  const entMap = new Map(orgEntitlements.map((e) => [e.id, e]))
  const usageByBooking = new Map(
    orgUsages.filter((u) => u.bookingId !== null).map((u) => [u.bookingId as string, u]),
  )

  const staffList: Schemas['Booking'][] = []
  const memberList: Schemas['MemberBooking'][] = []

  for (const row of bookingRows) {
    const occ = occMap.get(row.occurrenceId)
    const prog = occ ? progMap.get(occ.programId) : undefined
    const loc = prog ? locMap.get(prog.locationId) : undefined
    const member = row.memberId ? memberMap.get(row.memberId) : undefined
    const holder = memberMap.get(row.holderMemberId)
    const ent = row.entitlementId ? entMap.get(row.entitlementId) : undefined
    const usage = usageByBooking.get(row.id)
    const status = bookingStatus(row, nowIso)
    const source: Schemas['Booking']['source'] =
      row.saleId !== null || row.checkoutId !== null ? 'ticket' : 'entitlement'
    const attendeeName = member?.name ?? row.guestName ?? ''
    const useReturned = usage?.returnedAt !== null && usage?.returnedAt !== undefined

    const baseProgram = {
      id: prog?.id ?? '',
      name: prog?.name ?? '',
      kind: toProgramKind(prog?.kind ?? null) ?? 'group_class',
    }
    const baseEntitlement = ent ? { id: ent.id, name: ent.name } : null

    staffList.push({
      id: row.id,
      status,
      member: member ? { id: member.id, name: member.name, email: member.email } : null,
      guest_name: row.guestName,
      guest_email: row.guestEmail,
      attendee_name: attendeeName,
      holder: holder
        ? { id: holder.id, name: holder.name, email: holder.email }
        : { id: row.holderMemberId, name: '', email: '' },
      checkout_id: row.checkoutId,
      occurrence_id: row.occurrenceId,
      program: baseProgram,
      starts_at: occ?.startsAt ?? '',
      ends_at: occ?.endsAt ?? '',
      entitlement: baseEntitlement,
      source,
      sale_id: row.saleId,
      held_until: row.heldUntil,
      confirmed_at: row.confirmedAt,
      cancelled_at: row.cancelledAt,
      cancel_reason: row.cancelReason,
      attended_at: row.attendedAt,
      use_returned: useReturned,
    })

    const started = (occ?.startsAt ?? '') <= nowIso
    memberList.push({
      id: row.id,
      status,
      guest_name: row.guestName,
      attendee_name: attendeeName,
      checkout_id: row.checkoutId,
      occurrence_id: row.occurrenceId,
      program: baseProgram,
      starts_at: occ?.startsAt ?? '',
      ends_at: occ?.endsAt ?? '',
      entitlement: baseEntitlement,
      source,
      sale_id: row.saleId,
      held_until: row.heldUntil,
      confirmed_at: row.confirmedAt,
      cancelled_at: row.cancelledAt,
      cancel_reason: row.cancelReason,
      attended_at: row.attendedAt,
      use_returned: useReturned,
      location_name: loc?.name ?? '',
      for_someone_else: row.memberId !== row.holderMemberId,
      cancellable:
        row.confirmedAt !== null &&
        row.cancelledAt === null &&
        row.attendedAt === null &&
        row.saleId === null &&
        !started,
    })
  }

  return { staff: staffList, member: memberList }
})

export const loadSales = Effect.fn('Serializers.loadSales')(function* (
  organizationId: string,
  options: { saleId?: string; memberId?: string; limit?: number; onlyOpen?: boolean } = {},
) {
  const database = yield* Database
  const conditions = [eq(sales.organizationId, organizationId)]
  if (options.saleId) conditions.push(eq(sales.id, options.saleId))
  if (options.memberId) conditions.push(eq(sales.memberId, options.memberId))
  if (options.onlyOpen) conditions.push(isNull(sales.voidedAt))

  const saleRows = yield* database.query((db) =>
    db
      .select()
      .from(sales)
      .where(and(...conditions))
      .orderBy(desc(sales.createdAt), desc(sales.id))
      .limit(options.limit ?? 100),
  )

  if (saleRows.length === 0) {
    return { staff: [] as Schemas['Sale'][], member: [] as Schemas['MemberSale'][] }
  }

  const [
    orgMembers,
    orgLines,
    orgPayments,
    orgRefunds,
    orgFulfillments,
    orgPeriods,
    orgOccurrences,
    orgPrograms,
    orgBookings,
  ] = yield* Effect.all(
    [
      database.query((db) => db.select().from(members).where(eq(members.organizationId, organizationId))),
      database.query((db) =>
        db
          .select()
          .from(saleLineItems)
          .where(eq(saleLineItems.organizationId, organizationId))
          .orderBy(asc(saleLineItems.createdAt), asc(saleLineItems.id)),
      ),
      database.query((db) =>
        db
          .select()
          .from(payments)
          .where(eq(payments.organizationId, organizationId))
          .orderBy(asc(payments.receivedAt), asc(payments.createdAt)),
      ),
      database.query((db) =>
        db
          .select()
          .from(refunds)
          .where(eq(refunds.organizationId, organizationId))
          .orderBy(asc(refunds.refundedAt), asc(refunds.createdAt)),
      ),
      database.query((db) => db.select().from(fulfillments).where(eq(fulfillments.organizationId, organizationId))),
      database.query((db) =>
        db.select().from(membershipPeriods).where(eq(membershipPeriods.organizationId, organizationId)),
      ),
      database.query((db) => db.select().from(occurrences).where(eq(occurrences.organizationId, organizationId))),
      database.query((db) => db.select().from(programs).where(eq(programs.organizationId, organizationId))),
      database.query((db) =>
        db
          .select()
          .from(bookings)
          .where(eq(bookings.organizationId, organizationId))
          .orderBy(asc(bookings.createdAt), asc(bookings.id)),
      ),
    ],
    { concurrency: 'unbounded' },
  )

  const memberMap = new Map(orgMembers.map((m) => [m.id, m]))
  const occMap = new Map(orgOccurrences.map((o) => [o.id, o]))
  const progMap = new Map(orgPrograms.map((p) => [p.id, p]))

  const periodByFulfillment = new Map(orgPeriods.map((p) => [p.fulfillmentId, p]))
  const fulfillmentByLine = new Map(orgFulfillments.map((f) => [f.saleLineItemId, f]))

  const refundedByPayment = new Map<string, number>()
  for (const r of orgRefunds) {
    refundedByPayment.set(r.paymentId, (refundedByPayment.get(r.paymentId) ?? 0) + r.amountMinor)
  }

  const linesBySale = new Map<string, (typeof saleLineItems.$inferSelect)[]>()
  for (const line of orgLines) {
    const list = linesBySale.get(line.saleId) ?? []
    list.push(line)
    linesBySale.set(line.saleId, list)
  }

  const paymentsBySale = new Map<string, (typeof payments.$inferSelect)[]>()
  for (const payment of orgPayments) {
    const list = paymentsBySale.get(payment.saleId) ?? []
    list.push(payment)
    paymentsBySale.set(payment.saleId, list)
  }

  const refundsBySale = new Map<string, (typeof refunds.$inferSelect)[]>()
  for (const refund of orgRefunds) {
    const list = refundsBySale.get(refund.saleId) ?? []
    list.push(refund)
    refundsBySale.set(refund.saleId, list)
  }

  const bookingsBySale = new Map<string, (typeof bookings.$inferSelect)[]>()
  for (const b of orgBookings) {
    if (!b.saleId) continue
    const list = bookingsBySale.get(b.saleId) ?? []
    list.push(b)
    bookingsBySale.set(b.saleId, list)
  }

  const staffSales: Schemas['Sale'][] = []
  const memberSales: Schemas['MemberSale'][] = []

  for (const sale of saleRows) {
    const sLines = linesBySale.get(sale.id) ?? []
    const sPayments = paymentsBySale.get(sale.id) ?? []
    const sRefunds = refundsBySale.get(sale.id) ?? []
    const sBookings = bookingsBySale.get(sale.id) ?? []
    const buyer = memberMap.get(sale.memberId)

    const serializeFulfillment = (lineId: string): Schemas['Fulfillment'] | null => {
      const f = fulfillmentByLine.get(lineId)
      if (!f) return null
      const period = periodByFulfillment.get(f.id)
      return {
        id: f.id,
        sale_line_item_id: f.saleLineItemId,
        membership_id: f.membershipId,
        membership_period: period
          ? {
              id: period.id,
              membership_id: period.membershipId,
              sale_id: sale.id,
              fulfillment_id: period.fulfillmentId,
              starts_at: period.startsAt,
              ends_at: period.endsAt,
              revoked_at: period.revokedAt,
            }
          : null,
        fulfilled_at: f.fulfilledAt,
        early: f.unpaidMinor > 0,
        early_reason: f.earlyReason,
        unpaid_minor: f.unpaidMinor,
        revoked_at: f.revokedAt,
        revoke_reason: f.revokeReason,
      }
    }

    const serializedLines: Schemas['SaleLineItem'][] = sLines.map((line) => ({
      id: line.id,
      price_id: line.priceId,
      product_id: line.productId,
      product_name: line.productName,
      variant_name: line.variantName,
      price_label: line.priceLabel,
      quantity: line.quantity,
      unit_amount_minor: line.unitAmountMinor,
      total_minor: line.totalMinor,
      currency: line.currency,
      fulfillment: serializeFulfillment(line.id),
      terms: parseLineTerms(line.terms),
    }))

    const firstLine = serializedLines[0]
    if (!firstLine) continue

    const balanceMinor = sale.totalMinor - sale.paidMinor
    const paymentStatus: Schemas['PaymentStatus'] =
      sale.voidedAt !== null
        ? 'void'
        : balanceMinor === 0
          ? 'paid'
          : sale.paidMinor > 0
            ? 'partially_paid'
            : 'unpaid'
    const fulfilled = serializedLines.length > 0 && serializedLines.every((l) => l.fulfillment !== null)
    const occ = sale.occurrenceId ? occMap.get(sale.occurrenceId) : undefined
    const prog = occ ? progMap.get(occ.programId) : undefined
    const attendeeEntries = parseAttendees(sale.attendees)
    const serializedAttendees: Schemas['SaleAttendee'][] = attendeeEntries.map((entry) => {
      if (entry.member_id) {
        const m = memberMap.get(entry.member_id)
        return {
          member_id: entry.member_id,
          name: m?.name ?? '',
          guest: false,
        }
      }
      return {
        member_id: null,
        name: entry.guest_name ?? '',
        guest: true,
      }
    })

    staffSales.push({
      id: sale.id,
      number: sale.number,
      member: buyer
        ? { id: buyer.id, name: buyer.name, email: buyer.email }
        : { id: sale.memberId, name: '', email: '' },
      location_id: sale.locationId,
      channel: toChannel(sale.channel),
      occurrence:
        occ && prog
          ? {
              id: occ.id,
              program_id: occ.programId,
              program_name: prog.name,
              starts_at: occ.startsAt,
              ends_at: occ.endsAt,
            }
          : null,
      booking_id: sBookings[0]?.id ?? null,
      booking_ids: sBookings.map((b) => b.id),
      attendees: serializedAttendees,
      currency: sale.currency,
      total_minor: sale.totalMinor,
      paid_minor: sale.paidMinor,
      balance_minor: balanceMinor,
      payment_status: paymentStatus,
      fulfilled,
      renewal: sale.renewsLineItemId !== null,
      refunded_minor: sale.refundedMinor,
      voided_at: sale.voidedAt,
      void_reason: sale.voidReason,
      refunds: sRefunds.map((r) => ({
        id: r.id,
        payment_id: r.paymentId,
        amount_minor: r.amountMinor,
        currency: r.currency,
        reason: r.reason,
        refunded_at: r.refundedAt,
      })),
      purchased_at: sale.purchasedAt,
      line_item: firstLine,
      line_items: serializedLines,
      payments: sPayments.map((p) => ({
        id: p.id,
        amount_minor: p.amountMinor,
        currency: p.currency,
        method: toPaymentMethod(p.paymentMethod),
        provider: p.provider,
        reference: p.reference,
        received_at: p.receivedAt,
        refunded_minor: refundedByPayment.get(p.id) ?? 0,
      })),
      fulfillment: firstLine.fulfillment,
    })

    const memberProductName =
      serializedLines.length === 1
        ? firstLine.product_name
        : serializedLines
            .map((l) => [l.product_name, l.variant_name].filter(Boolean).join(' · '))
            .join(', ')

    memberSales.push({
      id: sale.id,
      number: sale.number,
      product_name: memberProductName,
      variant_name: serializedLines.length === 1 ? firstLine.variant_name : null,
      price_label: firstLine.price_label,
      currency: sale.currency,
      channel: toChannel(sale.channel),
      total_minor: sale.totalMinor,
      paid_minor: sale.paidMinor,
      balance_minor: balanceMinor,
      refunded_minor: sale.refundedMinor,
      fulfilled,
      purchased_at: sale.purchasedAt,
    })
  }

  return { staff: staffSales, member: memberSales }
})

export const loadMemberDetail = Effect.fn('Serializers.loadMemberDetail')(function* (
  organizationId: string,
  member: MemberRow,
  nowIso: string,
) {
  const database = yield* Database
  const memberUserId = member.userId
  const [linkedUserRows, membershipRows, memberEntitlements, memberBookingRows, salesData] = yield* Effect.all(
    [
      memberUserId
        ? database.query((db) => db.select().from(users).where(eq(users.id, memberUserId)).limit(1))
        : Effect.succeed([]),
      database.query((db) =>
        db
          .select()
          .from(memberships)
          .where(and(eq(memberships.organizationId, organizationId), eq(memberships.memberId, member.id)))
          .limit(1),
      ),
      database.query((db) =>
        db
          .select()
          .from(entitlements)
          .where(
            and(
              eq(entitlements.organizationId, organizationId),
              eq(entitlements.memberId, member.id),
              isNull(entitlements.revokedAt),
              gt(entitlements.endsAt, nowIso),
            ),
          )
          .orderBy(asc(entitlements.startsAt), asc(entitlements.createdAt)),
      ),
      database.query((db) =>
        db
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.organizationId, organizationId),
              isNotNull(bookings.confirmedAt),
              or(eq(bookings.memberId, member.id), eq(bookings.holderMemberId, member.id)),
            ),
          )
          .orderBy(desc(bookings.createdAt)),
      ),
      loadSales(organizationId, { memberId: member.id, limit: 20, onlyOpen: true }),
    ],
    { concurrency: 'unbounded' },
  )

  const membership = membershipRows[0]
  let serializedMembership: Schemas['Membership'] | null = null
  let currentPeriod: Schemas['MembershipPeriod'] | null = null
  let renewal: Schemas['RenewalTerms'] | null = null

  if (membership) {
    const periodRows = yield* database.query((db) =>
      db
        .select({
          period: membershipPeriods,
          lineItem: saleLineItems,
        })
        .from(membershipPeriods)
        .innerJoin(
          fulfillments,
          and(eq(fulfillments.id, membershipPeriods.fulfillmentId), eq(fulfillments.organizationId, organizationId)),
        )
        .innerJoin(
          saleLineItems,
          and(eq(saleLineItems.id, fulfillments.saleLineItemId), eq(saleLineItems.organizationId, organizationId)),
        )
        .where(and(eq(membershipPeriods.organizationId, organizationId), eq(membershipPeriods.membershipId, membership.id)))
        .orderBy(asc(membershipPeriods.startsAt)),
    )

    const periods: Schemas['MembershipPeriod'][] = periodRows.map(({ period, lineItem }) => ({
      id: period.id,
      membership_id: period.membershipId,
      sale_id: lineItem.saleId,
      fulfillment_id: period.fulfillmentId,
      starts_at: period.startsAt,
      ends_at: period.endsAt,
      revoked_at: period.revokedAt,
    }))

    serializedMembership = {
      id: membership.id,
      created_at: membership.createdAt,
      periods,
    }

    currentPeriod =
      periods.find((p) => p.revoked_at === null && p.starts_at <= nowIso && p.ends_at > nowIso) ?? null

    const livePeriods = periodRows
      .filter(({ period }) => period.revokedAt === null)
      .sort((a, b) => (a.period.endsAt > b.period.endsAt ? -1 : a.period.endsAt < b.period.endsAt ? 1 : 0))
    const latest = livePeriods[0]
    if (latest) {
      const terms = parseLineTerms(latest.lineItem.terms)
      const nextStart = latest.period.endsAt > nowIso ? latest.period.endsAt : nowIso
      renewal = {
        product_name: latest.lineItem.productName,
        variant_name: latest.lineItem.variantName,
        price_label: latest.lineItem.priceLabel,
        amount_minor: latest.lineItem.totalMinor,
        currency: latest.lineItem.currency,
        duration_days: terms.duration_days ?? 30,
        starts_at: nextStart,
      }
    }
  }

  const serializedBookings = yield* serializeBookings(organizationId, memberBookingRows, nowIso)
  const serializedEntitlements = memberEntitlements.map((row) => serializeEntitlement(row, nowIso))

  const detail: Schemas['MemberDetail'] = {
    id: member.id,
    name: member.name,
    email: member.email,
    created_at: member.createdAt,
    linked_email: linkedUserRows[0]?.email ?? null,
    membership: serializedMembership,
    current_period: currentPeriod,
    renewal,
    entitlements: serializedEntitlements,
    bookings: serializedBookings.staff,
  }

  const account: Schemas['MemberAccount'] = {
    id: member.id,
    name: member.name,
    email: member.email,
    created_at: member.createdAt,
    membership: serializedMembership,
    current_period: currentPeriod,
    entitlements: serializedEntitlements,
    sales: salesData.member,
    bookings: serializedBookings.member,
  }

  return { detail, account }
})

export const loadCheckout = Effect.fn('Serializers.loadCheckout')(function* (
  organizationId: string,
  checkoutId: string,
  nowIso: string,
  testPaymentsEnabled: boolean,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(checkouts)
      .where(and(eq(checkouts.organizationId, organizationId), eq(checkouts.id, checkoutId)))
      .limit(1),
  )
  const checkout = rows[0]
  if (!checkout) return yield* apiError(404, 'not_found', 'The record was not found.')

  const checkoutOccurrenceId = checkout.occurrenceId
  const [priceInfo, occRows, checkoutBookings, orgMembers] = yield* Effect.all(
    [
      loadPriceWithProductAndVariant(organizationId, checkout.priceId),
      checkoutOccurrenceId
        ? database.query((db) =>
            db
              .select({ occurrence: occurrences, program: programs })
              .from(occurrences)
              .innerJoin(
                programs,
                and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organizationId)),
              )
              .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, checkoutOccurrenceId)))
              .limit(1),
          )
        : Effect.succeed([]),
      database.query((db) =>
        db
          .select()
          .from(bookings)
          .where(and(eq(bookings.organizationId, organizationId), eq(bookings.checkoutId, checkout.id)))
          .orderBy(asc(bookings.createdAt), asc(bookings.id)),
      ),
      database.query((db) => db.select().from(members).where(eq(members.organizationId, organizationId))),
    ],
    { concurrency: 'unbounded' },
  )

  if (!priceInfo) return yield* apiError(404, 'not_found', 'The record was not found.')
  const memberMap = new Map(orgMembers.map((m) => [m.id, m]))
  const occInfo = occRows[0]
  const expired = checkout.status === 'open' && checkout.expiresAt <= nowIso
  const effectiveStatus: Schemas['CheckoutStatus'] = expired
    ? 'expired'
    : checkout.status === 'paid' || checkout.status === 'cancelled'
      ? checkout.status
      : 'open'

  const attendees: Schemas['CheckoutAttendee'][] = parseAttendees(checkout.attendees).map((entry) => {
    if (entry.member_id) {
      const m = memberMap.get(entry.member_id)
      return { name: m?.name ?? '', guest: false }
    }
    return { name: entry.guest_name ?? '', guest: true }
  })

  const result: Schemas['Checkout'] = {
    id: checkout.id,
    status: effectiveStatus,
    provider: checkout.provider,
    payment_url:
      checkout.status === 'open' && testPaymentsEnabled && checkout.provider === 'test'
        ? `/checkouts/${checkout.id}/test-payment`
        : null,
    amount_minor: checkout.amountMinor,
    currency: checkout.currency,
    expires_at: checkout.expiresAt,
    completed_at: checkout.completedAt,
    product_name: priceInfo.product.name,
    product_kind: toProductKind(priceInfo.product.kind),
    variant_name: priceInfo.variant.name,
    price_label: priceInfo.price.label,
    occurrence: occInfo
      ? {
          id: occInfo.occurrence.id,
          program_name: occInfo.program.name,
          starts_at: occInfo.occurrence.startsAt,
          ends_at: occInfo.occurrence.endsAt,
        }
      : null,
    quantity: checkout.quantity,
    attendees,
    sale_id: checkout.saleId,
    booking_id: checkoutBookings[0]?.id ?? null,
  }
  return result
})
