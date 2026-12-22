import { Hono } from 'hono'
import { staffPriceRoutes } from './staff-catalog/prices.ts'
import { staffProductRoutes } from './staff-catalog/products.ts'
import type { AppContext } from '../runtime.ts'

export const staffCatalogRoutes = new Hono<AppContext>()

staffCatalogRoutes.route('/', staffProductRoutes)
staffCatalogRoutes.route('/', staffPriceRoutes)
