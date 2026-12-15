import { Clock, Effect, Layer } from 'effect'

export function clockLayer(now: () => Date): Layer.Layer<never> {
  return Layer.effect(
    Clock.Clock,
    Effect.gen(function* () {
      const base = yield* Clock.Clock
      const readMs = () => now().getTime()
      const readNanos = () => BigInt(readMs()) * 1_000_000n
      return {
        currentTimeMillisUnsafe: readMs,
        currentTimeMillis: Effect.sync(readMs),
        currentTimeNanosUnsafe: readNanos,
        currentTimeNanos: Effect.sync(readNanos),
        monotonicTimeNanosUnsafe: () => base.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: base.monotonicTimeNanos,
        sleep: (duration) => base.sleep(duration),
      }
    }),
  )
}
