import { describe, expect, it } from 'bun:test'
import { Effect } from 'effect'
import { ApiEnv, type EnvBindings } from '../../../env.ts'
import { digestLinkCode } from './codes.ts'

const digest = (env: Partial<EnvBindings>) =>
  Effect.runPromise(digestLinkCode('abcd-efgh-jkmn').pipe(Effect.provide(ApiEnv.layer(env as EnvBindings))))

const OLD = 'old-worker-secret-0123456789abcdef'
const NEW = 'new-worker-secret-0123456789abcdef'

describe('member link codes', () => {
  it('still knows a code made before the secret changed', async () => {
    const before = await digest({ WORKER_SECRET: OLD })
    const after = await digest({ WORKER_SECRET: NEW, WORKER_SECRET_PREVIOUS: OLD })
    expect(after.current).not.toBe(before.current)
    expect(after.previous).toBe(before.current)
  })

  it.each([undefined, 'short', ' '.repeat(40)])('refuses the secret %p outside local work', async (secret) => {
    expect((await digest({ FLOWFOKUS_ENV: 'development' })).current).toHaveLength(64)
    const refused = await digest({ FLOWFOKUS_ENV: 'production', WORKER_SECRET: secret }).catch((error: unknown) => error)
    expect(refused).toMatchObject({ status: 503, code: 'auth_unavailable' })
  })
})
