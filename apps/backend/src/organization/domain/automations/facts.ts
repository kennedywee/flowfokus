import type { Schemas } from '@flowfokus/api'
import type { OrganizationRow } from '../../../directory/schema.ts'

type Trigger = Schemas['AutomationTrigger']
type Fact = Schemas['AppFactFill']['from']

export type Business = Pick<OrganizationRow, 'id' | 'name' | 'timezone'>

const KNOWN: Record<Trigger['type'], { texts: readonly string[]; fills: readonly Fact[] }> = {
  'member.created': { texts: [], fills: [] },
  'member.birthday': { texts: [], fills: [] },
  'membership.ending': { texts: ['end_date'], fills: [] },
  'session.upcoming': { texts: ['program_name', 'session_date', 'session_time'], fills: ['program', 'program_name', 'session_date'] },
}

export const knownTexts = ({ type }: Trigger): readonly string[] => ['member_name', 'business_name', ...KNOWN[type].texts]
export const knownFills = ({ type }: Trigger): readonly Fact[] => ['member', 'member_name', ...KNOWN[type].fills]

const PLACEHOLDER = /\{([a-z_]+)\}/g

export const placeholdersOf = (text: string): string[] => [...text.matchAll(PLACEHOLDER)].map(([, name = '']) => name)

export const fillText = (text: string, facts: Readonly<Record<string, string>>): string =>
  text.replace(PLACEHOLDER, (whole, name: string) => facts[name] ?? whole)

export const dateText = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone }).format(new Date(iso))

export const timeText = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(iso))
