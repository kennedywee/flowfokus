import { Hono } from 'hono'
import type { AppContext } from '../env.ts'
import { memberAccountRoutes } from './member/account.ts'
import { memberBookingRoutes } from './member/bookings.ts'
import { memberCheckoutRoutes } from './member/checkouts.ts'

export const memberRoutes = new Hono<AppContext>()

memberRoutes.route('/', memberAccountRoutes)
memberRoutes.route('/', memberBookingRoutes)
memberRoutes.route('/', memberCheckoutRoutes)
