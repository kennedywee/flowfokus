import { createServerFn } from "@tanstack/react-start";
import type { Schemas } from "@flowfokus/api";
import { callStaff } from "../server/api";
import type { Result } from "./result";
import {
  type RecordFieldsIdInput,
  recordFieldsIdInput,
  appDraftInput,
  type AppDraftInput,
  appPageInput,
  viewCodeInput,
  type ViewCodeInput,
  type AppPageInput,
  appRestoreInput,
  type AppRestoreInput,
  appRevisionInput,
  type AppRevisionInput,
  appStartInput,
  type AppStartInput,
  entryActionInput,
  entryChangesInput,
  type EntryChangesInput,
  type EntryActionInput,
  idInput,
  type IdInput,
  slugInput,
  type SlugInput,
} from "./validate";

type Detail = Result<Schemas["AppDetail"]>;

export const listApps = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["AppSummary"][]>> => callStaff(data.slug, (api) => api.GET("/staff/apps")));

export const listAppBlueprints = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["AppBlueprint"][]>> => callStaff(data.slug, (api) => api.GET("/staff/app-blueprints")),
  );

export const getApp = createServerFn({ method: "GET" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data }): Promise<Detail> =>
      callStaff(data.slug, (api) => api.GET("/staff/apps/{id}", { params: { path: { id: data.id } } })),
  );

export const listAppRuns = createServerFn({ method: "GET" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["AppRun"][]>> =>
      callStaff(data.slug, (api) => api.GET("/staff/apps/{id}/runs", { params: { path: { id: data.id } } })),
  );

export const startApp = createServerFn({ method: "POST" })
  .validator((input: AppStartInput) => appStartInput(input))
  .handler(async ({ data: { slug, ...body } }): Promise<Detail> => callStaff(slug, (api) => api.POST("/staff/apps", { body })));

export const saveAppDraft = createServerFn({ method: "POST" })
  .validator((input: AppDraftInput) => appDraftInput(input))
  .handler(
    async ({ data: { slug, id, ...body } }): Promise<Detail> =>
      callStaff(slug, (api) => api.PUT("/staff/apps/{id}/draft", { params: { path: { id } }, body })),
  );

export const discardAppDraft = createServerFn({ method: "POST" })
  .validator((input: AppRevisionInput) => appRevisionInput(input))
  .handler(
    async ({ data: { slug, id, ...body } }): Promise<Detail> =>
      callStaff(slug, (api) => api.POST("/staff/apps/{id}/draft/discard", { params: { path: { id } }, body })),
  );

export const applyApp = createServerFn({ method: "POST" })
  .validator((input: AppRevisionInput) => appRevisionInput(input))
  .handler(
    async ({ data: { slug, id, ...body } }): Promise<Detail> =>
      callStaff(slug, (api) => api.POST("/staff/apps/{id}/apply", { params: { path: { id } }, body })),
  );

export const restoreApp = createServerFn({ method: "POST" })
  .validator((input: AppRestoreInput) => appRestoreInput(input))
  .handler(
    async ({ data: { slug, id, ...body } }): Promise<Detail> =>
      callStaff(slug, (api) => api.POST("/staff/apps/{id}/restore", { params: { path: { id } }, body })),
  );

export const archiveApp = createServerFn({ method: "POST" })
  .validator((input: AppRevisionInput) => appRevisionInput(input))
  .handler(
    async ({ data: { slug, id, ...body } }): Promise<Detail> =>
      callStaff(slug, (api) => api.POST("/staff/apps/{id}/archive", { params: { path: { id } }, body })),
  );

export const getAppPage = createServerFn({ method: "GET" })
  .validator((input: AppPageInput) => appPageInput(input))
  .handler(
    async ({ data: { slug, app, page, draft } }): Promise<Result<Schemas["AppPageView"]>> =>
      callStaff(slug, (api) =>
        api.GET("/staff/app-pages/{app}/{page}", { params: { path: { app, page }, query: draft ? { draft } : {} } }),
      ),
  );

export const getViewCode = createServerFn({ method: "GET" })
  .validator((input: ViewCodeInput) => viewCodeInput(input))
  .handler(
    async ({ data: { slug, app, view, draft } }): Promise<Result<Schemas["AppViewCode"]>> =>
      callStaff(slug, (api) => api.GET("/staff/app-views/{app}/{view}", { params: { path: { app, view }, query: draft ? { draft } : {} } })),
  );

const PANELS = {
  member: "/staff/members/{id}/app-panels",
  program: "/staff/programs/{id}/app-panels",
  sale: "/staff/sales/{id}/app-panels",
} as const;

export const listAppPanels = createServerFn({ method: "GET" })
  .validator((input: RecordFieldsIdInput) => recordFieldsIdInput(input))
  .handler(
    async ({ data: { slug, screen, id } }): Promise<Result<Schemas["AppPanel"][]>> =>
      callStaff(slug, (api) => api.GET(PANELS[screen], { params: { path: { id } } })),
  );

export const changeEntries = createServerFn({ method: "POST" })
  .validator((input: EntryChangesInput) => entryChangesInput(input))
  .handler(
    async ({ data: { slug, changes } }): Promise<Result<Schemas["ObjectEntry"][]>> =>
      callStaff(slug, (api) => api.POST("/staff/entry-changes", { body: { changes } })),
  );

export const runEntryAction = createServerFn({ method: "POST" })
  .validator((input: EntryActionInput) => entryActionInput(input))
  .handler(
    async ({ data: { slug, id, entryId, action, values, location_id } }): Promise<Result<Schemas["ObjectEntry"]>> =>
      callStaff(slug, (api) =>
        api.POST("/staff/objects/{id}/entries/{entryId}/actions/{actionId}", {
          params: { path: { id, entryId, actionId: action } },
          body: { values, location_id },
        }),
      ),
  );
