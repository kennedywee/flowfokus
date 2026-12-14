export const MEMBERSHIP_STATUSES = ['active', 'inactive', 'pending'] as const
export const FEATURE_STATES = ['off', 'labs', 'on'] as const
export const PROGRAM_KINDS = ['group_class', 'event', 'appointment'] as const
export const PRODUCT_KINDS = ['membership', 'pass', 'ticket'] as const
export const BENEFIT_KINDS = ['gym_access', 'program_access'] as const
export const SALE_CHANNELS = ['desk', 'online'] as const
export const PAYMENT_METHODS = ['cash', 'bank_transfer', 'online'] as const
export const BENEFIT_GRANT_ORIGINS = ['purchase'] as const
export const CHECKOUT_STATUSES = ['open', 'paid', 'cancelled'] as const
export const WORKOS_EVENT_STATUSES = ['pending', 'processed', 'ignored', 'failed'] as const

export type ProgramKind = (typeof PROGRAM_KINDS)[number]
export type ProductKind = (typeof PRODUCT_KINDS)[number]
export type BenefitKind = (typeof BENEFIT_KINDS)[number]

interface StoredBenefitTerm {
  kind: BenefitKind
  name: string
  usage_limit: number | null
  location_id: string | null
  program_ids: string[]
  program_kind: ProgramKind | null
}

export interface StoredLineTerms {
  kind: ProductKind
  duration_days: number | null
  benefits: StoredBenefitTerm[]
}

export interface StoredAttendee {
  member_id?: string | null
  guest_name?: string | null
  guest_email?: string | null
}
