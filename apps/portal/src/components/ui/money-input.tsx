import * as React from "react"
import { Input as InputPrimitive } from "@ui-sdk/react/input"
import { currencySymbol } from "@/lib/format"
import { cn } from "@/lib/utils"

function MoneyInput({
  currency,
  invalid,
  end,
  className,
  ...props
}: Omit<React.ComponentProps<typeof InputPrimitive>, "className"> & {
  currency: string
  invalid?: boolean
  end?: React.ReactNode
  className?: string
}) {
  return (
    <span data-slot="money-input" className={cn("money-input", className)} data-invalid={invalid || undefined}>
      <span className="money-input__currency">{currencySymbol(currency)}</span>
      <InputPrimitive
        className="money-input__field"
        inputMode="decimal"
        autoComplete="off"
        aria-invalid={invalid || undefined}
        {...props}
      />
      {end}
    </span>
  )
}

function MoneyInputHint({ className, ...props }: React.ComponentProps<"span">) {
  return <span className={cn("money-input__hint", className)} {...props} />
}

function MoneyInputAction({ className, type = "button", ...props }: React.ComponentProps<"button">) {
  return <button type={type} className={cn("money-input__action", className)} {...props} />
}

export { MoneyInput, MoneyInputHint, MoneyInputAction }
