import type { Schemas } from '@flowfokus/api'
import type { PriceRow, ProductBenefitRow } from '../../db/schema.ts'

export const OFFER_KINDS = ['membership', 'pass'] as const

export function serializeBenefit(
  benefit: ProductBenefitRow,
  locationNames: Map<string, string>,
  programNames: Map<string, string>,
): Schemas['PublicBenefit'] {
  return {
    kind: benefit.kind,
    name: benefit.name,
    usage_limit: benefit.usageLimit,
    location_name: benefit.locationId ? (locationNames.get(benefit.locationId) ?? null) : null,
    program_kind: benefit.programKind,
    program_names: benefit.programIds.flatMap((id) => {
      const name = programNames.get(id)
      return name ? [name] : []
    }),
  }
}

export function serializePrice(price: PriceRow): Schemas['PublicPrice'] {
  return {
    id: price.id,
    variant_id: price.variantId,
    label: price.label,
    amount_minor: price.amountMinor,
    currency: price.currency,
    duration_days: price.durationDays,
  }
}

export function formatUserName(firstName: string | null, lastName: string | null, email: string): string {
  const full = [firstName, lastName].filter((part): part is string => Boolean(part && part.trim())).join(' ')
  return full || email
}
