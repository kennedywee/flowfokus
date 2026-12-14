import { and, eq, isNull, ne, or } from 'drizzle-orm'
import { Hono } from 'hono'
import type { AppDb } from '../db/client.ts'
import { locations, prices, productBenefits, products, productVariants, programs } from '../db/schema.ts'
import type { AppContext, OrganizationRow } from '../env.ts'
import { getStaffOrganization, requirePermission, requireStaff } from '../http/auth.ts'
import { ApiError } from '../http/errors.ts'
import { readJsonObject } from '../http/idempotency.ts'
import { loadStaffProducts } from '../domain/serializers.ts'

const MAX_BENEFITS = 10
const MAX_DURATION_DAYS = 3660

interface NormalizedBenefit {
  kind: 'gym_access' | 'program_access'
  name: string
  usageLimit: number | null
  locationId: string | null
  programIds: string[]
  programKind: 'group_class' | 'event' | 'appointment' | null
}

async function normalizeBenefits(
  db: AppDb,
  organizationId: string,
  rawList: unknown,
): Promise<NormalizedBenefit[]> {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    throw new ApiError(422, 'validation_failed', 'Product is invalid.', {
      benefits: ['must include at least one benefit'],
    })
  }
  if (rawList.length > MAX_BENEFITS) {
    throw new ApiError(422, 'validation_failed', 'Product is invalid.', {
      benefits: [`can include at most ${MAX_BENEFITS} benefits`],
    })
  }

  const [orgLocations, orgPrograms] = await Promise.all([
    db.select({ id: locations.id }).from(locations).where(eq(locations.organizationId, organizationId)),
    db.select({ id: programs.id }).from(programs).where(eq(programs.organizationId, organizationId)),
  ])
  const validLocations = new Set(orgLocations.map((l) => l.id))
  const validPrograms = new Set(orgPrograms.map((p) => p.id))

  const result: NormalizedBenefit[] = []
  for (const raw of rawList) {
    if (typeof raw !== 'object' || raw === null) {
      throw new ApiError(422, 'validation_failed', 'Product is invalid.', { benefits: ['must be objects'] })
    }
    const item = raw as Record<string, unknown>
    const kind = item.kind === 'program_access' ? 'program_access' : 'gym_access'
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    if (!name) {
      throw new ApiError(422, 'validation_failed', 'Product is invalid.', { benefits: ["name can't be blank"] })
    }
    const usageLimit =
      item.usage_limit === undefined || item.usage_limit === null || item.usage_limit === ''
        ? null
        : typeof item.usage_limit === 'number' && Number.isInteger(item.usage_limit) && item.usage_limit > 0
          ? item.usage_limit
          : (() => {
              throw new ApiError(422, 'validation_failed', 'Product is invalid.', {
                usage_limit: ['must be greater than 0'],
              })
            })()
    const locationId =
      typeof item.location_id === 'string' && item.location_id.trim() ? item.location_id.trim() : null
    if (locationId && !validLocations.has(locationId)) {
      throw new ApiError(422, 'validation_failed', 'Product is invalid.', { location_id: ['was not found'] })
    }

    const rawProgramIds =
      kind === 'program_access' && Array.isArray(item.program_ids)
        ? [...new Set(item.program_ids.filter((id): id is string => typeof id === 'string' && id.trim() !== ''))]
        : []
    const rawProgramKind =
      kind === 'program_access' && typeof item.program_kind === 'string' && item.program_kind.trim()
        ? item.program_kind.trim()
        : null

    if (rawProgramIds.some((id) => !validPrograms.has(id))) {
      throw new ApiError(422, 'validation_failed', 'Product is invalid.', { program_ids: ['were not found'] })
    }
    if (rawProgramIds.length > 0 && rawProgramKind !== null) {
      throw new ApiError(422, 'validation_failed', 'Product is invalid.', {
        program_kind: ['cannot be combined with selected programs'],
      })
    }
    const programKind =
      rawProgramKind === null
        ? null
        : rawProgramKind === 'group_class' || rawProgramKind === 'event' || rawProgramKind === 'appointment'
          ? rawProgramKind
          : (() => {
              throw new ApiError(422, 'validation_failed', 'Product is invalid.', {
                program_kind: ['is not included in the list'],
              })
            })()

    result.push({
      kind,
      name,
      usageLimit,
      locationId,
      programIds: rawProgramIds,
      programKind,
    })
  }
  return result
}

async function replaceVariantBenefits(
  db: AppDb,
  organizationId: string,
  productId: string,
  variantId: string,
  benefits: NormalizedBenefit[],
  nowIso: string,
): Promise<void> {
  await db
    .delete(productBenefits)
    .where(and(eq(productBenefits.organizationId, organizationId), eq(productBenefits.variantId, variantId)))
  for (const b of benefits) {
    await db.insert(productBenefits).values({
      id: crypto.randomUUID(),
      organizationId,
      productId,
      variantId,
      locationId: b.locationId,
      kind: b.kind,
      name: b.name,
      usageLimit: b.usageLimit,
      programIds: JSON.stringify(b.programIds),
      programKind: b.programKind,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
  }
}

async function setVariantPrice(
  db: AppDb,
  organization: OrganizationRow,
  productId: string,
  variantId: string,
  rawPrice: Record<string, unknown>,
  nowIso: string,
): Promise<void> {
  const amountMinor = rawPrice.amount_minor
  const durationDays = rawPrice.duration_days
  if (typeof amountMinor !== 'number' || !Number.isInteger(amountMinor) || amountMinor < 0) {
    throw new ApiError(422, 'validation_failed', 'Price is invalid.', { amount_minor: ['must be 0 or more'] })
  }
  if (
    typeof durationDays !== 'number' ||
    !Number.isInteger(durationDays) ||
    durationDays < 1 ||
    durationDays > MAX_DURATION_DAYS
  ) {
    throw new ApiError(422, 'validation_failed', 'Price is invalid.', {
      duration_days: [`must be between 1 and ${MAX_DURATION_DAYS}`],
    })
  }
  const label =
    typeof rawPrice.label === 'string' && rawPrice.label.trim() ? rawPrice.label.trim() : `${durationDays} days`

  const livePrices = await db
    .select()
    .from(prices)
    .where(
      and(
        eq(prices.organizationId, organization.id),
        eq(prices.variantId, variantId),
        isNull(prices.archivedAt),
      ),
    )

  const current = livePrices.find((p) => p.available) ?? livePrices[0]
  if (current && current.amountMinor === amountMinor && current.durationDays === durationDays) {
    if (typeof rawPrice.label === 'string' && rawPrice.label.trim() && rawPrice.label.trim() !== current.label) {
      await db.update(prices).set({ label, updatedAt: nowIso }).where(eq(prices.id, current.id))
    }
    return
  }

  const available = current ? current.available : true
  for (const oldPrice of livePrices) {
    await db
      .update(prices)
      .set({ available: false, archivedAt: nowIso, updatedAt: nowIso })
      .where(eq(prices.id, oldPrice.id))
  }

  await db.insert(prices).values({
    id: crypto.randomUUID(),
    organizationId: organization.id,
    productId,
    variantId,
    label,
    amountMinor,
    currency: organization.currency,
    durationDays,
    available,
    createdAt: nowIso,
    updatedAt: nowIso,
  })
}

async function applyProductVariants(
  db: AppDb,
  organization: OrganizationRow,
  productId: string,
  rawVariants: unknown,
  nowIso: string,
): Promise<void> {
  if (!Array.isArray(rawVariants) || rawVariants.length === 0) {
    throw new ApiError(422, 'validation_failed', 'Product is invalid.', {
      variants: ['must include at least one variant'],
    })
  }

  const existing = await db
    .select()
    .from(productVariants)
    .where(and(eq(productVariants.organizationId, organization.id), eq(productVariants.productId, productId)))
  const existingById = new Map(existing.map((v) => [v.id, v]))

  const list = rawVariants as unknown[]
  for (let i = 0; i < list.length; i += 1) {
    const raw: unknown = list[i]
    if (typeof raw !== 'object' || raw === null) {
      throw new ApiError(422, 'validation_failed', 'Product is invalid.', { variants: ['must be objects'] })
    }
    const item = raw as Record<string, unknown>
    const rawId = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : null
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : null

    let variantId: string
    if (rawId) {
      const found = existingById.get(rawId)
      if (!found) throw new ApiError(404, 'not_found', 'The record was not found.')
      variantId = found.id
      await db
        .update(productVariants)
        .set({ name, position: i, updatedAt: nowIso })
        .where(eq(productVariants.id, variantId))
    } else {
      variantId = crypto.randomUUID()
      await db.insert(productVariants).values({
        id: variantId,
        organizationId: organization.id,
        productId,
        name,
        position: i,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
    }

    if ('benefits' in item) {
      const normalized = await normalizeBenefits(db, organization.id, item.benefits)
      await replaceVariantBenefits(db, organization.id, productId, variantId, normalized, nowIso)
    }

    if (typeof item.price === 'object' && item.price !== null && !Array.isArray(item.price)) {
      await setVariantPrice(db, organization, productId, variantId, item.price as Record<string, unknown>, nowIso)
    }
  }
}

export const staffCatalogRoutes = new Hono<AppContext>()

staffCatalogRoutes.use('*', requireStaff)

staffCatalogRoutes.get('/products', requirePermission('products:read'), async (c) => {
  const organization = getStaffOrganization(c)
  const data = await loadStaffProducts(c.get('db'), organization.id)
  return c.json({ data })
})

staffCatalogRoutes.post('/products', requirePermission('products:create'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const body = await readJsonObject(c)
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const description = typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null
  const published = body.published === true
  const kind = body.kind === undefined ? 'membership' : body.kind

  if (kind !== 'membership' && kind !== 'pass') {
    throw new ApiError(400, 'bad_request', 'kind must be membership or pass')
  }
  if (!name) {
    throw new ApiError(422, 'validation_failed', 'Product is invalid.', { name: ["can't be blank"] })
  }

  const productId = crypto.randomUUID()
  const nowIso = c.get('now').toISOString()

  if ('variants' in body) {
    await db.insert(products).values({
      id: productId,
      organizationId: organization.id,
      name,
      description,
      kind,
      published,
      position: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    await applyProductVariants(db, organization, productId, body.variants, nowIso)
  } else {
    const normalized = await normalizeBenefits(db, organization.id, body.benefits)
    await db.insert(products).values({
      id: productId,
      organizationId: organization.id,
      name,
      description,
      kind,
      published,
      position: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    const variantId = crypto.randomUUID()
    await db.insert(productVariants).values({
      id: variantId,
      organizationId: organization.id,
      productId,
      name: null,
      position: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    await replaceVariantBenefits(db, organization.id, productId, variantId, normalized, nowIso)
  }

  const [created] = await loadStaffProducts(db, organization.id, productId)
  return c.json({ data: created }, 201)
})

staffCatalogRoutes.patch('/products/:id', requirePermission('products:update'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const productId = c.req.param('id')

  const rows = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.organizationId, organization.id),
        eq(products.id, productId),
        or(eq(products.kind, 'membership'), eq(products.kind, 'pass')),
      ),
    )
    .limit(1)
  const product = rows[0]
  if (!product) throw new ApiError(404, 'not_found', 'The record was not found.')

  const body = await readJsonObject(c)
  const nowIso = c.get('now').toISOString()
  const name = 'name' in body ? (typeof body.name === 'string' ? body.name.trim() : '') : product.name
  const description =
    'description' in body
      ? typeof body.description === 'string' && body.description.trim()
        ? body.description.trim()
        : null
      : product.description
  const published = 'published' in body ? Boolean(body.published) : product.published

  if (!name) {
    throw new ApiError(422, 'validation_failed', 'Product is invalid.', { name: ["can't be blank"] })
  }

  await db
    .update(products)
    .set({ name, description, published, updatedAt: nowIso })
    .where(eq(products.id, product.id))

  if ('variants' in body) {
    await applyProductVariants(db, organization, product.id, body.variants, nowIso)
  } else if ('benefits' in body) {
    const normalized = await normalizeBenefits(db, organization.id, body.benefits)
    const variants = await db
      .select()
      .from(productVariants)
      .where(and(eq(productVariants.organizationId, organization.id), eq(productVariants.productId, product.id)))
    const defaultVariant = variants.find((v) => v.archivedAt === null) ?? variants[0]
    if (defaultVariant) {
      await replaceVariantBenefits(db, organization.id, product.id, defaultVariant.id, normalized, nowIso)
    }
  }

  const [updated] = await loadStaffProducts(db, organization.id, product.id)
  return c.json({ data: updated })
})

staffCatalogRoutes.post('/products/:product_id/prices', requirePermission('products:update'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const productId = c.req.param('product_id')

  const productRows = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.organizationId, organization.id),
        eq(products.id, productId),
        or(eq(products.kind, 'membership'), eq(products.kind, 'pass')),
      ),
    )
    .limit(1)
  if (!productRows[0]) throw new ApiError(404, 'not_found', 'The record was not found.')

  const body = await readJsonObject(c)
  const label = typeof body.label === 'string' ? body.label.trim() : ''
  const amountMinor = body.amount_minor
  const durationDays = body.duration_days
  const requestedVariantId = typeof body.variant_id === 'string' && body.variant_id.trim() ? body.variant_id.trim() : null

  const errors: Record<string, string[]> = {}
  if (!label) errors.label = ["can't be blank"]
  if (typeof amountMinor !== 'number' || !Number.isInteger(amountMinor) || amountMinor < 0) {
    errors.amount_minor = ['must be greater than or equal to 0']
  }
  if (
    typeof durationDays !== 'number' ||
    !Number.isInteger(durationDays) ||
    durationDays < 1 ||
    durationDays > MAX_DURATION_DAYS
  ) {
    errors.duration_days = [`must be between 1 and ${MAX_DURATION_DAYS}`]
  }
  if (Object.keys(errors).length > 0) {
    throw new ApiError(422, 'validation_failed', 'Price is invalid.', errors)
  }

  const variantRows = await db
    .select()
    .from(productVariants)
    .where(and(eq(productVariants.organizationId, organization.id), eq(productVariants.productId, productId)))
  const variant = requestedVariantId
    ? variantRows.find((v) => v.id === requestedVariantId)
    : (variantRows.find((v) => v.archivedAt === null) ?? variantRows[0])
  if (!variant) {
    throw new ApiError(422, 'validation_failed', 'Price is invalid.', { variant_id: ['must belong to the product'] })
  }
  if (variant.archivedAt !== null) {
    throw new ApiError(422, 'validation_failed', 'Price is invalid.', { variant_id: ['is archived'] })
  }

  const nowIso = c.get('now').toISOString()
  await db.insert(prices).values({
    id: crypto.randomUUID(),
    organizationId: organization.id,
    productId,
    variantId: variant.id,
    label,
    amountMinor: amountMinor as number,
    currency: organization.currency,
    durationDays: durationDays as number,
    available: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  const [updated] = await loadStaffProducts(db, organization.id, productId)
  return c.json({ data: updated }, 201)
})

staffCatalogRoutes.patch('/prices/:id', requirePermission('products:update'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const priceId = c.req.param('id')

  const rows = await db
    .select()
    .from(prices)
    .where(and(eq(prices.organizationId, organization.id), eq(prices.id, priceId)))
    .limit(1)
  const price = rows[0]
  if (!price) throw new ApiError(404, 'not_found', 'The record was not found.')

  const body = await readJsonObject(c)
  const label = 'label' in body ? (typeof body.label === 'string' ? body.label.trim() : '') : price.label
  const available = 'available' in body ? Boolean(body.available) : price.available

  const errors: Record<string, string[]> = {}
  if (!label) errors.label = ["can't be blank"]
  if (price.archivedAt !== null && available !== price.available) {
    errors.available = ['cannot change on an archived price']
  }
  if (Object.keys(errors).length > 0) {
    throw new ApiError(422, 'validation_failed', 'Price is invalid.', errors)
  }

  await db
    .update(prices)
    .set({ label, available, updatedAt: c.get('now').toISOString() })
    .where(eq(prices.id, price.id))

  const [updated] = await loadStaffProducts(db, organization.id, price.productId)
  return c.json({ data: updated })
})

staffCatalogRoutes.post('/prices/:id/archive', requirePermission('products:update'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const priceId = c.req.param('id')

  const rows = await db
    .select()
    .from(prices)
    .where(and(eq(prices.organizationId, organization.id), eq(prices.id, priceId)))
    .limit(1)
  const price = rows[0]
  if (!price) throw new ApiError(404, 'not_found', 'The record was not found.')

  if (price.archivedAt === null) {
    const nowIso = c.get('now').toISOString()
    await db
      .update(prices)
      .set({ available: false, archivedAt: nowIso, updatedAt: nowIso })
      .where(eq(prices.id, price.id))
  }

  const [updated] = await loadStaffProducts(db, organization.id, price.productId)
  return c.json({ data: updated })
})

staffCatalogRoutes.post('/variants/:id/archive', requirePermission('products:update'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const variantId = c.req.param('id')

  const rows = await db
    .select()
    .from(productVariants)
    .where(and(eq(productVariants.organizationId, organization.id), eq(productVariants.id, variantId)))
    .limit(1)
  const variant = rows[0]
  if (!variant) throw new ApiError(404, 'not_found', 'The record was not found.')

  if (variant.archivedAt === null) {
    const otherLive = await db
      .select({ id: productVariants.id })
      .from(productVariants)
      .where(
        and(
          eq(productVariants.organizationId, organization.id),
          eq(productVariants.productId, variant.productId),
          isNull(productVariants.archivedAt),
          ne(productVariants.id, variant.id),
        ),
      )
      .limit(1)
    if (!otherLive[0]) {
      throw new ApiError(422, 'last_variant', 'A product keeps at least one variant.')
    }

    const nowIso = c.get('now').toISOString()
    await db
      .update(productVariants)
      .set({ archivedAt: nowIso, updatedAt: nowIso })
      .where(eq(productVariants.id, variant.id))
    await db
      .update(prices)
      .set({ available: false, archivedAt: nowIso, updatedAt: nowIso })
      .where(
        and(
          eq(prices.organizationId, organization.id),
          eq(prices.variantId, variant.id),
          isNull(prices.archivedAt),
        ),
      )
  }

  const [updated] = await loadStaffProducts(db, organization.id, variant.productId)
  return c.json({ data: updated })
})
