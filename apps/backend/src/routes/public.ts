import { Hono } from 'hono'
import type { AppContext } from '../env.ts'
import { requirePublicOrganization } from '../http/organization.ts'
import { clientIp, rateLimit } from '../http/rate-limit.ts'
import { publicCatalogRoutes } from './public/catalog.ts'
import { publicScheduleRoutes } from './public/schedule.ts'

export const publicRoutes = new Hono<AppContext>()

publicRoutes.use('*', rateLimit('PUBLIC_RATE_LIMIT', (c) => clientIp(c, c.env)))
publicRoutes.use('*', requirePublicOrganization)
publicRoutes.route('/', publicCatalogRoutes)
publicRoutes.route('/', publicScheduleRoutes)
