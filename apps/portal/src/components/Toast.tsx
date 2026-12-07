import { useSyncExternalStore, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/icon";
import {
  Toast as ToastPart,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastRegion,
  ToastTitle,
  toast as uiToast,
} from "@ui-sdk/react/toast";

export type ToastTone = "success" | "error" | "info";

export type ToastInput = {
  tone: ToastTone;
  title: string;
  body?: string;
  action?: { label: string; onClick: () => void };
};

type ToastApi = {
  show: (toast: ToastInput) => string;
  dismiss: (id: string) => void;
};

const ICON: Record<ToastTone, IconName> = { success: "paid", error: "close", info: "notifications" };
const DURATION: Record<ToastTone, number> = { success: 6000, info: 6000, error: 10000 };

const api: ToastApi = {
  show: (input) =>
    uiToast({
      type: input.tone,
      title: input.title,
      description: input.body,
      duration: DURATION[input.tone],
      priority: input.tone === "error" ? "assertive" : "polite",
      action: input.action ? { label: input.action.label, onAction: input.action.onClick, dismiss: true } : undefined,
      data: input,
    }),
  dismiss: (id) => uiToast.dismiss(id),
};

export function useToast(): ToastApi {
  return api;
}

const WIDE = "(min-width: 1181px)";

function subscribe(onChange: () => void) {
  const query = window.matchMedia(WIDE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const wide = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
  return (
    <>
      {children}
      <ToastRegion
        className="toaster"
        side={wide ? "bottom" : "top"}
        align={wide ? "end" : "center"}
        maxVisible={3}
        expanded
      >
        {(item) => <ToastCard toast={item.data as ToastInput} />}
      </ToastRegion>
    </>
  );
}

function ToastCard({ toast }: { toast: ToastInput }) {
  const iconName = ICON[toast.tone];
  return (
    <ToastPart className="toast" data-tone={toast.tone} data-compact={toast.body ? undefined : true}>
      <Icon name={iconName} className="toast__icon" aria-hidden="true" focusable="false" />
      <div className="toast__text">
        <ToastTitle className="toast__title" />
        {toast.body ? <ToastDescription className="toast__body" /> : null}
      </div>
      {toast.action ? (
        <ToastAction className="toast__action" />
      ) : (
        <ToastClose className="toast__dismiss">
          <Icon name="close" aria-hidden="true" focusable="false" />
          <span className="visually-hidden">Dismiss: {toast.title}</span>
        </ToastClose>
      )}
    </ToastPart>
  );
}
