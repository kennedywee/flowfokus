import { Effect, Schema } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { type AppTool, defineTool, NoInput, todayOf } from './define-tool.ts'
import { loadShape } from './shape.ts'
import { VIEW_GUIDE } from './view-guide.ts'
import { drawView, isViewAllowed, VIEWS_OFF } from './views.ts'

const Sample = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  values: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  names: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  actions: Schema.optionalKey(Schema.Array(Schema.String)),
})
const Samples = Schema.Array(Sample).check(Schema.isMaxLength(50))

export const VIEW_TOOLS: readonly AppTool[] = [
  defineTool({
    name: 'read_view_guide',
    description: 'How to write a view: an interactive screen in React that you design for the business. Read it once before you write or change a view.',
    input: NoInput,
    run: () => Effect.map(isViewAllowed(''), (allowed) => (allowed ? { guide: VIEW_GUIDE } : { problem: `${VIEWS_OFF} Use a screen block.` })),
  }),
  defineTool({
    name: 'read_view',
    description: 'The source of one view of the shape, by its id. Read it before you change the view.',
    input: Schema.Struct({ id: Schema.String }),
    run: ({ organizationId }, { id }) =>
      Effect.flatMap(loadShape(organizationId), ({ manifest }) => {
        const view = manifest.views?.find((candidate) => candidate.id === id)
        return view ? Effect.succeed(view) : apiError(404, 'not_found', 'The record was not found.')
      }),
  }),
  defineTool({
    name: 'try_view',
    description:
      'Draws the source of a view once with entries that you make up, without saving. Returns what it shows as text, or why it fails. Send records for each name that the view reads, record for a view on the page of a member, a program, or a sale, and own for one on the public site: the entries of the member who is signed in, or an empty list for a visitor. signed_in and can_request say more: a member without entries is own [] with signed_in true, and a page without a request has can_request false. Try it with entries before you save it.',
    input: Schema.Struct({
      source: Schema.String,
      entries: Samples,
      records: Schema.optionalKey(Schema.Record(Schema.String, Samples)),
      record: Schema.optionalKey(Sample),
      own: Schema.optionalKey(Samples),
      signed_in: Schema.optionalKey(Schema.Boolean),
      can_request: Schema.optionalKey(Schema.Boolean),
    }),
    run: (caller, { source, entries, records = {}, record, own, signed_in: signedIn = Boolean(own?.length), can_request: canRequest = signedIn }) =>
      Effect.map(drawView(caller.organizationId, source, { today: todayOf(caller), now: '10:00', entries, records, ...(record ? { record } : {}), ...(own ? { site: { own, signedIn, canRequest } } : {}) }), (drawn) =>
        drawn.ok ? { shows: drawn.outline } : { problem: drawn.reason },
      ),
  }),
]
