import { Hono } from 'hono'
import type { AppContext } from '../env.ts'
import { requireStaff } from '../http/auth.ts'
import { staffPriceRoutes } from './staff-catalog/prices.ts'
import { staffProductRoutes } from './staff-catalog/products.ts'

export const staffCatalogRoutes = new Hono<AppContext>()

staffCatalogRoutes.use('*', requireStaff)
staffCatalogRoutes.route('/', staffProductRoutes)
staffCatalogRoutes.route('/', staffPriceRoutes)
