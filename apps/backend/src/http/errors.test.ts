import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test'
import { Effect } from 'effect'
import { createApp } from '../app.ts'
import { ApiError } from './errors.ts'
import { effectHandler } from '../gateway/runtime.ts'

const knownError = new ApiError({
  status: 422,
  code: 'validation_failed',
  message: 'The record is not valid.',
  details: { name: ['is required'] },
})
const knownBody = {
  error: { code: 'validation_failed', message: 'The record is not valid.', details: { name: ['is required'] } },
}
const genericBody = { error: { code: 'internal_error', message: 'Something went wrong.' } }

const consoleError = spyOn(console, 'error').mockImplementation(() => undefined)

afterEach(() => {
  consoleError.mockClear()
})

afterAll(() => {
  consoleError.mockRestore()
})

function appWithFailures() {
  const app = createApp()
  app.get('/effect-known', effectHandler(() => Effect.fail(knownError)))
  app.get('/effect-unexpected', effectHandler(() => Effect.die(new Error('secret detail'))))
  app.get('/thrown-known', () => {
    throw knownError
  })
  app.get('/thrown-unexpected', () => {
    throw new Error('secret detail')
  })
  return app
}

async function call(path: string) {
  const response = await appWithFailures().request(path, {}, { DB: {} as D1Database })
  return { status: response.status, cache: response.headers.get('Cache-Control'), body: await response.json() }
}

describe('error responses', () => {
  test('an Effect failure with an ApiError keeps its status and details', async () => {
    expect(await call('/effect-known')).toEqual({ status: 422, cache: 'private, no-store', body: knownBody })
  })

  test('an unexpected Effect failure answers the generic 500', async () => {
    expect(await call('/effect-unexpected')).toEqual({ status: 500, cache: 'private, no-store', body: genericBody })
    expect(consoleError).toHaveBeenCalled()
  })

  test('a thrown ApiError keeps its status and details', async () => {
    expect(await call('/thrown-known')).toEqual({ status: 422, cache: 'private, no-store', body: knownBody })
  })

  test('an unexpected thrown error answers the generic 500', async () => {
    expect(await call('/thrown-unexpected')).toEqual({ status: 500, cache: 'private, no-store', body: genericBody })
    expect(consoleError).toHaveBeenCalled()
  })
})
