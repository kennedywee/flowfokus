import { createFileRoute } from "@tanstack/react-router";
import { AssistantStart } from "../../../features/assistant/AssistantPage";

export const Route = createFileRoute("/$org/assistant/")({ component: AssistantStart });
