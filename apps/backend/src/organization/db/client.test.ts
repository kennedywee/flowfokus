import { describe, expect, it, spyOn } from 'bun:test'
import { Effect, Exit } from 'effect'
import { createTestStorage } from '../../test/storage.ts'
import { Database, transact } from './client.ts'

function setup() {
  const { sqlite, storage } = createTestStorage()
  sqlite.exec('CREATE TABLE notes (body TEXT NOT NULL)')
  const run = <A, E>(effect: Effect.Effect<A, E, Database>) =>
    Effect.runPromiseExit(effect.pipe(Effect.provide(Database.layer(storage))))
  const write = (body: string) => Effect.sync(() => void sqlite.query('INSERT INTO notes VALUES (?)').run(body))
  const notes = () => sqlite.query('SELECT body FROM notes ORDER BY rowid').values().flat()
  return { run, write, notes }
}

describe('transact', () => {
  it('keeps every write when the effect succeeds', async () => {
    const { run, write, notes } = setup()
    const exit = await run(transact(Effect.andThen(write('a'), write('b'))))
    expect(Exit.isSuccess(exit)).toBe(true)
    expect(notes()).toEqual(['a', 'b'])
  })

  it('drops every write and keeps the failure when the effect fails', async () => {
    const { run, write, notes } = setup()
    const exit = await run(transact(Effect.andThen(write('a'), Effect.fail('refused' as const))))
    expect(exit).toEqual(Exit.fail('refused'))
    expect(notes()).toEqual([])
  })

  it('drops only the inner writes when an inner failure is handled', async () => {
    const { run, write, notes } = setup()
    const inner = transact(Effect.andThen(write('inner'), Effect.fail('refused' as const)))
    await run(transact(write('before').pipe(Effect.andThen(Effect.ignore(inner)), Effect.andThen(write('after')))))
    expect(notes()).toEqual(['before', 'after'])
  })

  it('refuses an effect that waits, and saves nothing', async () => {
    const consoleError = spyOn(console, 'error').mockImplementation(() => undefined)
    const { run, write, notes } = setup()
    const exit = await run(transact(write('a').pipe(Effect.andThen(Effect.sleep(5)), Effect.andThen(write('late')))))
    await Bun.sleep(20)
    consoleError.mockRestore()
    expect(Exit.isFailure(exit)).toBe(true)
    expect(notes()).toEqual([])
  })
})
