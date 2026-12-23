import { createApp } from './app.ts'
import type { EnvBindings } from './env.ts'
import { createGatewayRuntime } from './gateway/runtime.ts'
import { runWorkosSync } from './gateway/workos-sync/run.ts'

export { AssistantObject } from './assistant/object.ts'
export { OrganizationObject } from './organization/object.ts'

const app = createApp()

export default {
  fetch: app.fetch,
  async scheduled(_controller, env) {
    const runtime = createGatewayRuntime(env, () => new Date())
    try {
      await runtime.runPromise(runWorkosSync())
    } finally {
      await runtime.dispose()
    }
  },
} satisfies ExportedHandler<EnvBindings>
