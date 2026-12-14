import { Hono } from 'hono'
import type { AppContext } from '../env.ts'
import { requireStaff } from '../http/auth.ts'
import { staffOccurrenceRoutes } from './staff-programs/occurrences.ts'
import { staffProgramCrudRoutes } from './staff-programs/programs.ts'
import { staffProgramScheduleRoutes } from './staff-programs/schedule.ts'
import { staffProgramTicketRoutes } from './staff-programs/tickets.ts'

export const staffProgramRoutes = new Hono<AppContext>()

staffProgramRoutes.use('*', requireStaff)
staffProgramRoutes.route('/', staffProgramCrudRoutes)
staffProgramRoutes.route('/', staffProgramTicketRoutes)
staffProgramRoutes.route('/', staffProgramScheduleRoutes)
staffProgramRoutes.route('/', staffOccurrenceRoutes)
