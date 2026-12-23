import { Hono } from 'hono'
import { staffOrganizationRoutes } from './staff-settings/organization.ts'
import { staffOverviewRoutes } from './staff-settings/overview.ts'
import type { AppContext } from '../runtime.ts'

export const staffSettingsRoutes = new Hono<AppContext>()

staffSettingsRoutes.route('/', staffOrganizationRoutes)
staffSettingsRoutes.route('/', staffOverviewRoutes)
