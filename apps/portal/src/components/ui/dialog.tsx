"use client"

import * as React from "react"
import {
  Dialog as DialogPrimitive,
  DialogBackdrop,
  DialogClose,
  DialogContent as DialogContentPrimitive,
  DialogDescription as DialogDescriptionPrimitive,
  DialogTitle as DialogTitlePrimitive,
  DialogTrigger,
  type DialogInitialFocus,
} from "@ui-sdk/react/dialog"
import { cn } from "@/lib/utils"

const Dialog = DialogPrimitive

type InitialFocus = DialogInitialFocus | React.RefObject<HTMLElement | null>

function focusTarget(target: InitialFocus | undefined): DialogInitialFocus | undefined {
  if (target && typeof target === "object" && "current" in target) return () => target.current
  return target
}

function DialogContent({
  className,
  children,
  initialFocus,
  ...props
}: Omit<React.ComponentProps<typeof DialogContentPrimitive>, "className" | "initialFocus"> & {
  className?: string
  initialFocus?: InitialFocus
}) {
  return (
    <>
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContentPrimitive className={cn("dialog", className)} initialFocus={focusTarget(initialFocus)} {...props}>
        {children}
      </DialogContentPrimitive>
    </>
  )
}

function DialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-body" className={cn("dialog__body", className)} {...props} />
}

function DialogMedia({ className, ...props }: React.ComponentProps<"span">) {
  return <span data-slot="dialog-media" aria-hidden="true" className={cn("dialog__icon", className)} {...props} />
}

function DialogTitle({
  className,
  ...props
}: Omit<React.ComponentProps<typeof DialogTitlePrimitive>, "className"> & { className?: string }) {
  return <DialogTitlePrimitive className={cn("dialog__title", className)} {...props} />
}

function DialogDescription({
  className,
  ...props
}: Omit<React.ComponentProps<typeof DialogDescriptionPrimitive>, "className"> & { className?: string }) {
  return <DialogDescriptionPrimitive render={<div />} className={cn("dialog__text", className)} {...props} />
}

// WHY: ui-sdk restores focus only when closed while mounted, so capture the opener on first render for unmount-to-close dialogs.
function useRestoreFocus() {
  const [opener] = React.useState(() =>
    typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null),
  )
  return React.useCallback(
    (node: HTMLElement | null) => {
      if (!node) return
      return () => opener?.focus()
    },
    [opener],
  )
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dialog-footer" className={cn("dialog__footer", className)} {...props} />
}

export {
  focusTarget,
  type InitialFocus,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogMedia,
  DialogTitle,
  DialogTrigger,
  useRestoreFocus,
}
