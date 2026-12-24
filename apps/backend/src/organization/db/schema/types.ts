export const PROGRAM_KINDS = ['group_class', 'event', 'appointment'] as const
export const PRODUCT_KINDS = ['membership', 'pass', 'ticket'] as const
export const BENEFIT_KINDS = ['gym_access', 'program_access'] as const
export const SALE_CHANNELS = ['desk', 'online'] as const
export const PAYMENT_METHODS = ['cash', 'bank_transfer', 'online'] as const
export const BENEFIT_GRANT_ORIGINS = ['purchase'] as const
export const CHECKOUT_STATUSES = ['open', 'paid', 'cancelled'] as const
export const METAOBJECT_KINDS = ['form', 'custom', 'custom_fields'] as const
export const FORM_ASKED = ['never', 'once', 'every_booking'] as const
export const METAOBJECT_LINK_TARGETS = ['member', 'booking'] as const
export const APP_VERSION_STATUSES = ['draft', 'live', 'past', 'discarded'] as const
export const APP_PURPOSES = ['app', 'business'] as const
export const AUTOMATION_VERSION_STATUSES = ['draft', 'live', 'past'] as const
export const AUTOMATION_RUN_STATUSES = ['running', 'waiting', 'done', 'stopped', 'failed'] as const
export const AUTOMATION_STEP_STATUSES = ['waiting', 'done', 'skipped', 'failed'] as const
export const APP_SOURCES = ['staff', 'blueprint', 'agent'] as const
export const JOB_KINDS = ['release_checkout_hold', 'run_automations', 'start_automation', 'advance_automation_run', 'delete_old_events'] as const
export const ACTOR_TYPES = ['staff', 'member', 'automation', 'system'] as const
export const EVENT_TYPES = [
  'member.created',
  'sale.created',
  'sale.paid',
  'sale.refunded',
  'sale.voided',
  'payment.created',
  'refund.created',
  'booking.confirmed',
  'booking.cancelled',
  'entry.created',
  'entry.updated',
  'entry.archived',
] as const

export type ProgramKind = (typeof PROGRAM_KINDS)[number]
export type ProductKind = (typeof PRODUCT_KINDS)[number]
export type BenefitKind = (typeof BENEFIT_KINDS)[number]
export type FormAsked = (typeof FORM_ASKED)[number]
export type MetaobjectLinkTarget = (typeof METAOBJECT_LINK_TARGETS)[number]
export type AppSource = (typeof APP_SOURCES)[number]
export type JobKind = (typeof JOB_KINDS)[number]
export type ActorType = (typeof ACTOR_TYPES)[number]
export type EventType = (typeof EVENT_TYPES)[number]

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

interface SaleFacts {
  member_id: string
  total_minor: number
  currency: string
}

interface SoldFacts extends SaleFacts {
  product_ids: readonly string[]
}

interface BookingFacts {
  member_id?: string
  sale_id?: string
  program_id: string
  occurrence_id: string
  starts_at: string
}

interface EntryFacts {
  metaobject_id: string
  metaobject_type: string
  app_id?: string
}

// WHY: Events hold no personal details, so a payload has no names, emails, reasons, or entry values.
export interface EventPayloads extends Record<EventType, object> {
  'member.created': Record<string, never>
  'sale.created': SoldFacts
  'sale.paid': SoldFacts
  'sale.refunded': { member_id: string; refunded_minor: number; currency: string }
  'sale.voided': SaleFacts
  'payment.created': {
    sale_id: string
    member_id: string
    amount_minor: number
    currency: string
    payment_method: (typeof PAYMENT_METHODS)[number]
  }
  'refund.created': { sale_id: string; payment_id: string; member_id: string; amount_minor: number; currency: string }
  'booking.confirmed': BookingFacts
  'booking.cancelled': BookingFacts
  'entry.created': EntryFacts
  'entry.updated': EntryFacts & { changed_fields: readonly string[] }
  'entry.archived': EntryFacts
}
