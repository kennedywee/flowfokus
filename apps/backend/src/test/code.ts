import type { CodeLoader } from '../sandbox/run.ts'

const toUrl = (source: string) => `data:text/javascript;base64,${btoa(source)}`

// WHY: Bun has no Dynamic Workers. This runs the same modules without the sandbox. apps/backend/scripts/sandbox.mjs checks the sandbox itself.
export const openCodeLoader = (onRun: () => void = () => {}): CodeLoader => ({
  get: (_id, load) => {
    const { modules } = load()
    return {
      getEntrypoint: () => ({
        async fetch(url, init) {
          onRun()
          const main = modules['main.js']!.replace("'./app.js'", JSON.stringify(toUrl(modules['app.js']!)))
          const { default: worker } = (await import(toUrl(main))) as { default: { fetch(request: Request): Promise<Response> } }
          return worker.fetch(new Request(url, init))
        },
      }),
    }
  },
})
