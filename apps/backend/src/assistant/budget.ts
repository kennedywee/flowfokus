import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { defineDocFamily, type Harness } from '@earendil-works/pi-durable'

const MICROS_PER_USD = 1_000_000
const MICROS_PER_CENT = 10_000
const MONTHLY_LIMIT_USD = 10

// WHY: A request holds its highest possible cost before it is sent. A crash leaves the hold, so the business can never pass the limit unseen.
const Ledger = defineDocFamily<{ spent: number; holds: Record<string, number> }, null>({
  family: true,
  kind: 'flowfokus.budget',
  version: 1,
  scope: 'session',
  initial: () => ({ spent: 0, holds: {} }),
  checkpointWhen: () => true,
})

const usedOf = ({ spent, holds }: { spent: number; holds: Readonly<Record<string, number>> }) =>
  Object.values(holds).reduce((sum, hold) => sum + hold, spent)

const toMicros = (usd: number) => Math.ceil(usd * MICROS_PER_USD)

export interface Hold {
  settle(usd: number): Promise<void>
}

export class Budget {
  readonly #harness: () => Harness
  readonly #now: () => Date

  constructor(harness: () => Harness, now: () => Date) {
    this.#harness = harness
    this.#now = now
  }

  async remainingUsd(): Promise<number> {
    return Math.max(0, MONTHLY_LIMIT_USD - (await this.#used()) / MICROS_PER_USD)
  }

  async overview() {
    return {
      limit_usd_minor: MONTHLY_LIMIT_USD * 100,
      spent_usd_minor: Math.ceil((await this.#used()) / MICROS_PER_CENT),
    }
  }

  async hold(price: (remainingUsd: number) => number | null): Promise<Hold | null> {
    const month = this.#month()
    const id = crypto.randomUUID()
    const held = await this.#harness().commit(async (tx) => {
      const ledger = await tx.doc(Ledger, month, null)
      const remaining = MONTHLY_LIMIT_USD * MICROS_PER_USD - usedOf(ledger)
      const usd = price(remaining / MICROS_PER_USD)
      if (usd === null || toMicros(usd) > remaining) return false
      ledger.holds[id] = toMicros(usd)
      return true
    }, BACKGROUND_CONTEXT)
    if (!held) return null
    return {
      settle: (usd) =>
        this.#harness().commit(async (tx) => {
          const ledger = await tx.doc(Ledger, month, null)
          if (ledger.holds[id] === undefined) return
          delete ledger.holds[id]
          ledger.spent += toMicros(usd)
        }, BACKGROUND_CONTEXT),
    }
  }

  async #used(): Promise<number> {
    const ledger = await this.#harness().snapshot(Ledger, this.#month(), BACKGROUND_CONTEXT)
    return ledger ? usedOf(ledger) : 0
  }

  #month = () => this.#now().toISOString().slice(0, 7)
}
