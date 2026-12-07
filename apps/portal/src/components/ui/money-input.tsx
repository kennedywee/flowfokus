import * as React from "react"
import { Input as InputPrimitive } from "@ui-sdk/react/input"
import { currencySymbol } from "@/lib/format"
import { cn } from "@/lib/utils"

/*
 * An amount of money: the currency symbol, the typed amount, and an optional
 * end part (a hint such as "Up to RM 40.00", or a button such as Full). Styled
 * by `.money-input` in styles/components.css. The symbol and a hint share the
 * amount's baseline, so text of different sizes lines up.
 */
function MoneyInput({
  currency,
  invalid,
  end,
  className,
  ...props
}: Omit<React.ComponentProps<typeof InputPrimitive>, "className"> & {
  /** An ISO code such as "MYR". The field shows its symbol ("RM"). */
  currency: string
  invalid?: boolean
  /** Use `MoneyInputHint` or `MoneyInputAction`. */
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

/** Text at the end of the field, on the amount's baseline. Give it an id and list it in the input's `aria-describedby`. */
function MoneyInputHint({ className, ...props }: React.ComponentProps<"span">) {
  return <span className={cn("money-input__hint", className)} {...props} />
}

/** A small button at the end of the field, such as Full. */
function MoneyInputAction({ className, type = "button", ...props }: React.ComponentProps<"button">) {
  return <button type={type} className={cn("money-input__action", className)} {...props} />
}

export { MoneyInput, MoneyInputHint, MoneyInputAction }
