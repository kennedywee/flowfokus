import { createServerFn } from "@tanstack/react-start";
import type { Schemas } from "@flowfokus/api";
import { callStaff } from "../server/api";
import type { Result } from "./result";
import {
  assistantChangeInput,
  type AssistantChangeInput,
  assistantChatInput,
  type AssistantChatInput,
  assistantDraftInput,
  type AssistantDraftInput,
  assistantPreviewInput,
  type AssistantPreviewInput,
  assistantSendInput,
  type AssistantSendInput,
  assistantStartInput,
  type AssistantStartInput,
  slugInput,
  type SlugInput,
} from "./validate";

type Chat = Result<Schemas["AssistantChat"]>;

export const getAssistant = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(async ({ data }): Promise<Result<Schemas["Assistant"]>> => callStaff(data.slug, (api) => api.GET("/staff/assistant")));

export const startAssistantChat = createServerFn({ method: "POST" })
  .validator((input: AssistantStartInput) => assistantStartInput(input))
  .handler(
    async ({ data: { slug, idempotencyKey, ...body } }): Promise<Chat> =>
      callStaff(slug, (api) =>
        api.POST("/staff/assistant/chats", { params: { header: { "Idempotency-Key": idempotencyKey } }, body }),
      ),
  );

export const getAssistantChat = createServerFn({ method: "GET" })
  .validator((input: AssistantChatInput) => assistantChatInput(input))
  .handler(
    async ({ data: { slug, chatId } }): Promise<Chat> =>
      callStaff(slug, (api) => api.GET("/staff/assistant/chats/{chatId}", { params: { path: { chatId } } })),
  );

export const sendAssistantMessage = createServerFn({ method: "POST" })
  .validator((input: AssistantSendInput) => assistantSendInput(input))
  .handler(
    async ({ data: { slug, chatId, idempotencyKey, ...body } }): Promise<Chat> =>
      callStaff(slug, (api) =>
        api.POST("/staff/assistant/chats/{chatId}/messages", {
          params: { path: { chatId }, header: { "Idempotency-Key": idempotencyKey } },
          body,
        }),
      ),
  );

export const stopAssistantChat = createServerFn({ method: "POST" })
  .validator((input: AssistantChatInput) => assistantChatInput(input))
  .handler(
    async ({ data: { slug, chatId } }): Promise<Chat> =>
      callStaff(slug, (api) => api.POST("/staff/assistant/chats/{chatId}/stop", { params: { path: { chatId } } })),
  );

export const confirmAssistantChange = createServerFn({ method: "POST" })
  .validator((input: AssistantChangeInput) => assistantChangeInput(input))
  .handler(
    async ({ data: { slug, chatId, changeId } }): Promise<Chat> =>
      callStaff(slug, (api) =>
        api.POST("/staff/assistant/chats/{chatId}/changes/{changeId}/confirm", { params: { path: { chatId, changeId } } }),
      ),
  );

export const getAssistantPreview = createServerFn({ method: "GET" })
  .validator((input: AssistantPreviewInput) => assistantPreviewInput(input))
  .handler(
    async ({ data: { slug, ...path } }): Promise<Result<Schemas["ShapePreview"]>> =>
      callStaff(slug, (api) => api.GET("/staff/assistant/chats/{chatId}/changes/{changeId}/preview/{page}", { params: { path } })),
  );

export const dismissAssistantChange = createServerFn({ method: "POST" })
  .validator((input: AssistantChangeInput) => assistantChangeInput(input))
  .handler(
    async ({ data: { slug, chatId, changeId } }): Promise<Chat> =>
      callStaff(slug, (api) =>
        api.POST("/staff/assistant/chats/{chatId}/changes/{changeId}/dismiss", { params: { path: { chatId, changeId } } }),
      ),
  );

export const saveAssistantDraft = createServerFn({ method: "POST" })
  .validator((input: AssistantDraftInput) => assistantDraftInput(input))
  .handler(
    async ({ data: { slug, chatId, draftId } }): Promise<Chat> =>
      callStaff(slug, (api) =>
        api.POST("/staff/assistant/chats/{chatId}/drafts/{draftId}/saved", { params: { path: { chatId, draftId } } }),
      ),
  );
