export const PROGRAM_KINDS = ['group_class', 'event', 'appointment'] as const
export const PRODUCT_KINDS = ['membership', 'pass', 'ticket'] as const
export const BENEFIT_KINDS = ['gym_access', 'program_access'] as const
export const SALE_CHANNELS = ['desk', 'online'] as const
export const PAYMENT_METHODS = ['cash', 'bank_transfer', 'online'] as const
export const BENEFIT_GRANT_ORIGINS = ['purchase'] as const
export const CHECKOUT_STATUSES = ['open', 'paid', 'cancelled'] as const
export const OBJECT_PURPOSES = ['form', 'object', 'screen'] as const
export const FORM_ASKED = ['never', 'once', 'every_booking'] as const
export const OBJECT_LINK_TARGETS = ['member', 'booking'] as const
export const APP_VERSION_STATUSES = ['draft', 'live', 'past', 'discarded'] as const
export const APP_SOURCES = ['staff', 'blueprint', 'agent'] as const
export const JOB_KINDS = ['release_checkout_hold', 'run_automations'] as const

export type ProgramKind = (typeof PROGRAM_KINDS)[number]
export type ProductKind = (typeof PRODUCT_KINDS)[number]
export type BenefitKind = (typeof BENEFIT_KINDS)[number]
export type FormAsked = (typeof FORM_ASKED)[number]
export type ObjectLinkTarget = (typeof OBJECT_LINK_TARGETS)[number]
export type AppSource = (typeof APP_SOURCES)[number]
export type JobKind = (typeof JOB_KINDS)[number]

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
