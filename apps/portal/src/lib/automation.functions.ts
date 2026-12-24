import { createServerFn } from "@tanstack/react-start";
import type { Schemas } from "@flowfokus/api";
import { callStaff } from "../server/api";
import type { Result } from "./result";
import {
  appRevisionInput,
  type AppRevisionInput,
  automationDraftInput,
  type AutomationDraftInput,
  automationRunsInput,
  type AutomationRunsInput,
  automationSwitchInput,
  type AutomationSwitchInput,
  idInput,
  type IdInput,
  slugInput,
  type SlugInput,
} from "./validate";

type Detail = Result<Schemas["AutomationDetail"]>;

export const listAutomations = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(
    async ({ data }): Promise<Result<Schemas["AutomationSummary"][]>> => callStaff(data.slug, (api) => api.GET("/staff/automations")),
  );

export const getAutomation = createServerFn({ method: "GET" })
  .validator((input: IdInput) => idInput(input))
  .handler(
    async ({ data: { slug, id } }): Promise<Detail> => callStaff(slug, (api) => api.GET("/staff/automations/{id}", { params: { path: { id } } })),
  );

export const listAutomationRuns = createServerFn({ method: "GET" })
  .validator((input: AutomationRunsInput) => automationRunsInput(input))
  .handler(
    async ({ data: { slug, id } }): Promise<Result<Schemas["AutomationRun"][]>> =>
      callStaff(slug, (api) => api.GET("/staff/automation-runs", { params: { query: id ? { automation_id: id } : {} } })),
  );

export const createAutomation = createServerFn({ method: "POST" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(
    async ({ data }): Promise<Detail> => callStaff(data.slug, (api) => api.POST("/staff/automations", { body: { name: "New automation" } })),
  );

export const saveAutomationDraft = createServerFn({ method: "POST" })
  .validator((input: AutomationDraftInput) => automationDraftInput(input))
  .handler(
    async ({ data: { slug, id, ...body } }): Promise<Detail> =>
      callStaff(slug, (api) => api.PUT("/staff/automations/{id}/draft", { params: { path: { id } }, body })),
  );

export const publishAutomation = createServerFn({ method: "POST" })
  .validator((input: AppRevisionInput) => appRevisionInput(input))
  .handler(
    async ({ data: { slug, id, ...body } }): Promise<Detail> =>
      callStaff(slug, (api) => api.POST("/staff/automations/{id}/publish", { params: { path: { id } }, body })),
  );

export const switchAutomation = createServerFn({ method: "POST" })
  .validator((input: AutomationSwitchInput) => automationSwitchInput(input))
  .handler(
    async ({ data: { slug, id, ...body } }): Promise<Detail> =>
      callStaff(slug, (api) => api.POST("/staff/automations/{id}/switch", { params: { path: { id } }, body })),
  );

export const archiveAutomation = createServerFn({ method: "POST" })
  .validator((input: AppRevisionInput) => appRevisionInput(input))
  .handler(
    async ({ data: { slug, id, ...body } }): Promise<Result<{ id: string }>> =>
      callStaff(slug, (api) => api.POST("/staff/automations/{id}/archive", { params: { path: { id } }, body })),
  );
