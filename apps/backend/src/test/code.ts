import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CodeLoader } from '../sandbox/run.ts'

const folder = mkdtempSync(join(tmpdir(), 'flowfokus-code-'))

// WHY: Bun refuses to import a long data URL, so each module gets a file, named after what is in it.
function writeModule(source: string): string {
  const path = join(folder, `${Bun.hash(source).toString(16)}.mjs`)
  writeFileSync(path, source)
  return path
}

// WHY: Bun has no Dynamic Workers. This runs the same modules without the sandbox. apps/backend/scripts/sandbox.mjs checks the sandbox itself.
export const openCodeLoader = (onRun: (id: string | null) => void = () => {}): CodeLoader => ({
  get: (id, load) => {
    const { modules } = load()
    return {
      getEntrypoint: () => ({
        async fetch(url, init) {
          onRun(id)
          const main = modules['main.js']!.replace("'./app.js'", JSON.stringify(writeModule(modules['app.js']!)))
          const { default: worker } = (await import(writeModule(main))) as { default: { fetch(request: Request): Promise<Response> } }
          return worker.fetch(new Request(url, init))
        },
      }),
    }
  },
})
