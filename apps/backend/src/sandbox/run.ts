const TIMEOUT_MS = 3000
const MAX_ANSWER_BYTES = 256 * 1024
const MAX_REASON = 300
const LIMITS = { cpuMs: 50, subRequests: 0 }

interface WorkerCode {
  compatibilityDate: string
  mainModule: string
  modules: Record<string, string>
  env: Record<string, never>
  globalOutbound: null
  limits: typeof LIMITS
}

export interface CodeLoader {
  get(id: string, load: () => WorkerCode): {
    getEntrypoint(name: null, options: { limits: typeof LIMITS }): { fetch(url: string, init: RequestInit): Promise<Response> }
  }
}

export type CodeAnswer = { ok: true; value: unknown } | { ok: false; reason: string }

// WHY: The answer comes back as a stream of text, so a huge one is cut off before it fills the memory of the business's object.
const HARNESS = `import app from './app.js'
export default {
  async fetch(request) {
    const { action, input } = await request.json()
    try {
      if (action === null) return Response.json({ value: Object.keys(app).filter((name) => typeof app[name] === 'function') })
      return Response.json({ value: (await app[action](input)) ?? null })
    } catch (error) {
      return Response.json({ reason: String(error?.message ?? error) })
    }
  },
}
`

const failed = (reason: string): CodeAnswer => ({ ok: false, reason: reason.slice(0, MAX_REASON) })

// WHY: Code can keep values between runs, so actions that read different facts never share a sandbox.
async function identify(scope: string, reads: readonly string[], source: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(HARNESS + source))
  return `${scope}:${[...reads].sort().join('+')}:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

async function readText(response: Response): Promise<string | null> {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.byteLength
    if (size > MAX_ANSWER_BYTES) {
      await reader.cancel()
      return null
    }
    text += decoder.decode(value, { stream: true })
  }
}

function readAnswer(text: string | null): CodeAnswer {
  if (text === null) return failed('The answer is too large.')
  const answer: unknown = JSON.parse(text)
  if (typeof answer !== 'object' || answer === null) return failed('The answer is not valid.')
  if ('reason' in answer) return failed(String(answer.reason))
  return 'value' in answer ? { ok: true, value: answer.value } : failed('The answer is not valid.')
}

export interface CodeRequest {
  scope: string
  reads: readonly string[]
  source: string
  action: string | null
  input: unknown
}

export async function runCode(
  loader: CodeLoader,
  { scope, reads, source, action, input }: CodeRequest,
): Promise<CodeAnswer> {
  const id = await identify(scope, reads, source)
  const stop = new AbortController()
  const ask = async () => {
    const worker = loader.get(id, () => ({
      compatibilityDate: '2026-10-16',
      mainModule: 'main.js',
      modules: { 'main.js': HARNESS, 'app.js': source },
      env: {},
      globalOutbound: null,
      limits: LIMITS,
    }))
    const init = { method: 'POST', body: JSON.stringify({ action, input }), signal: stop.signal }
    return readAnswer(await readText(await worker.getEntrypoint(null, { limits: LIMITS }).fetch('https://app.invalid/', init)))
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<CodeAnswer>((resolve) => {
    timer = setTimeout(() => resolve(failed('The code took too long.')), TIMEOUT_MS)
  })
  try {
    return await Promise.race([ask(), late])
  } catch (error) {
    return failed(error instanceof Error ? error.message : 'The code did not run.')
  } finally {
    clearTimeout(timer)
    stop.abort()
  }
}
