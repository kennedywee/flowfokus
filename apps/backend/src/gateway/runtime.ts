import { Layer, ManagedRuntime } from 'effect'
import { Directory, type DirectoryError } from '../directory/client.ts'
import type { UserRow } from '../directory/schema.ts'
import { ApiEnv, type EnvBindings } from '../env.ts'
import { createEffectHttp, type EffectRuntime } from '../http/runtime.ts'
import { clockLayer } from '../http/time.ts'
import { Workos } from '../integrations/workos.ts'
import type { IdentityClaims } from '../integrations/workos/claims.ts'
import type { Caller } from '../organization/caller.ts'

type GatewayServices = ApiEnv | Directory | Workos

export interface GatewayContext {
  Bindings: EnvBindings
  Variables: {
    runtime: EffectRuntime<GatewayServices>
    caller?: Caller
    session?: { claims: IdentityClaims; user: UserRow }
  }
}

export function createGatewayRuntime(env: EnvBindings, now: () => Date): EffectRuntime<GatewayServices> {
  const envLayer = ApiEnv.layer(env)
  return ManagedRuntime.make(
    Layer.mergeAll(
      envLayer,
      Directory.layer(env.DB),
      Workos.layer.pipe(Layer.provide(envLayer)),
      clockLayer(now),
    ),
  )
}

export const { effectHandler, effectMiddleware } = createEffectHttp<GatewayServices, DirectoryError, GatewayContext>()
