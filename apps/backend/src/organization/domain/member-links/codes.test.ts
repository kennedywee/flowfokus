import { describe, expect, it } from 'bun:test'
import { Effect } from 'effect'
import { ApiEnv, type EnvBindings } from '../../../env.ts'
import { digestLinkCode } from './codes.ts'

const digest = (env: Partial<EnvBindings>) =>
  Effect.runPromise(digestLinkCode('abcd-efgh-jkmn').pipe(Effect.provide(ApiEnv.layer(env as EnvBindings))))

describe('member link codes', () => {
  it('still knows a code made before the secret changed', async () => {
    const before = await digest({ WORKER_SECRET: 'old' })
    const after = await digest({ WORKER_SECRET: 'new', WORKER_SECRET_PREVIOUS: 'old' })
    expect(after.current).not.toBe(before.current)
    expect(after.previous).toBe(before.current)
  })

  it('needs a secret outside local work', async () => {
    expect((await digest({ FLOWFOKUS_ENV: 'development' })).current).toHaveLength(64)
    const refused = await digest({ FLOWFOKUS_ENV: 'production' }).catch((error: unknown) => error)
    expect(refused).toMatchObject({ status: 503, code: 'auth_unavailable' })
  })
})
