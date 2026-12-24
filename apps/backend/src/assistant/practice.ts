import type { AssistantMessage, TranscriptContext } from '@earendil-works/pi-ai'
import type { Provider } from '@earendil-works/pi-ai/models'
import { fauxAssistantMessage, fauxProvider, type FauxResponseStep, fauxToolCall } from '@earendil-works/pi-ai/providers/faux'
import type { Schemas } from '@flowfokus/api'
import { BLUEPRINTS } from '../organization/domain/apps/index.ts'

type Summary = { app_id: string; name: string; archived: boolean }
type Design = { app_id: string; revision: number; live: Schemas['AppManifest'] | null; draft: Schemas['AppManifest'] | null }

const NOTE = 'Practice answer, without an AI model.'
const [BLUEPRINT] = BLUEPRINTS

const PAGES: readonly (readonly [asked: RegExp, tool: string, input: Parameters<typeof fauxToolCall>[1]])[] = [
  [/\bform\b|waiver/i, 'draft_form', { name: 'Waiver', asked: 'once', fields: [{ label: 'I accept the risk', kind: 'checkbox', required: true }] }],
  [/\bclass\b|program/i, 'draft_program', {
    name: 'Yoga', kind: 'group_class', capacity: 12, duration_minutes: 60, schedule: { time: '18:30', weeks: 4, weekdays: ['monday', 'wednesday'] },
  }],
  [/membership|\bpass\b/i, 'draft_product', {
    name: 'Unlimited', kind: 'membership', variants: [{ amount: '120', duration_days: 30, benefits: [{ kind: 'gym_access', name: 'General access' }] }],
  }],
  [/metaobject/i, 'draft_metaobject', { name: 'Coach profile', fields: [{ label: 'Name', kind: 'text', required: true }] }],
  [/members/i, 'open_page', { page: 'members' }],
]

const use = (name: string, input: Parameters<typeof fauxToolCall>[1] = {}) =>
  fauxAssistantMessage([fauxToolCall(name, input)], { stopReason: 'toolUse' })

function resultsOf({ messages }: TranscriptContext): Map<string, unknown> {
  const last = messages.map(({ role }) => role).lastIndexOf('user')
  return new Map(
    messages.slice(last).flatMap((message) => {
      if (message.role !== 'toolResult' || message.isError) return []
      const [block] = message.content
      return block?.type === 'text' ? [[message.toolName, JSON.parse(block.text) as unknown] as const] : []
    }),
  )
}

function askedOf({ messages }: TranscriptContext): string {
  const content = messages.filter(({ role }) => role === 'user').at(-1)?.content
  const last = Array.isArray(content) ? content.at(-1) : content
  return typeof last === 'string' ? last : last?.type === 'text' ? last.text : ''
}

type Member = { id: string; name: string }

function renameMember(results: Map<string, unknown>): AssistantMessage {
  const members = results.get('read_records') as { records: Member[] } | undefined
  if (!members) return use('read_records', { action: 'listStaffMembers' })
  const [member] = members.records
  if (!member) return fauxAssistantMessage(`${NOTE} The business has no members.`)
  if (results.has('propose_change')) return fauxAssistantMessage(`${NOTE} Here is the new name.`)
  const name = member.name.endsWith(' Tan') ? member.name.slice(0, -4) : `${member.name} Tan`
  return use('propose_change', { action: 'updateStaffMember', params: { id: member.id }, body: { name } })
}

function countSales(results: Map<string, unknown>): AssistantMessage {
  const total = results.get('total_records') as { count: number; total_minor: string } | undefined
  if (!total) return use('total_records', { action: 'listStaffSales', sum: ['total_minor'] })
  return fauxAssistantMessage(`${NOTE} ${total.count} sales, ${total.total_minor}.`)
}

const SHAPES: readonly (readonly [asked: RegExp, changes: Schemas['ShapeChanges']])[] = [
  [/buggy|buggies|locker/i, {
    objects: [{
      type: 'practice_buggy',
      name: 'Buggy',
      fields: [
        { id: 'number', label: 'Number', kind: 'text', required: true, options: [] },
        { id: 'status', label: 'Status', kind: 'choice', required: true, options: ['In', 'Out'] },
      ],
    }],
    pages: [{ slug: 'practice_buggies', title: 'Buggies', blocks: [{ kind: 'table', title: 'Buggies', object_type: 'practice_buggy', columns: ['number', 'status'] }] }],
    entries: Array.from({ length: 8 }, (_, index) => ({ object_type: 'practice_buggy', values: { number: String(index + 1), status: 'In' } })),
  }],
  [/weekend|weekday/i, {
    record_fields: { member: [{ id: 'days', label: 'Days', kind: 'choice', required: false, options: ['Every day', 'Weekdays'] }] },
    decisions: [{ id: 'practice_days', label: 'Weekday members', asked: 'booking', reads: [] }],
    code: "export default { practice_days({ member, session }) { return member.values.days === 'Weekdays' && (session.weekday === 0 || session.weekday === 6) ? { refuse: 'A weekday membership does not include weekends.' } : { allow: true } } }",
  }],
  [/green/i, { look: { accent: 'green' } }],
  [/tabs/i, { look: { navigation: 'top' } }],
]

const practiceDesk = (size: number) => `import { Button, Card, Row, Stack, Text, useState } from "flowfokus"
export default function PracticeDesk({ entries, app }) {
  const [day, setDay] = useState("")
  const shown = entries.filter((entry) => !day || entry.values.date === day).slice(0, 12)
  return <Stack>
    <Row><Button onClick={() => setDay(day ? "" : entries[0]?.values.date ?? "")}>{day ? "All days" : "First day"}</Button></Row>
    {shown.map((entry) => <Card key={entry.id}><Row justify="between"><div style={{ fontSize: ${size} }}>{entry.name}</div><Button onClick={() => app.open(entry)}>Open</Button></Row></Card>)}
    {shown.length === 0 ? <Text muted>Nothing is planned</Text> : null}
  </Stack>
}`

const PRACTICE_SECTION = `import { Row, Stat } from "flowfokus"
export default function Owed({ entries, record }) {
  return <Row><Stat label={"Sales to " + record.name} value={entries.length} /><Stat label="Owes" value={record.values.owes ?? 0} /></Row>
}`

const PRACTICE_PUBLIC = `import { Badge, Button, Card, Dialog, Row, Stack, Stat, Style, Tabs, Text, useState } from "flowfokus"
const css = ".wall { display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); gap: 8px; } .door { display: grid; gap: 4px; place-content: center; aspect-ratio: 3 / 4; border: 1px solid var(--color-line); border-radius: 8px; background: var(--color-well); color: var(--color-ink-3); font: inherit; } .free { border-color: var(--color-good-line); background: var(--color-good-wash); color: var(--color-ink); cursor: pointer; }"
export default function LockerWall({ entries, own, signedIn, canRequest, app }) {
  const [show, setShow] = useState("all")
  const [picked, setPicked] = useState(null)
  const doors = entries.filter(({ values }) => values.status !== "Asked")
  const free = doors.filter(({ values }) => values.status === "Free")
  return <Stack gap={5}>
    <Style css={css} />
    {own.map((entry) => <Card key={entry.id} title={entry.values.status === "Asked" ? "You asked for a locker" : "Your locker " + entry.name}>
      <Row justify="between"><Text>{"Until " + entry.values.until}</Text>{entry.actions.includes("practice_extend") ? <Button onClick={() => app.run(entry, "practice_extend")}>Extend</Button> : null}</Row>
    </Card>)}
    <Row justify="between"><Stat label="Free" value={free.length} tone="good" /><Tabs label="Show" value={show} onChange={setShow} items={[{ value: "all", label: "All" }, { value: "free", label: "Free" }]} /></Row>
    <div className="wall">{(show === "free" ? free : doors).map((door) => <button key={door.id} className={door.values.status === "Free" ? "door free" : "door"} disabled={door.values.status !== "Free"} onClick={() => setPicked(door.name)}><strong>{door.name}</strong><span>{door.values.status}</span></button>)}</div>
    <Dialog open={picked !== null} title={"Locker " + picked} onClose={() => setPicked(null)} footer={signedIn
      ? <Button variant="primary" disabled={!canRequest} onClick={async () => { if (await app.request()) setPicked(null) }}>Ask for a locker</Button>
      : <Button variant="primary" onClick={() => app.goTo("sign_in")}>Sign in</Button>}><Badge tone="good">Free</Badge></Dialog>
  </Stack>
}`

const PRACTICE_SCREENS: readonly (readonly [asked: RegExp, changes: Schemas['ShapeChanges']])[] = [
  [/public/i, {
    objects: [{
      type: 'practice_locker',
      name: 'Locker',
      fields: [
        { id: 'number', label: 'Number', kind: 'text', required: true, options: [] },
        { id: 'status', label: 'Status', kind: 'choice', required: true, options: ['Free', 'Taken', 'Asked'] },
        { id: 'member', label: 'Member', kind: 'reference', required: false, options: [], reference_target: 'member' },
        { id: 'until', label: 'Until', kind: 'date', required: false, options: [] },
      ],
      actions: [{ id: 'practice_extend', label: 'Extend', when: { field: 'status', value: 'Taken' }, asks: ['until'], sets: [] }],
    }],
    views: [{ id: 'practice_lockers', source: PRACTICE_PUBLIC }],
    site_pages: [{
      slug: 'practice_lockers', title: 'Lockers', object_type: 'practice_locker', columns: ['number', 'status'], view: 'practice_lockers',
      own_entries: {
        member_field: 'member', columns: ['number', 'status', 'until'], actions: ['practice_extend'],
        request: { label: 'Ask for a locker', asks: ['until'], sets: [{ field: 'number', value: 'New' }, { field: 'status', value: 'Asked' }] },
      },
    }],
    entries: Array.from({ length: 12 }, (_, index) => ({ object_type: 'practice_locker', values: { number: `A${index + 1}`, status: index % 3 === 1 ? 'Taken' : 'Free' } })),
  }],
  [/section/i, {
    views: [{ id: 'practice_owed', source: PRACTICE_SECTION }],
    member_panels: [{ title: 'Money', object_type: '$sales', reference_field: 'member', columns: ['number', 'status'], view: 'practice_owed' }],
  }],
  ...[[/bigger/i, 32], [/screen/i, 18]].map(([asked, size]): [RegExp, Schemas['ShapeChanges']] => [
    asked as RegExp,
    {
      views: [{ id: 'practice_desk', source: practiceDesk(size as number) }],
      pages: [{ slug: 'practice_desk', title: 'Practice desk', blocks: [{ kind: 'view', title: 'Practice desk', object_type: '$sessions', view: 'practice_desk' }] }],
    },
  ]),
]

function shape(changes: Schemas['ShapeChanges'], results: Map<string, unknown>): AssistantMessage {
  const made = results.get('change_shape') as { live: boolean } | undefined
  if (!made) return use('change_shape', { changes } as never)
  return fauxAssistantMessage(`${NOTE} ${made.live ? 'It is live.' : 'Here is the change.'}`)
}

const KINDS: readonly (readonly [asked: RegExp, key: string])[] = [
  [/golf/i, 'golf-club'],
  [/fight|boxing|muay thai|martial/i, 'fighting-gym'],
  [/pilates/i, 'pilates-studio'],
  [/spa\b|massage/i, 'spa'],
  [/\bgym/i, 'gym'],
]

function answer(context: TranscriptContext): AssistantMessage {
  const results = resultsOf(context)
  const asked = askedOf(context)
  if (asked === 'Confirmed') return fauxAssistantMessage(`${NOTE} I saw what you confirmed.`)
  if (/rename/i.test(asked)) return renameMember(results)
  if (/how many|how much/i.test(asked)) return countSales(results)
  const wish = [...PRACTICE_SCREENS, ...SHAPES].find(([pattern]) => pattern.test(asked))
  if (wish) return shape(wish[1], results)
  const kind = KINDS.find(([pattern]) => pattern.test(asked))
  if (kind) {
    const started = results.get('start_shape') as { live: boolean } | undefined
    if (!started) return use('start_shape', { blueprint: kind[1] })
    return fauxAssistantMessage(`${NOTE} ${started.live ? 'This is your new software.' : 'Here is the change.'}`)
  }
  const page = PAGES.find(([pattern]) => pattern.test(asked))
  if (page) return results.has(page[1]) ? fauxAssistantMessage(`${NOTE} The page is open. Check it, then save it.`) : use(page[1], page[2])
  const apps = results.get('list_apps') as Summary[] | undefined
  if (!apps || !BLUEPRINT) return use('list_apps')
  if (results.has('create_app_draft') || results.has('save_app_draft')) {
    return fauxAssistantMessage(`${NOTE} The draft of ${BLUEPRINT.manifest.name} is ready. Look at it, then apply it.`)
  }
  const existing = apps.find(({ name, archived }) => name.startsWith(BLUEPRINT.manifest.name) && !archived)
  if (!existing) return use('create_app_draft', { manifest: structuredClone(BLUEPRINT.manifest) as never })
  const design = results.get('get_app') as Design | undefined
  if (!design) return use('get_app', { app_id: existing.app_id })
  const manifest = design.draft ?? design.live ?? BLUEPRINT.manifest
  const name = manifest.name === BLUEPRINT.manifest.name ? `${manifest.name} 2` : BLUEPRINT.manifest.name
  return use('save_app_draft', { app_id: design.app_id, revision: design.revision, manifest: { ...structuredClone(manifest), name } as never })
}

export function practiceProvider(): Provider {
  const model = fauxProvider({
    provider: 'anthropic',
    models: [{ id: 'claude-haiku-5-5', reasoning: true, cost: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 } }],
    tokensPerSecond: 40,
  })
  const next: FauxResponseStep = (context) => {
    model.appendResponses([next])
    return answer(context)
  }
  model.setResponses([next])
  return model.provider
}
