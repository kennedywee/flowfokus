import type { ToolRegistration } from '@earendil-works/pi-durable'
import { Predicate } from 'effect'
import { listAppTools } from '../organization/domain/apps/tools.ts'
import { SHAPE_WRITES, type ShapeAnswer } from '../organization/domain/apps/shape-tools.ts'
import { type OpenedPage, PAGE_TOOL_NAMES } from '../organization/domain/apps/page-tools.ts'
import type { EnvBindings } from '../env.ts'
import { withStaff } from '../gateway/as-staff.ts'
import { ChatDoc, offerChange, openPage, recordDone, recordRead } from './chats.ts'
import { RECORD_TOOLS, type RecordTool } from './record-tools.ts'

const CALLER_LASTS_MS = 15 * 60 * 1000
const SAVES = new Set(['create_app_draft', 'save_app_draft'])
const UNSAFE = new Set([...SAVES, ...SHAPE_WRITES])
const MAX_RESULT_BYTES = 200_000

const answer = (value: unknown, isError = false) => ({
  output: [{ type: 'text' as const, text: JSON.stringify(value) }],
  isError,
})

function readSaved(data: unknown) {
  if (!Predicate.isObject(data)) return null
  const { app_id: id, revision } = data as Record<string, unknown>
  return Predicate.isString(id) && Predicate.isNumber(revision) ? { id, revision } : null
}

type Execute = NonNullable<ToolRegistration['execute']>
type Api = Parameters<Execute>[1]
type Context = Parameters<Execute>[2]

const REPLACED = 'These earlier changes can no longer be confirmed. Prepare again the ones that the person still wants, and leave out what they corrected.'
const TOO_LATE = answer({ error: 'This took too long. Ask the person to send another message.' }, true)

async function readCaller(api: Api, context: Context) {
  const chat = await api.snapshot(ChatDoc, api.conversationId, context)
  // WHY: The person may have lost a role since. Their next message brings their permissions of that moment.
  if (!chat?.caller || api.now() - chat.caller.at > CALLER_LASTS_MS) return null
  const { at: _at, ...caller } = chat.caller
  return { caller: { ...caller, permissions: [...caller.permissions] }, reads: [...(chat.reads ?? [])] }
}

const register = (tool: Pick<ToolRegistration, 'name' | 'description' | 'replay' | 'execute'> & { parameters: object }): ToolRegistration => ({
  ...tool,
  parameters: tool.parameters as ToolRegistration['parameters'],
  executionMode: 'sequential',
  outputLimits: { maxBytes: MAX_RESULT_BYTES, maxLines: MAX_RESULT_BYTES },
})

const recordTool = ({ name, description, parameters, run }: RecordTool, env: EnvBindings, now: () => Date): ToolRegistration =>
  register({
    name,
    description,
    parameters,
    replay: 'safe',
    execute: async (input, api, context) => {
      const found = await readCaller(api, context)
      if (!found) return TOO_LATE
      const { caller, reads } = found
      const outcome = await withStaff(env, now, caller, (ask) => run(input, { ask, timezone: caller.timezone, reads }))
      if (!outcome) return TOO_LATE
      if (!outcome.ok) return answer({ error: outcome.message, details: outcome.details }, true)
      const { data, read, page, change } = outcome
      if (read || page || change) {
        const replaced = await api.commit(async (tx) => {
          if (read) await recordRead(tx, api.conversationId, read)
          if (page) await openPage(tx, api.conversationId, page)
          return change ? offerChange(tx, api.conversationId, api.callId, change, api.now()) : []
        }, context)
        if (replaced.length > 0) return answer({ ...(data as object), no_longer_waiting: replaced, note: REPLACED })
      }
      return answer(data)
    },
  })

async function showShape({ title, facts, revision, version, request, pages }: ShapeAnswer, api: Api, context: Context) {
  const { conversationId: chat, callId } = api
  if (!request) {
    await api.commit((tx) => recordDone(tx, chat, callId, { title, facts, shapeRevision: revision ?? 0, ...(version === null ? {} : { shapeVersion: version }) }, api.now()), context)
    return { live: true, facts }
  }
  const { body, ...target } = request
  const prepared = { title, facts, destructive: false, ...(pages ? { pages } : {}), request: { ...target, body: JSON.stringify(body), key: `assistant-${crypto.randomUUID()}` } }
  const replaced = await api.commit((tx) => offerChange(tx, chat, callId, prepared, api.now()), context)
  return { live: false, waits_for_confirmation: true, facts, ...(pages?.length ? { preview: 'The person sees the new page now, with real records.' } : {}), ...(replaced.length > 0 ? { no_longer_waiting: replaced, note: REPLACED } : {}) }
}

export function createAssistantTools(env: EnvBindings, now: () => Date): ToolRegistration[] {
  const appTools = listAppTools(['settings:manage']).map(({ name, description, input_schema }) =>
    register({
      name,
      description,
      parameters: input_schema,
      replay: UNSAFE.has(name) ? 'unsafe' : 'safe',
      execute: async (input, api, context) => {
        const found = await readCaller(api, context)
        if (!found) return TOO_LATE
        const stub = env.ORGANIZATIONS.getByName(found.caller.organizationId)
        const result = await stub.runAgentTool(found.caller, name, input)
        if (!result.ok) return answer({ error: result.message, details: result.details }, true)
        const saved = SAVES.has(name) ? readSaved(result.data) : null
        if (saved) {
          await api.commit(async (tx) => {
            const draft = await tx.doc(ChatDoc, api.conversationId)
            draft.app = saved
            await openPage(tx, api.conversationId, { page: 'app', app_id: saved.id })
          }, context)
        }
        if (PAGE_TOOL_NAMES.has(name)) {
          const page = result.data as OpenedPage
          await api.commit((tx) => openPage(tx, api.conversationId, page), context)
          return answer({ opened: page.page, saved: false })
        }
        if (SHAPE_WRITES.has(name)) return answer(await showShape(result.data as ShapeAnswer, api, context))
        return answer(result.data)
      },
    }),
  )
  return [...appTools, ...RECORD_TOOLS.map((tool) => recordTool(tool, env, now))]
}
