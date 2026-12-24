import type { Schemas } from '@flowfokus/api'
import { Effect, Exit, Schema } from 'effect'
import { type Context, Hono } from 'hono'
import type { AssistantRefusal, AssistantStub, ChatAnswer } from '../../assistant/stub.ts'
import { isAssistantConnected } from '../../env.ts'
import { type ApiError, apiError } from '../../http/errors.ts'
import { readJsonObject, requireIdempotencyKey } from '../../http/idempotency.ts'
import type { AgentCaller, StaffCaller } from '../../organization/caller.ts'
import { askAsStaff } from '../as-staff.ts'
import { getStaff, requirePermission } from '../auth.ts'
import { effectHandler, type GatewayContext } from '../runtime.ts'

const MAX_TEXT = 4000
const CHAT_ID = /^[1-9][0-9]{0,14}$/

const REFUSALS: Record<AssistantRefusal, () => ApiError> = {
  busy: () => apiError(409, 'assistant_busy', 'The assistant is still answering. Wait for it, or stop it.'),
  budget_spent: () => apiError(422, 'assistant_budget_spent', 'The assistant budget of this month is used up.'),
  change_closed: () => apiError(409, 'assistant_change_closed', 'This change does not wait for an answer any more.'),
  not_found: () => apiError(404, 'not_found', 'The record was not found.'),
}
const unavailable = () => apiError(503, 'assistant_unavailable', 'The assistant is not connected yet.')

const TextInput = Schema.String.check(Schema.isTrimmed(), Schema.isMinLength(1), Schema.isMaxLength(MAX_TEXT))
const decodeText = Schema.decodeUnknownExit(TextInput)
const decodeAppId = Schema.decodeUnknownExit(Schema.optional(Schema.String.check(Schema.isUUID())))

const decodeScreen = Schema.decodeUnknownExit(
  Schema.optional(
    Schema.Struct({
      path: Schema.String.check(Schema.isPattern(/^\/[\w./-]{0,300}$/)),
      part: Schema.optionalKey(Schema.String.check(Schema.isTrimmed(), Schema.isMinLength(1), Schema.isMaxLength(500))),
    }),
  ),
)

const agentCaller = ({ organization, user, permissions }: StaffCaller): AgentCaller => ({
  organizationId: organization.id,
  userId: user.id,
  permissions,
  timezone: organization.timezone,
})

const readInput = Effect.fnUntraced(function* (c: Context<GatewayContext>) {
  const requestId = yield* requireIdempotencyKey(c)
  const body = yield* readJsonObject(c)
  const text = decodeText(typeof body.text === 'string' ? body.text.trim() : body.text)
  const appId = decodeAppId(body.app_id)
  const screen = decodeScreen(body.screen)
  if (Exit.isFailure(text) || Exit.isFailure(appId) || Exit.isFailure(screen)) {
    return yield* apiError(422, 'validation_failed', 'The message is invalid.', {
      ...(Exit.isFailure(text) && { text: [`must have 1 to ${MAX_TEXT} characters`] }),
      ...(Exit.isFailure(appId) && { app_id: ['is not an app'] }),
      ...(Exit.isFailure(screen) && { screen: ['is not a page of the portal'] }),
    })
  }
  return { text: text.value, appId: appId.value ?? null, screen: screen.value ?? null, requestId }
})

const chatHandler = <P extends string>(
  status: 200 | 201,
  ask: (
    assistant: AssistantStub,
    c: Context<GatewayContext, P>,
    staff: StaffCaller,
  ) => Effect.Effect<Promise<ChatAnswer>, ApiError>,
) =>
  effectHandler<P>((c) =>
    Effect.gen(function* () {
      if (!isAssistantConnected(c.env)) return yield* unavailable()
      const staff = yield* getStaff(c)
      const pending = yield* ask(c.env.ASSISTANTS.getByName(staff.organization.id), c, staff)
      const answer = yield* Effect.promise(() => pending)
      if (!answer.ok) return yield* REFUSALS[answer.reason]()
      const response: Schemas['AssistantChatResponse'] = { data: answer.data }
      return c.json(response, status)
    }),
  )

const requireChatId = (id: string) => (CHAT_ID.test(id) ? Effect.succeed(id) : Effect.fail(REFUSALS.not_found()))

export const assistantRoutes = new Hono<GatewayContext>()

assistantRoutes.use('/assistant', requirePermission('settings:manage'))
assistantRoutes.use('/assistant/*', requirePermission('settings:manage'))

assistantRoutes.get(
  '/assistant',
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization, user } = yield* getStaff(c)
      const overview = yield* Effect.promise(() => c.env.ASSISTANTS.getByName(organization.id).overview(user.id))
      const response: Schemas['AssistantResponse'] = { data: { available: isAssistantConnected(c.env), ...overview } }
      return c.json(response)
    }),
  ),
)

assistantRoutes.post(
  '/assistant/chats',
  chatHandler(201, (assistant, c, staff) => Effect.map(readInput(c), (input) => assistant.start(agentCaller(staff), input))),
)

assistantRoutes.get(
  '/assistant/chats/:chatId',
  chatHandler<'/assistant/chats/:chatId'>(200, (assistant, c, { user }) =>
    Effect.map(requireChatId(c.req.param('chatId')), (id) => assistant.read(user.id, id)),
  ),
)

assistantRoutes.post(
  '/assistant/chats/:chatId/messages',
  chatHandler<'/assistant/chats/:chatId/messages'>(201, (assistant, c, staff) =>
    Effect.gen(function* () {
      const id = yield* requireChatId(c.req.param('chatId'))
      const input = yield* readInput(c)
      return assistant.send(agentCaller(staff), id, input)
    }),
  ),
)

assistantRoutes.post(
  '/assistant/chats/:chatId/stop',
  chatHandler<'/assistant/chats/:chatId/stop'>(200, (assistant, c, { user }) =>
    Effect.map(requireChatId(c.req.param('chatId')), (id) => assistant.stop(user.id, id)),
  ),
)

const CHANGE_PATH = '/assistant/chats/:chatId/changes/:changeId'

assistantRoutes.post(
  `${CHANGE_PATH}/confirm`,
  chatHandler<`${typeof CHANGE_PATH}/confirm`>(200, (assistant, c, staff) =>
    Effect.gen(function* () {
      const id = yield* requireChatId(c.req.param('chatId'))
      const changeId = c.req.param('changeId')
      const claim = yield* Effect.promise(() => assistant.claimChange(staff.user.id, id, changeId))
      if (!claim.ok) return yield* REFUSALS[claim.reason]()
      const answer = yield* Effect.promise(() => askAsStaff({ env: c.env, runtime: c.get('runtime') }, staff, claim.request))
      return assistant.settleChange(agentCaller(staff), id, changeId, answer)
    }),
  ),
)

assistantRoutes.get(
  `${CHANGE_PATH}/preview/:page`,
  effectHandler<`${typeof CHANGE_PATH}/preview/:page`>((c) =>
    Effect.gen(function* () {
      if (!isAssistantConnected(c.env)) return yield* unavailable()
      const staff = yield* getStaff(c)
      const id = yield* requireChatId(c.req.param('chatId'))
      const assistant = c.env.ASSISTANTS.getByName(staff.organization.id)
      const found = yield* Effect.promise(() => assistant.readChange(staff.user.id, id, c.req.param('changeId')))
      if (!found.ok) return yield* REFUSALS[found.reason]()
      const { method, path, body } = found.request
      if (method !== 'PATCH' || path !== '/staff/shape') return yield* REFUSALS.not_found()
      const request = { method: 'POST', path: '/staff/shape/preview', body: { ...(body as object), page: c.req.param('page') } }
      const answer = yield* Effect.promise(() => askAsStaff({ env: c.env, runtime: c.get('runtime') }, staff, request))
      if (!answer.ok) return yield* apiError(409, 'version_conflict', answer.message, answer.details)
      const response: Schemas['ShapePreviewResponse'] = { data: answer.data as Schemas['ShapePreview'] }
      return c.json(response)
    }),
  ),
)

assistantRoutes.post(
  `${CHANGE_PATH}/dismiss`,
  chatHandler<`${typeof CHANGE_PATH}/dismiss`>(200, (assistant, c, { user }) =>
    Effect.map(requireChatId(c.req.param('chatId')), (id) => assistant.dismissChange(user.id, id, c.req.param('changeId'))),
  ),
)

const DRAFT_PATH = '/assistant/chats/:chatId/drafts/:draftId/saved'

assistantRoutes.post(
  DRAFT_PATH,
  chatHandler<typeof DRAFT_PATH>(200, (assistant, c, { user }) =>
    Effect.map(requireChatId(c.req.param('chatId')), (id) => assistant.saveDraft(user.id, id, c.req.param('draftId'))),
  ),
)
