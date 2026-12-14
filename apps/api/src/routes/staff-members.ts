import type { Schemas } from '@flowfokus/api'
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { memberLinkCodes, members } from '../db/schema.ts'
import type { AppContext } from '../env.ts'
import { getActor, getStaffOrganization, requirePermission, requireStaff } from '../http/auth.ts'
import { ApiError } from '../http/errors.ts'
import { readJsonObject, requireIdempotencyKey } from '../http/idempotency.ts'
import { loadMemberDetail, loadSales } from '../domain/serializers.ts'
import { recordRenewalSale } from '../domain/sales.ts'

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const CODE_LENGTH = 12
const CODE_LIFETIME_MS = 7 * 86_400_000

export async function digestLinkCode(code: string, secret: string): Promise<string> {
  const normalized = code.toUpperCase().replace(/[^0-9A-Z]/g, '')
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`member-link:${normalized}`))
  return Array.from(new Uint8Array(mac))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

function generateLinkCode(): string {
  const bytes = new Uint8Array(CODE_LENGTH)
  crypto.getRandomValues(bytes)
  let raw = ''
  for (const byte of bytes) {
    raw += CODE_ALPHABET[byte % CODE_ALPHABET.length] ?? '2'
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`
}

export const staffMemberRoutes = new Hono<AppContext>()

staffMemberRoutes.use('*', requireStaff)

staffMemberRoutes.get('/', requirePermission('members:read'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const q = c.req.query('q')?.trim().toLowerCase() ?? ''

  const rows = await db
    .select()
    .from(members)
    .where(eq(members.organizationId, organization.id))
    .orderBy(desc(members.createdAt), desc(members.id))
    .limit(q ? 500 : 200)

  const filtered = q
    ? rows.filter((m) => m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q)).slice(0, 200)
    : rows

  const data: Schemas['Member'][] = filtered.map((m) => ({
    id: m.id,
    name: m.name,
    email: m.email,
    created_at: m.createdAt,
  }))
  return c.json({ data })
})

staffMemberRoutes.get('/:id', requirePermission('members:read'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const memberId = c.req.param('id')
  const rows = await db
    .select()
    .from(members)
    .where(and(eq(members.organizationId, organization.id), eq(members.id, memberId)))
    .limit(1)
  const member = rows[0]
  if (!member) throw new ApiError(404, 'not_found', 'The record was not found.')

  const { detail } = await loadMemberDetail(db, organization.id, member, c.get('now').toISOString())
  return c.json({ data: detail })
})

staffMemberRoutes.post('/', requirePermission('members:create'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const body = await readJsonObject(c)
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : ''
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''

  const errors: Record<string, string[]> = {}
  if (!name) errors.name = ["can't be blank"]
  else if (name.length > 200) errors.name = ['is too long (maximum is 200 characters)']
  if (!email) errors.email = ["can't be blank"]
  else if (email.length > 320 || !EMAIL_RE.test(email)) errors.email = ['is not a valid email address']

  if (Object.keys(errors).length > 0) {
    throw new ApiError(422, 'validation_failed', 'Member is invalid.', errors)
  }

  const existing = await db
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.organizationId, organization.id), sql`lower(${members.email}) = ${email}`))
    .limit(1)
  if (existing[0]) {
    throw new ApiError(422, 'validation_failed', 'Member is invalid.', {
      email: ['is already used by another member'],
    })
  }

  const id = crypto.randomUUID()
  const nowIso = c.get('now').toISOString()
  await db.insert(members).values({
    id,
    organizationId: organization.id,
    name,
    email,
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  const data: Schemas['Member'] = { id, name, email, created_at: nowIso }
  return c.json({ data }, 201)
})

staffMemberRoutes.post('/:member_id/link', requirePermission('members:link'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const actor = getActor(c)
  const memberId = c.req.param('member_id')

  const rows = await db
    .select()
    .from(members)
    .where(and(eq(members.organizationId, organization.id), eq(members.id, memberId)))
    .limit(1)
  const member = rows[0]
  if (!member) throw new ApiError(404, 'not_found', 'The record was not found.')
  if (member.userId) {
    throw new ApiError(422, 'member_already_linked', `${member.name} is already linked to a sign-in. Unlink first to issue a new code.`)
  }

  const now = c.get('now')
  const nowIso = now.toISOString()
  const expiresAt = new Date(now.getTime() + CODE_LIFETIME_MS).toISOString()
  const code = generateLinkCode()
  const secret = c.env.WORKER_SECRET || 'flowfokus-member-link-local-secret'
  const codeDigest = await digestLinkCode(code, secret)

  await db
    .update(memberLinkCodes)
    .set({ expiresAt: nowIso, updatedAt: nowIso })
    .where(
      and(
        eq(memberLinkCodes.organizationId, organization.id),
        eq(memberLinkCodes.memberId, member.id),
        isNull(memberLinkCodes.usedAt),
        gt(memberLinkCodes.expiresAt, nowIso),
      ),
    )

  await db.insert(memberLinkCodes).values({
    id: crypto.randomUUID(),
    organizationId: organization.id,
    memberId: member.id,
    createdByUserId: actor.id,
    codeDigest,
    expiresAt,
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  return c.json({ data: { member_id: member.id, code, expires_at: expiresAt } }, 201)
})

staffMemberRoutes.delete('/:member_id/link', requirePermission('members:link'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const memberId = c.req.param('member_id')
  const rows = await db
    .select()
    .from(members)
    .where(and(eq(members.organizationId, organization.id), eq(members.id, memberId)))
    .limit(1)
  const member = rows[0]
  if (!member) throw new ApiError(404, 'not_found', 'The record was not found.')

  const nowIso = c.get('now').toISOString()
  await db
    .update(memberLinkCodes)
    .set({ expiresAt: nowIso, updatedAt: nowIso })
    .where(
      and(
        eq(memberLinkCodes.organizationId, organization.id),
        eq(memberLinkCodes.memberId, member.id),
        isNull(memberLinkCodes.usedAt),
        gt(memberLinkCodes.expiresAt, nowIso),
      ),
    )
  await db
    .update(members)
    .set({ userId: null, updatedAt: nowIso })
    .where(eq(members.id, member.id))

  const updated = { ...member, userId: null }
  const { detail } = await loadMemberDetail(db, organization.id, updated, nowIso)
  return c.json({ data: detail })
})

staffMemberRoutes.post('/:member_id/renewals', requirePermission('purchases:create'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const actor = getActor(c)
  const idempotencyKey = requireIdempotencyKey(c)
  const body = await readJsonObject(c)
  const locationId = typeof body.location_id === 'string' ? body.location_id : ''

  const { saleId, created } = await recordRenewalSale(
    db,
    organization,
    actor.id,
    idempotencyKey,
    c.req.param('member_id'),
    locationId,
    c.get('now').toISOString(),
  )
  const { staff } = await loadSales(db, organization.id, { saleId })
  const sale = staff[0]
  if (!sale) throw new ApiError(404, 'not_found', 'The record was not found.')
  return c.json({ data: sale }, created ? 201 : 200)
})
