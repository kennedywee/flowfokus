import type { Schemas } from '@flowfokus/api'
import { Exit, Schema } from 'effect'
import type { MetaobjectDefinitionRow } from '../../db/schema.ts'
import { AppFill, checkAdds } from '../apps/logic.ts'
import { list, type Problems } from '../apps/parts.ts'
import { knownFills, knownTexts, placeholdersOf } from './facts.ts'

export type Graph = Schemas['AutomationGraph']
export type Node = Schemas['AutomationNode']
export type StepNode = Exclude<Node, { kind: 'trigger' }>
type Trigger = Schemas['AutomationTrigger']
type Branch = NonNullable<Schemas['AutomationEdge']['branch']>

const nodeId = Schema.String.check(Schema.isPattern(/^[a-z0-9_-]{1,40}$/))
const time = Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/))
const uuid = Schema.String.check(Schema.isUUID())
const daysBefore = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 60 }))
const upTo = (max: number) => Schema.String.check(Schema.isMaxLength(max))

const TriggerSettings = Schema.Union([
  Schema.Struct({ type: Schema.Literal('member.created') }),
  Schema.Struct({ type: Schema.Literal('member.birthday'), time }),
  Schema.Struct({ type: Schema.Literal('membership.ending'), days: daysBefore, time, product_ids: Schema.optionalKey(list(uuid, 1, 20)) }),
  Schema.Struct({ type: Schema.Literal('session.upcoming'), days: daysBefore, time, program_ids: Schema.optionalKey(list(uuid, 1, 20)) }),
])

const GraphShape = Schema.Struct({
  nodes: list(
    Schema.Union([
      Schema.Struct({ id: nodeId, kind: Schema.Literal('trigger'), settings: TriggerSettings }),
      Schema.Struct({
        id: nodeId,
        kind: Schema.Literal('condition'),
        settings: Schema.Struct({ check: Schema.Literals(['membership_renewed', 'has_booking']) }),
      }),
      Schema.Struct({
        id: nodeId,
        kind: Schema.Literal('send_email'),
        settings: Schema.Struct({ category: Schema.Literals(['marketing', 'service']), subject: upTo(500), body: upTo(5000) }),
      }),
      Schema.Struct({
        id: nodeId,
        kind: Schema.Literal('wait'),
        settings: Schema.Struct({ days: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 365 })) }),
      }),
      Schema.Struct({
        id: nodeId,
        kind: Schema.Literal('add_entry'),
        settings: Schema.Struct({ object_id: Schema.NullOr(uuid), adds: list(AppFill, 0, 20) }),
      }),
    ]),
    1,
    30,
  ),
  edges: list(Schema.Struct({ from: nodeId, to: nodeId, branch: Schema.optionalKey(Schema.Literals(['yes', 'no'])) }), 0, 29),
})

const decode = Schema.decodeUnknownExit(GraphShape, { onExcessProperty: 'error' })

export const triggerNode = ({ nodes }: Graph) => nodes.find((node) => node.kind === 'trigger')

export function nextNode({ nodes, edges }: Graph, from: string, branch?: Branch): StepNode | undefined {
  const edge = edges.find((candidate) => candidate.from === from && candidate.branch === branch)
  return edge && nodes.find((node): node is StepNode => node.id === edge.to && node.kind !== 'trigger')
}

function reachedFrom(graph: Graph, id: string): string[] {
  const reached = [id]
  for (const current of reached) {
    for (const { from, to } of graph.edges) if (from === current && !reached.includes(to)) reached.push(to)
  }
  return reached
}

function shapeProblem(graph: Graph): string | null {
  const { nodes, edges } = graph
  const kinds = new Map(nodes.map(({ id, kind }) => [id, kind]))
  if (kinds.size !== nodes.length) return 'has two steps with the same id'
  const triggers = nodes.filter(({ kind }) => kind === 'trigger')
  const [trigger] = triggers
  if (!trigger || triggers.length > 1) return 'needs exactly one trigger'
  const starts = new Set<string>()
  for (const { from, to, branch } of edges) {
    if (!kinds.has(from) || !kinds.has(to)) return 'has a line to a step that is not there'
    if ((kinds.get(from) === 'condition') !== (branch !== undefined)) return 'needs yes or no on each line from a condition, and only there'
    const start = `${from}/${branch ?? ''}`
    if (starts.has(start)) return 'has two lines from the same place'
    starts.add(start)
  }
  // WHY: One line fewer than the steps, with every step reached, leaves room for no loop and no second way to a step.
  if (edges.length !== nodes.length - 1 || reachedFrom(graph, trigger.id).length !== nodes.length) return 'needs one line to every step'
  return null
}

export function readGraph(raw: unknown): { ok: true; graph: Graph } | { ok: false; problem: string } {
  const decoded = decode(raw)
  if (Exit.isFailure(decoded)) return { ok: false, problem: 'is not valid' }
  const graph = decoded.value
  const problem = shapeProblem(graph)
  return problem === null ? { ok: true, graph } : { ok: false, problem }
}

export interface Surroundings {
  objects: readonly Pick<MetaobjectDefinitionRow, 'id' | 'fields' | 'rules'>[]
  productIds: ReadonlySet<string>
  programIds: ReadonlySet<string>
}

function triggerProblems(trigger: Trigger, { productIds, programIds }: Surroundings): string[] {
  if (trigger.type === 'membership.ending' && trigger.product_ids?.some((id) => !productIds.has(id))) return ['Choose memberships that exist.']
  if (trigger.type === 'session.upcoming' && trigger.program_ids?.some((id) => !programIds.has(id))) return ['Choose programs that exist.']
  return []
}

function emailProblems(trigger: Trigger, { category, subject, body }: Schemas['AutomationEmailNode']['settings']): string[] {
  const known = knownTexts(trigger)
  const unknown = [...new Set(placeholdersOf(`${subject} ${body}`))].filter((name) => !known.includes(name))
  return [
    ...(subject.trim() ? [] : ['Write a subject.']),
    ...(body.trim() ? [] : ['Write a message.']),
    ...unknown.map((name) => `{${name}} is not known here.`),
    ...(trigger.type === 'member.birthday' && category !== 'marketing' ? ['A birthday email is marketing.'] : []),
  ]
}

function entryProblems(trigger: Trigger, { object_id: id, adds }: Schemas['AutomationEntryNode']['settings'], { objects }: Surroundings): string[] {
  const object = objects.find((candidate) => candidate.id === id)
  if (!object) return ['Choose a metaobject.']
  const problems: Problems = {}
  checkAdds(object, adds, knownFills(trigger), 'adds', problems)
  return Object.entries(problems).flatMap(([path, messages]) => {
    const fieldId = adds[Number(path.split('.')[1])]?.field
    const label = object.fields.find((field) => field.id === fieldId)?.label
    return messages.map((message) => (label ? `${label} ${message}.` : `The entry ${message}.`))
  })
}

function problemsOf(node: Node, trigger: Trigger, around: Surroundings): string[] {
  switch (node.kind) {
    case 'trigger':
      return triggerProblems(node.settings, around)
    case 'condition':
      return node.settings.check === 'membership_renewed' && trigger.type !== 'membership.ending'
        ? ['Renewal can only be checked when a membership is ending.']
        : []
    case 'send_email':
      return emailProblems(trigger, node.settings)
    case 'add_entry':
      return entryProblems(trigger, node.settings, around)
    case 'wait':
      return []
  }
}

export function findProblems(graph: Graph, around: Surroundings): Schemas['AutomationProblem'][] {
  const trigger = triggerNode(graph)
  if (!trigger) return []
  const alone = graph.nodes.length === 1 ? [{ node_id: trigger.id, message: 'Add a step.' }] : []
  return [...alone, ...graph.nodes.flatMap((node) => problemsOf(node, trigger.settings, around).map((message) => ({ node_id: node.id, message })))]
}
