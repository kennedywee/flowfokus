import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, gte, isNotNull, isNull, lte } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Database } from '../db/client.ts'
import {
  features,
  fulfillments,
  locations,
  members,
  membershipPeriods,
  organizationMemberships,
  organizations,
  payments,
  products,
  saleLineItems,
  sales,
  users,
} from '../db/schema.ts'
import type { AppContext } from '../env.ts'
import {
  formatActorName,
  getActor,
  getStaffOrganization,
  requirePermission,
  requireStaff,
  requireStaffUser,
} from '../http/auth.ts'
import { apiError } from '../http/errors.ts'
import { readJsonObject } from '../http/idempotency.ts'
import { effectHandler } from '../http/runtime.ts'
import { dayRangeInTimeZone, isValidTimeZone } from '../http/time.ts'
import { Workos } from '../integrations/workos.ts'
import {
  FEATURE_LIST,
  isKnownFeatureKey,
  loadFeatureList,
  serializeStaffOrganization,
} from '../domain/serializers.ts'
import { assertGrantableRole, loadTeamState, requireManageableMembership } from '../domain/team.ts'

const SALE_AFFIX_RE = /^[A-Za-z0-9#/._-]{0,12}$/
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const INVITATION_ID_RE = /^invitation_[A-Za-z0-9]{1,100}$/
const MAX_SALE_NUMBER = 999_999_999

export const staffMembershipsRoute = new Hono<AppContext>()

staffMembershipsRoute.get(
  '/memberships',
  requireStaffUser,
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const user = yield* getActor(c)
      const claims = c.get('claims')

      const rows = yield* database.query((db) =>
        db
          .select({ membership: organizationMemberships, organization: organizations })
          .from(organizationMemberships)
          .innerJoin(organizations, eq(organizations.id, organizationMemberships.organizationId))
          .where(
            and(
              eq(organizationMemberships.userId, user.id),
              eq(organizationMemberships.status, 'active'),
              isNull(organizationMemberships.workosDeletedAt),
              isNotNull(organizations.workosId),
              isNull(organizations.workosDeletedAt),
            ),
          )
          .orderBy(asc(organizations.name)),
      )

      const filtered = claims?.demo
        ? rows.filter((row) => row.organization.workosId === claims.organizationWorkosId)
        : rows

      const data: Schemas['StaffMembership'][] = filtered.map(({ membership, organization }) => ({
        slug: organization.slug,
        name: organization.name,
        workos_organization_id: organization.workosId ?? '',
        role: membership.role,
      }))

      return c.json({ data })
    }),
  ),
)

export const staffSettingsRoutes = new Hono<AppContext>()

staffSettingsRoutes.get(
  '/organization',
  requireStaff,
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const data = yield* serializeStaffOrganization(
        organization,
        actor,
        c.get('permissions') ?? [],
        Boolean(c.get('demo')),
      )
      return c.json({ data })
    }),
  ),
)

staffSettingsRoutes.patch(
  '/organization',
  requireStaff,
  requirePermission('settings:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const body = yield* readJsonObject(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const updates: Partial<typeof organizations.$inferInsert> = { updatedAt: nowIso }
      const errors: Record<string, string[]> = {}

      if ('timezone' in body) {
        if (!Predicate.isString(body.timezone) || !isValidTimeZone(body.timezone.trim())) {
          errors.timezone = ['is not a known time zone']
        } else {
          updates.timezone = body.timezone.trim()
        }
      }
      if ('published' in body) {
        if (!Predicate.isBoolean(body.published)) {
          errors.published = ['must be true or false']
        } else {
          updates.published = body.published
        }
      }
      if ('sale_number_prefix' in body) {
        const val = Predicate.isString(body.sale_number_prefix) ? body.sale_number_prefix.trim() : ''
        if (!SALE_AFFIX_RE.test(val)) {
          errors.sale_number_prefix = ['can use up to 12 letters, digits, and # / . _ -']
        } else {
          updates.saleNumberPrefix = val
        }
      }
      if ('sale_number_suffix' in body) {
        const val = Predicate.isString(body.sale_number_suffix) ? body.sale_number_suffix.trim() : ''
        if (!SALE_AFFIX_RE.test(val)) {
          errors.sale_number_suffix = ['can use up to 12 letters, digits, and # / . _ -']
        } else {
          updates.saleNumberSuffix = val
        }
      }
      if ('next_sale_number' in body) {
        const val = body.next_sale_number
        if (!Predicate.isNumber(val) || !Number.isInteger(val) || val < 1 || val > MAX_SALE_NUMBER) {
          errors.next_sale_number = ['must be between 1 and 999999999']
        } else if (val < organization.nextSaleNumber) {
          errors.next_sale_number = [
            `can only go up. Sales up to ${organization.nextSaleNumber - 1} already have numbers.`,
          ]
        } else {
          updates.nextSaleNumber = val
        }
      }

      if (Object.keys(errors).length > 0) {
        return yield* apiError(422, 'validation_failed', 'Organization is invalid.', errors)
      }

      yield* database.query((db) => db.update(organizations).set(updates).where(eq(organizations.id, organization.id)))
      const refreshed = yield* database.query((db) =>
        db.select().from(organizations).where(eq(organizations.id, organization.id)).limit(1),
      )
      const updatedOrg = refreshed[0] ?? organization

      const data = yield* serializeStaffOrganization(
        updatedOrg,
        actor,
        c.get('permissions') ?? [],
        Boolean(c.get('demo')),
      )
      return c.json({ data })
    }),
  ),
)

staffSettingsRoutes.post(
  '/locations',
  requireStaff,
  requirePermission('settings:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const body = yield* readJsonObject(c)
      const name = Predicate.isString(body.name) ? body.name.trim() : ''
      const address = Predicate.isString(body.address) && body.address.trim() ? body.address.trim() : null

      if (!name) {
        return yield* apiError(422, 'validation_failed', 'Location is invalid.', { name: ["can't be blank"] })
      }

      const existing = yield* database.query((db) =>
        db
          .select()
          .from(locations)
          .where(and(eq(locations.organizationId, organization.id), eq(locations.name, name)))
          .limit(1),
      )
      if (existing[0]) {
        return yield* apiError(422, 'validation_failed', 'Location is invalid.', { name: ['has already been taken'] })
      }

      const id = crypto.randomUUID()
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* database.query((db) =>
        db.insert(locations).values({
          id,
          organizationId: organization.id,
          name,
          address,
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
      )

      const data: Schemas['Location'] = { id, name, address }
      return c.json({ data }, 201)
    }),
  ),
)

staffSettingsRoutes.patch(
  '/locations/:id',
  requireStaff,
  requirePermission('settings:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const locationId = c.req.param('id')
      const rows = yield* database.query((db) =>
        db
          .select()
          .from(locations)
          .where(and(eq(locations.organizationId, organization.id), eq(locations.id, locationId)))
          .limit(1),
      )
      const location = rows[0]
      if (!location) return yield* apiError(404, 'not_found', 'The record was not found.')

      const body = yield* readJsonObject(c)
      const name = 'name' in body ? (Predicate.isString(body.name) ? body.name.trim() : '') : location.name
      const address =
        'address' in body
          ? Predicate.isString(body.address) && body.address.trim()
            ? body.address.trim()
            : null
          : location.address

      if (!name) {
        return yield* apiError(422, 'validation_failed', 'Location is invalid.', { name: ["can't be blank"] })
      }
      if (name !== location.name) {
        const duplicate = yield* database.query((db) =>
          db
            .select()
            .from(locations)
            .where(and(eq(locations.organizationId, organization.id), eq(locations.name, name)))
            .limit(1),
        )
        if (duplicate[0]) {
          return yield* apiError(422, 'validation_failed', 'Location is invalid.', { name: ['has already been taken'] })
        }
      }

      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* database.query((db) =>
        db.update(locations).set({ name, address, updatedAt: nowIso }).where(eq(locations.id, location.id)),
      )

      const data: Schemas['Location'] = { id: location.id, name, address }
      return c.json({ data })
    }),
  ),
)

staffSettingsRoutes.get(
  '/features',
  requireStaff,
  requirePermission('features:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const featureList = yield* loadFeatureList(organization.id)
      const response: Schemas['DeveloperFeaturesResponse'] = {
        data: { workos_organization_id: organization.workosId, features: featureList },
      }
      return c.json(response)
    }),
  ),
)

staffSettingsRoutes.patch(
  '/features/:key',
  requireStaff,
  requirePermission('features:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const key = c.req.param('key')
      if (!isKnownFeatureKey(key)) return yield* apiError(404, 'not_found', 'The record was not found.')

      const body = yield* readJsonObject(c)
      const state = body.state
      if (state !== 'off' && state !== 'labs' && state !== 'on') {
        return yield* apiError(422, 'validation_failed', 'Feature is invalid.', {
          state: ['is not included in the list'],
        })
      }

      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const existing = yield* database.query((db) =>
        db
          .select()
          .from(features)
          .where(and(eq(features.organizationId, organization.id), eq(features.key, key)))
          .limit(1),
      )

      if (existing[0]) {
        const current = existing[0]
        yield* database.query((db) =>
          db
            .update(features)
            .set({
              state,
              enabled: state === 'labs' ? current.enabled : false,
              updatedAt: nowIso,
            })
            .where(eq(features.id, current.id)),
        )
      } else {
        yield* database.query((db) =>
          db.insert(features).values({
            id: crypto.randomUUID(),
            organizationId: organization.id,
            key,
            state,
            enabled: false,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
        )
      }

      const featureList = yield* loadFeatureList(organization.id)
      const response: Schemas['DeveloperFeaturesResponse'] = {
        data: { workos_organization_id: organization.workosId, features: featureList },
      }
      return c.json(response)
    }),
  ),
)

staffSettingsRoutes.patch(
  '/labs/:key',
  requireStaff,
  requirePermission('settings:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const key = c.req.param('key')
      if (!isKnownFeatureKey(key)) return yield* apiError(404, 'not_found', 'The record was not found.')

      const body = yield* readJsonObject(c)
      if (!Predicate.isBoolean(body.enabled)) {
        return yield* apiError(400, 'bad_request', 'enabled must be true or false.')
      }

      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const existing = yield* database.query((db) =>
        db
          .select()
          .from(features)
          .where(and(eq(features.organizationId, organization.id), eq(features.key, key), eq(features.state, 'labs')))
          .limit(1),
      )
      const current = existing[0]
      if (!current) {
        return yield* apiError(404, 'not_found', 'The record was not found.')
      }

      const enabled = body.enabled
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* database.query((db) =>
        db.update(features).set({ enabled, updatedAt: nowIso }).where(eq(features.id, current.id)),
      )

      const data: Schemas['LabsFeature'] = {
        key,
        name: FEATURE_LIST[key].name,
        description: FEATURE_LIST[key].description,
        enabled,
      }
      return c.json({ data })
    }),
  ),
)

staffSettingsRoutes.get(
  '/hosts',
  requireStaff,
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const rows = yield* database.query((db) =>
        db
          .select({ membership: organizationMemberships, user: users })
          .from(organizationMemberships)
          .innerJoin(users, eq(users.id, organizationMemberships.userId))
          .where(
            and(
              eq(organizationMemberships.organizationId, organization.id),
              eq(organizationMemberships.status, 'active'),
              isNull(organizationMemberships.workosDeletedAt),
            ),
          ),
      )

      const data = rows
        .map(({ membership, user }) => ({ id: membership.id, name: formatActorName(user) }))
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id))

      return c.json({ data })
    }),
  ),
)

staffSettingsRoutes.get(
  '/overview',
  requireStaff,
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const permissions = c.get('permissions') ?? []
      const now = yield* DateTime.now
      const nowIso = DateTime.formatIso(now)
      const { from } = dayRangeInTimeZone(now, organization.timezone, 1)
      const todayStartIso = DateTime.formatIso(from)
      const endingUntilIso = DateTime.formatIso(DateTime.add(now, { days: 7 }))
      const showMoney = permissions.includes('purchases:read')

      const [
        orgMembers,
        orgLocations,
        orgProducts,
        orgSales,
        orgPeriods,
        orgFulfilledLines,
        todayPayments,
      ] = yield* Effect.all(
        [
          database.query((db) => db.select().from(members).where(eq(members.organizationId, organization.id))),
          database.query((db) =>
            db.select({ id: locations.id }).from(locations).where(eq(locations.organizationId, organization.id)).limit(1),
          ),
          database.query((db) =>
            db.select({ id: products.id }).from(products).where(eq(products.organizationId, organization.id)).limit(1),
          ),
          database.query((db) =>
            db
              .select()
              .from(sales)
              .where(and(eq(sales.organizationId, organization.id), isNull(sales.voidedAt)))
              .orderBy(asc(sales.purchasedAt), asc(sales.id)),
          ),
          database.query((db) =>
            db
              .select()
              .from(membershipPeriods)
              .where(and(eq(membershipPeriods.organizationId, organization.id), isNull(membershipPeriods.revokedAt))),
          ),
          database.query((db) =>
            db
              .select({ saleId: saleLineItems.saleId })
              .from(saleLineItems)
              .innerJoin(
                fulfillments,
                and(eq(fulfillments.saleLineItemId, saleLineItems.id), eq(fulfillments.organizationId, organization.id)),
              )
              .where(eq(saleLineItems.organizationId, organization.id)),
          ),
          showMoney
            ? database.query((db) =>
                db
                  .select()
                  .from(payments)
                  .where(
                    and(
                      eq(payments.organizationId, organization.id),
                      gte(payments.receivedAt, todayStartIso),
                      lte(payments.receivedAt, nowIso),
                    ),
                  ),
              )
            : Effect.succeed([]),
        ],
        { concurrency: 'unbounded' },
      )

      const activeMembershipIds = new Set(
        orgPeriods.filter((p) => p.startsAt <= nowIso && p.endsAt > nowIso).map((p) => p.membershipId),
      )

      const maxEndByMembership = new Map<string, string>()
      for (const period of orgPeriods) {
        const prev = maxEndByMembership.get(period.membershipId)
        if (!prev || period.endsAt > prev) maxEndByMembership.set(period.membershipId, period.endsAt)
      }
      let membershipsEndingCount = 0
      for (const endIso of maxEndByMembership.values()) {
        if (endIso > nowIso && endIso <= endingUntilIso) membershipsEndingCount += 1
      }

      const fulfilledSaleIds = new Set(orgFulfilledLines.map((row) => row.saleId))
      const unpaidSales = orgSales.filter((sale) => sale.paidMinor < sale.totalMinor)
      const awaitingFulfillment = orgSales.filter(
        (sale) => sale.paidMinor === sale.totalMinor && !fulfilledSaleIds.has(sale.id),
      )
      const newMembersToday = orgMembers.filter((m) => m.createdAt >= todayStartIso && m.createdAt <= nowIso).length

      const memberNameMap = new Map(orgMembers.map((m) => [m.id, m.name]))
      const overview: Schemas['StaffOverview'] = {
        currency: organization.currency,
        member_count: orgMembers.length,
        active_membership_count: activeMembershipIds.size,
        memberships_ending_count: membershipsEndingCount,
        new_members_today: newMembersToday,
        unpaid_sale_count: unpaidSales.length,
        awaiting_fulfillment_count: awaitingFulfillment.length,
        setup: {
          location: orgLocations.length > 0,
          product: orgProducts.length > 0,
          member: orgMembers.length > 0,
          sale: orgSales.length > 0,
        },
      }

      if (showMoney) {
        const salesToday = orgSales.filter((sale) => sale.purchasedAt >= todayStartIso && sale.purchasedAt <= nowIso)
        const byMethod = new Map<Schemas['PaymentMethod'], number>([
          ['cash', 0],
          ['bank_transfer', 0],
          ['online', 0],
        ])
        let collectedToday = 0
        for (const payment of todayPayments) {
          collectedToday += payment.amountMinor
          const method: Schemas['PaymentMethod'] =
            payment.paymentMethod === 'bank_transfer' || payment.paymentMethod === 'online'
              ? payment.paymentMethod
              : 'cash'
          byMethod.set(method, (byMethod.get(method) ?? 0) + payment.amountMinor)
        }

        const oldestUnpaid = unpaidSales[0]
        overview.money = {
          sales_today: {
            count: salesToday.length,
            total_minor: salesToday.reduce((sum, s) => sum + s.totalMinor, 0),
          },
          collected_today_minor: collectedToday,
          payments_today: (['cash', 'bank_transfer', 'online'] as const).map((method) => ({
            method,
            amount_minor: byMethod.get(method) ?? 0,
          })),
          due: {
            total_minor: unpaidSales.reduce((sum, s) => sum + (s.totalMinor - s.paidMinor), 0),
            oldest_sale: oldestUnpaid
              ? { id: oldestUnpaid.id, purchased_at: oldestUnpaid.purchasedAt }
              : null,
          },
          awaiting_fulfillment: awaitingFulfillment.slice(0, 3).map((sale) => ({
            sale_id: sale.id,
            member_name: memberNameMap.get(sale.memberId) ?? '',
          })),
        }
      }

      return c.json({ data: overview })
    }),
  ),
)

staffSettingsRoutes.get(
  '/team',
  requireStaff,
  requirePermission('staff:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const { data } = yield* loadTeamState(organization, actor, c.get('permissions') ?? [])
      return c.json({ data })
    }),
  ),
)

staffSettingsRoutes.post(
  '/team/invitations',
  requireStaff,
  requirePermission('staff:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const workos = yield* Workos
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const permissions = c.get('permissions') ?? []
      const body = yield* readJsonObject(c)
      const email = Predicate.isString(body.email) ? body.email.trim().toLowerCase() : ''
      const roleSlug = Predicate.isString(body.role) ? body.role.trim() : ''
      if (!EMAIL_RE.test(email) || email.length > 320) {
        return yield* apiError(422, 'staff_change_refused', 'Enter a valid email address.')
      }

      const { roles, workosOrgId } = yield* loadTeamState(organization, actor, permissions)
      yield* assertGrantableRole(roles, roleSlug, permissions)

      yield* workos.createInvitation({
        email,
        organizationId: workosOrgId,
        roleSlug,
        inviterUserId: actor.workosId,
      })
      const refreshed = yield* loadTeamState(organization, actor, permissions)
      return c.json({ data: refreshed.data }, 201)
    }),
  ),
)

staffSettingsRoutes.post(
  '/team/invitations/:id/revoke',
  requireStaff,
  requirePermission('staff:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const workos = yield* Workos
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const permissions = c.get('permissions') ?? []
      const invitationId = c.req.param('id')
      if (!INVITATION_ID_RE.test(invitationId)) {
        return yield* apiError(404, 'not_found', 'The record was not found.')
      }
      yield* loadTeamState(organization, actor, permissions)
      yield* workos.revokeInvitation(invitationId)
      const refreshed = yield* loadTeamState(organization, actor, permissions)
      return c.json({ data: refreshed.data })
    }),
  ),
)

staffSettingsRoutes.patch(
  '/team/members/:id',
  requireStaff,
  requirePermission('staff:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const workos = yield* Workos
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const permissions = c.get('permissions') ?? []
      const body = yield* readJsonObject(c)
      const roleSlug = Predicate.isString(body.role) ? body.role.trim() : ''

      const { membership, workosMembershipId } = yield* requireManageableMembership(
        organization.id,
        c.req.param('id'),
        actor.id,
      )
      const { roles } = yield* loadTeamState(organization, actor, permissions)
      yield* assertGrantableRole(roles, roleSlug, permissions)

      yield* workos.updateMembershipRole(workosMembershipId, roleSlug)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* database.query((db) =>
        db
          .update(organizationMemberships)
          .set({ role: roleSlug, updatedAt: nowIso })
          .where(eq(organizationMemberships.id, membership.id)),
      )

      const refreshed = yield* loadTeamState(organization, actor, permissions)
      return c.json({ data: refreshed.data })
    }),
  ),
)

staffSettingsRoutes.delete(
  '/team/members/:id',
  requireStaff,
  requirePermission('staff:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const workos = yield* Workos
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const permissions = c.get('permissions') ?? []

      const { membership, workosMembershipId } = yield* requireManageableMembership(
        organization.id,
        c.req.param('id'),
        actor.id,
      )
      yield* loadTeamState(organization, actor, permissions)
      yield* workos.deleteMembership(workosMembershipId)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* database.query((db) =>
        db
          .update(organizationMemberships)
          .set({ workosDeletedAt: nowIso, updatedAt: nowIso })
          .where(eq(organizationMemberships.id, membership.id)),
      )

      const refreshed = yield* loadTeamState(organization, actor, permissions)
      return c.json({ data: refreshed.data })
    }),
  ),
)
