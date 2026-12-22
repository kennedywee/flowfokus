import chainsaw from '../seeds/organizations/chainsaw.sql'
import irongate from '../seeds/organizations/irongate.sql'
import type { EnvBindings } from './env.ts'
import { OrganizationObject as ProductionObject } from './organization/object.ts'

export { default } from './index.ts'

const SEEDS: Record<string, string> = {
  '00000000-0000-4000-8000-000000000001': chainsaw,
  '00000000-0000-4000-8000-000000000101': irongate,
}

export class OrganizationObject extends ProductionObject {
  constructor(ctx: DurableObjectState, env: EnvBindings) {
    super(ctx, env)
    void ctx.blockConcurrencyWhile(() => {
      const seed = SEEDS[ctx.id.name ?? '']
      const isEmpty = ctx.storage.sql.exec('SELECT id FROM locations LIMIT 1').toArray().length === 0
      if (seed && isEmpty) ctx.storage.sql.exec(seed)
      return Promise.resolve()
    })
  }
}
