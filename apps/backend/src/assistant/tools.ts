import type { ToolRegistration } from '@earendil-works/pi-durable'
import { Predicate } from 'effect'
import { listAppTools } from '../organization/domain/apps/tools.ts'
import { type OpenedPage, PAGE_TOOL_NAMES } from '../organization/domain/apps/page-tools.ts'
import type { OrganizationNamespace } from '../organization/caller.ts'
import { ChatDoc, openPage } from './chats.ts'

const CALLER_LASTS_MS = 15 * 60 * 1000
const SAVES = new Set(['create_app_draft', 'save_app_draft'])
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

export function createAssistantTools(organizations: OrganizationNamespace): ToolRegistration[] {
  return listAppTools(['settings:manage']).map(
    ({ name, description, input_schema }): ToolRegistration => ({
      name,
      description,
      parameters: input_schema as ToolRegistration['parameters'],
      replay: SAVES.has(name) ? 'unsafe' : 'safe',
      executionMode: 'sequential',
      outputLimits: { maxBytes: MAX_RESULT_BYTES, maxLines: MAX_RESULT_BYTES },
      execute: async (input, api, context) => {
        const chat = await api.snapshot(ChatDoc, api.conversationId, context)
        // WHY: The person may have lost a role since. Their next message brings their permissions of that moment.
        if (!chat?.caller || api.now() - chat.caller.at > CALLER_LASTS_MS) {
          return answer({ error: 'This took too long. Ask the person to send another message.' }, true)
        }
        const { at: _at, ...caller } = chat.caller
        const stub = organizations.getByName(caller.organizationId)
        const result = await stub.runAgentTool({ ...caller, permissions: [...caller.permissions] }, name, input)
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
        return answer(result.data)
      },
    }),
  )
}
