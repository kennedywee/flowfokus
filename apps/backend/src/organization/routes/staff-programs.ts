import { Hono } from 'hono'
import { staffOccurrenceRoutes } from './staff-programs/occurrences.ts'
import { staffProgramCrudRoutes } from './staff-programs/programs.ts'
import { staffProgramScheduleRoutes } from './staff-programs/schedule.ts'
import { staffProgramTicketRoutes } from './staff-programs/tickets.ts'
import type { AppContext } from '../runtime.ts'

export const staffProgramRoutes = new Hono<AppContext>()

staffProgramRoutes.route('/', staffProgramCrudRoutes)
staffProgramRoutes.route('/', staffProgramTicketRoutes)
staffProgramRoutes.route('/', staffProgramScheduleRoutes)
staffProgramRoutes.route('/', staffOccurrenceRoutes)
