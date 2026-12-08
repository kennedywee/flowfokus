"use client"

import * as React from "react"
import {
  Collapsible as CollapsiblePrimitive,
  CollapsiblePanel as CollapsiblePanelPrimitive,
  CollapsibleTrigger as CollapsibleTriggerPrimitive,
} from "@ui-sdk/react/collapsible"

type WithClass<T extends React.ElementType> = Omit<React.ComponentProps<T>, "className"> & { className?: string }

function Collapsible({ className, ...props }: WithClass<typeof CollapsiblePrimitive>) {
  return <CollapsiblePrimitive className={className} {...props} />
}

function CollapsibleTrigger({ className, ...props }: WithClass<typeof CollapsibleTriggerPrimitive>) {
  return <CollapsibleTriggerPrimitive className={className} {...props} />
}

function CollapsiblePanel({ className, ...props }: WithClass<typeof CollapsiblePanelPrimitive>) {
  return <CollapsiblePanelPrimitive className={className} {...props} />
}

export { Collapsible, CollapsiblePanel, CollapsibleTrigger }
