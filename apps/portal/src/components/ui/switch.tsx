"use client"

import * as React from "react"
import { Switch as SwitchPrimitive, SwitchThumb } from "@ui-sdk/react/switch"
import { cn } from "@/lib/utils"

function Switch({
  className,
  ...props
}: Omit<React.ComponentProps<typeof SwitchPrimitive>, "className"> & { className?: string }) {
  return (
    <SwitchPrimitive className={cn("switch", className)} {...props}>
      <SwitchThumb className="switch__thumb" />
    </SwitchPrimitive>
  )
}

export { Switch }
