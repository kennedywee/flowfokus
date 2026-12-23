import type { Permission, Schemas } from '@flowfokus/api'
import { Effect, Exit, Schema } from 'effect'
import { AppCode } from '../../../sandbox/service.ts'
import { readableTargets } from '../objects/index.ts'
import { shapeProblems } from './manifest.ts'
import { list, text } from './parts.ts'

type Entry = Pick<Schemas['ObjectEntry'], 'id' | 'display_name' | 'values' | 'references' | 'available_actions'>
type Node = Schemas['AppScreenNode']
type Drawn = { ok: true; nodes: Node[] } | { ok: false; reason: string }

const MAX_NODES = 50
const MAX_TILES = 600
const MAX_TITLE = 100

// WHY: A name can be longer than a tile title, and one long name must not break the whole screen.
const shorten = (name: string) => (name.length > MAX_TITLE ? `${name.slice(0, MAX_TITLE - 1).trimEnd()}…` : name)

const tone = Schema.optionalKey(Schema.Literals(['neutral', 'good', 'warning', 'critical']))
const tileFields = {
  title: text(MAX_TITLE),
  text: Schema.optionalKey(text(200)),
  tone,
  entry: Schema.optionalKey(Schema.String),
}
const saysTone = (tile: Pick<Schemas['AppScreenTile'], 'tone' | 'text'>) =>
  tile.tone === undefined || tile.tone === 'neutral' || tile.text !== undefined || 'needs a text that says what the tone means'
const Tile = Schema.Struct(tileFields).check(Schema.makeFilter(saysTone))

const start = Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/))
const end = Schema.String.check(Schema.isPattern(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/))
const inOrder = (from: string, to: string) => from < to || 'must end after it starts'
const TimelineItem = Schema.Struct({ ...tileFields, start, end }).check(
  Schema.makeFilter(saysTone),
  Schema.makeFilter((item) => inOrder(item.start, item.end)),
)

const PARTS = [
  Schema.Struct({ kind: Schema.Literal('text'), text: text(500), tone }),
  Schema.Struct({
    kind: Schema.Literal('stats'),
    items: list(Schema.Struct({ label: text(60), value: Schema.Union([text(60), Schema.Finite]) }), 0, 8),
  }),
  Schema.Struct({
    kind: Schema.Literal('grid'),
    columns: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 })),
    items: list(Schema.NullOr(Tile), 0, MAX_TILES),
  }),
  Schema.Struct({ kind: Schema.Literal('list'), items: list(Tile, 0, MAX_TILES) }),
  Schema.Struct({
    kind: Schema.Literal('bars'),
    items: list(
      Schema.Struct({
        label: text(60),
        value: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
        text: Schema.optionalKey(text(60)),
      }),
      0,
      40,
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal('timeline'),
    from: start,
    to: end,
    columns: list(Schema.Struct({ title: text(MAX_TITLE), items: list(TimelineItem, 0, MAX_TILES) }), 1, 50),
  }).check(Schema.makeFilter(({ from, to }) => inOrder(from, to))),
] as const

const Nodes = list(
  Schema.Union([...PARTS, Schema.Struct({ kind: Schema.Literal('group'), title: text(100), items: list(Schema.Union(PARTS), 0, 20) })]),
  0,
  MAX_NODES,
)

const decode = Schema.decodeUnknownExit(Nodes, { errors: 'first', onExcessProperty: 'error' })

const listParts = (nodes: readonly Node[]) => nodes.flatMap((node) => (node.kind === 'group' ? [node, ...node.items] : [node]))

function listTiles(part: Node): (Schemas['AppScreenTile'] | null)[] {
  if (part.kind === 'grid' || part.kind === 'list') return part.items
  return part.kind === 'timeline' ? part.columns.flatMap(({ items }) => items) : []
}

function readNodes(answer: unknown, entries: readonly Entry[]): Drawn {
  if (!Array.isArray(answer)) return { ok: false, reason: 'It must return a list of what to draw.' }
  const decoded = decode(answer)
  if (Exit.isFailure(decoded)) {
    const [problem] = Object.entries(shapeProblems(decoded.cause, 'screen'))
    return { ok: false, reason: problem ? `${problem[0]}: ${problem[1].join(', ')}` : 'It returned something that cannot be drawn.' }
  }
  const parts = listParts(decoded.value)
  if (parts.length > MAX_NODES) return { ok: false, reason: `It returned more than ${MAX_NODES} nodes.` }
  const cells = parts.flatMap(listTiles)
  if (cells.length > MAX_TILES) return { ok: false, reason: `It returned more than ${MAX_TILES} tiles.` }
  const ids = new Set(entries.map(({ id }) => id))
  const stranger = cells.find((tile) => tile?.entry !== undefined && !ids.has(tile.entry))
  if (stranger) return { ok: false, reason: `The tile ${stranger.title} opens an entry that the screen does not have.` }
  return { ok: true, nodes: decoded.value }
}

const toFacts = ({ id, display_name, values, references, available_actions }: Entry) => ({
  id,
  name: shorten(display_name),
  values,
  names: Object.fromEntries(Object.entries(references).map(([field, { name }]) => [field, shorten(name)])),
  actions: available_actions,
})

export const listEntries = (entries: readonly Entry[]): Node[] => [
  { kind: 'list', items: entries.map(({ id, display_name }) => ({ title: shorten(display_name), entry: id })) },
]

export const drawScreen = Effect.fn('Apps.drawScreen')(function* (
  reader: { scope: string; permissions: readonly Permission[]; today: string },
  { source, draw }: { source: string; draw: string },
  entries: readonly Entry[],
  more: Readonly<Record<string, readonly Entry[]>> = {},
) {
  const records = Object.fromEntries(Object.entries(more).map(([name, list]) => [name, list.map(toFacts)]))
  const input = { today: reader.today, entries: entries.map(toFacts), records }
  const reads = ['screen', ...readableTargets(reader.permissions)]
  const answer = yield* (yield* AppCode).run({ scope: reader.scope, reads, source, action: draw, input })
  return answer.ok ? readNodes(answer.value, entries) : { ok: false as const, reason: answer.reason }
})
