import { afterEach, describe, expect, test } from 'bun:test'
import { createApp } from '../app.ts'
import { createTestD1, type TestD1 } from '../test/d1.ts'

const unavailableD1 = {
  prepare: () => ({
    first: () => Promise.reject(new Error('D1_ERROR: unavailable')),
  }),
} as unknown as D1Database

let testD1: TestD1 | undefined

afterEach(() => {
  testD1?.close()
  testD1 = undefined
})

async function call(path: string, DB: D1Database) {
  const response = await createApp().request(path, {}, { DB })
  return { status: response.status, cache: response.headers.get('Cache-Control'), body: await response.json() }
}

describe('health routes', () => {
  test('GET /up answers without the database', async () => {
    expect(await call('/up', unavailableD1)).toEqual({ status: 200, cache: 'private, no-store', body: { data: { status: 'ok' } } })
  })

  test('GET /ready answers when the database answers', async () => {
    testD1 = createTestD1()
    expect(await call('/ready', testD1.d1)).toEqual({ status: 200, cache: 'private, no-store', body: { data: { status: 'ok' } } })
  })

  test('GET /ready answers 503 when the database fails', async () => {
    expect(await call('/ready', unavailableD1)).toEqual({
      status: 503,
      cache: 'private, no-store',
      body: { error: { code: 'database_unavailable', message: 'The database is not available.' } },
    })
  })

  test('an unknown path answers 404 in the error format', async () => {
    expect(await call('/nowhere', unavailableD1)).toEqual({
      status: 404,
      cache: 'private, no-store',
      body: { error: { code: 'not_found', message: 'The record was not found.' } },
    })
  })
})
