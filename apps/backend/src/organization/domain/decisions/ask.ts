import { Effect, Predicate } from 'effect'
import type { OrganizationRow } from '../../../directory/schema.ts'
import { type ApiError, apiError } from '../../../http/errors.ts'
import type { CodeAnswer } from '../../../sandbox/run.ts'
import { AppCode } from '../../../sandbox/service.ts'
import { type Database, type DatabaseError, transact } from '../../db/client.ts'
import { type Asked, loadQuestions, type Moment, type Question } from './questions.ts'

const MAX_REFUSAL = 200

type Verdict = { allow: true } | { refuse: string } | { broken: string }

export function readVerdict(answer: CodeAnswer): Verdict {
  if (!answer.ok) return { broken: answer.reason }
  const { value } = answer
  if (!Predicate.isObject(value) || Array.isArray(value)) return { broken: 'It must return { allow: true } or { refuse }.' }
  const { allow, refuse, ...others } = value as Record<string, unknown>
  if (Object.keys(others).length > 0) return { broken: 'It must return { allow: true } or { refuse }.' }
  if (allow === true && refuse === undefined) return { allow }
  const reason = Predicate.isString(refuse) ? refuse.trim().slice(0, MAX_REFUSAL) : ''
  return reason && allow === undefined ? { refuse: reason } : { broken: 'It must return { allow: true } or { refuse }.' }
}

// WHY: Code can keep values between runs. A sandbox for each member keeps what it knows of one member from another.
export const askCode = Effect.fnUntraced(function* (scope: string, { source, decision, input }: Omit<Question, 'organizationId'>) {
  const reads = ['decision', input.member.id]
  return readVerdict(yield* (yield* AppCode).run({ scope, reads, source, action: decision.id, input }))
})

const settle = Effect.fnUntraced(function* (question: Question, { showCause }: { showCause: boolean }) {
  const { label, asked } = question.decision
  const verdict = yield* askCode(question.organizationId, question)
  if ('refuse' in verdict) {
    return yield* apiError(422, asked === 'booking' ? 'booking_not_allowed' : 'sale_not_allowed', verdict.refuse)
  }
  if ('broken' in verdict) {
    const nothing = asked === 'booking' ? 'nothing was booked' : 'nothing was sold'
    return yield* apiError(422, 'code_failed', `The rule ${label} did not work, so ${nothing}.`, showCause ? { code: [verdict.broken] } : undefined)
  }
})

type Request<R> = {
  organization: OrganizationRow
  moment: Moment
  showCause: boolean
  asked: Effect.Effect<readonly Asked[], ApiError | DatabaseError, R>
}

// WHY: Code runs outside the transaction. Its answers only count if the facts are still the same when the write starts.
export const decideThen = <A, E, R, R2>(
  { organization, moment, showCause, asked }: Request<R2>,
  write: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | ApiError | DatabaseError, R | R2 | Database | AppCode> => {
  const load = Effect.flatMap(asked, (all) => loadQuestions(organization, all, moment))
  return Effect.gen(function* () {
    const questions = yield* transact(load)
    if (questions.length === 0) return yield* transact(write)
    for (const question of questions) yield* settle(question, { showCause })
    return yield* transact(
      Effect.gen(function* () {
        if (JSON.stringify(yield* load) !== JSON.stringify(questions)) {
          return yield* apiError(409, 'version_conflict', 'Something changed at the same time. Try again.')
        }
        return yield* write
      }),
    )
  })
}
