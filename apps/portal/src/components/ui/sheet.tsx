"use client"

import * as React from "react"
import {
  Dialog as SheetPrimitive,
  DialogBackdrop,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/react/dialog"
import { cn } from "@/lib/utils"

const Sheet = SheetPrimitive

function SheetContent({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof DialogContent>, "className"> & { className?: string }) {
  return (
    <>
      <DialogBackdrop className="sheet-backdrop" />
      <DialogContent className={cn("sheet", className)} {...props}>
        {children}
      </DialogContent>
    </>
  )
}

function SheetTitle({
  className,
  ...props
}: Omit<React.ComponentProps<typeof DialogTitle>, "className"> & { className?: string }) {
  return <DialogTitle className={cn(className)} {...props} />
}

export { Sheet, SheetContent, SheetTitle }
