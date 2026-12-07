import * as React from "react"
import { cn } from "@/lib/utils"

function Card({ className, ...props }: React.ComponentProps<"section">) {
  return <section data-slot="card" className={cn("plate", className)} {...props} />
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-header" className={cn("plate__head", className)} {...props} />
}

function CardIcon({ className, ...props }: React.ComponentProps<"span">) {
  return <span data-slot="card-icon" aria-hidden="true" className={cn("plate__icon", className)} {...props} />
}

function CardHeading({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-heading" className={cn("plate__text", className)} {...props} />
}

function CardTitle({ className, ...props }: React.ComponentProps<"h2">) {
  return <h2 data-slot="card-title" className={cn(className)} {...props} />
}

function CardDescription({ className, ...props }: React.ComponentProps<"p">) {
  return <p data-slot="card-description" className={cn(className)} {...props} />
}

function CardAction({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-action" className={cn("plate__action", className)} {...props} />
}

function CardContent({ className, flush = false, ...props }: React.ComponentProps<"div"> & { flush?: boolean }) {
  return (
    <div
      data-slot="card-content"
      className={cn("plate__body", flush && "plate__body--flush", className)}
      {...props}
    />
  )
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-footer" className={cn("plate__footer", className)} {...props} />
}

export { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardHeading, CardIcon, CardTitle }
