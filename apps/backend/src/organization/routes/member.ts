import { Hono } from 'hono'
import { memberAccountRoutes } from './member/account.ts'
import { memberBookingRoutes } from './member/bookings.ts'
import { memberCheckoutRoutes } from './member/checkouts.ts'
import { memberPageRoutes } from './member/pages.ts'
import type { AppContext } from '../runtime.ts'

export const memberRoutes = new Hono<AppContext>()

memberRoutes.route('/', memberAccountRoutes)
memberRoutes.route('/', memberBookingRoutes)
memberRoutes.route('/', memberCheckoutRoutes)
memberRoutes.route('/', memberPageRoutes)
