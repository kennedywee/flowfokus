import { Hono } from 'hono'
import { publicCatalogRoutes } from './public/catalog.ts'
import { publicPageRoutes } from './public/pages.ts'
import { publicScheduleRoutes } from './public/schedule.ts'
import type { AppContext } from '../runtime.ts'

export const publicRoutes = new Hono<AppContext>()

publicRoutes.route('/', publicCatalogRoutes)
publicRoutes.route('/', publicScheduleRoutes)
publicRoutes.route('/', publicPageRoutes)
