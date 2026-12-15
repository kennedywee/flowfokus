import type { AppRuntime } from './http/runtime.ts'

export interface EnvBindings {
  DB: D1Database
}

export interface AppContext {
  Bindings: EnvBindings
  Variables: { runtime: AppRuntime }
}
