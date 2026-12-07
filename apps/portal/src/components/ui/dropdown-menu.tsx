"use client"

import * as React from "react"
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@ui-sdk/react/menu"
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils"

type WithClass<T extends React.ElementType> = Omit<React.ComponentProps<T>, "className"> & { className?: string }

const DropdownMenu = Menu
const DropdownMenuTrigger = MenuTrigger
const DropdownMenuGroup = MenuGroup
const DropdownMenuSub = MenuSub

function DropdownMenuContent({
  align = "start",
  sideOffset = 8,
  className,
  ...props
}: WithClass<typeof MenuContent>) {
  return <MenuContent className={cn("menu", className)} align={align} sideOffset={sideOffset} {...props} />
}

function DropdownMenuHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="dropdown-menu-header" className={cn("menu__header", className)} {...props} />
}

function DropdownMenuLabel({ className, ...props }: WithClass<typeof MenuGroupLabel>) {
  return <MenuGroupLabel className={cn("menu__label", className)} {...props} />
}

function DropdownMenuItem({
  className,
  onClick,
  ...props
}: Omit<WithClass<typeof MenuItem>, "onClick" | "onSelect"> & { onClick?: () => unknown }) {
  return <MenuItem className={cn("menu__item", className)} onSelect={onClick ? () => onClick() : undefined} {...props} />
}

function DropdownMenuSeparator({ className, ...props }: WithClass<typeof MenuSeparator>) {
  return <MenuSeparator className={cn("menu__separator", className)} {...props} />
}

const DropdownMenuRadioGroup = MenuRadioGroup

function DropdownMenuRadioItem({
  className,
  children,
  closeOnSelect = true,
  ...props
}: Omit<WithClass<typeof MenuRadioItem>, "children"> & { children?: React.ReactNode }) {
  return (
    <MenuRadioItem className={cn("menu__item", className)} closeOnSelect={closeOnSelect} {...props}>
      <span className="menu__check">
        <MenuItemIndicator render={<Icon name="check" aria-hidden="true" focusable="false" />} />
      </span>
      {children}
    </MenuRadioItem>
  )
}

function DropdownMenuCheckboxItem({
  className,
  children,
  closeOnSelect = false,
  value,
  ...props
}: Omit<WithClass<typeof MenuCheckboxItem>, "children" | "value"> & { children?: React.ReactNode; value?: string }) {
  const id = React.useId()
  return (
    <MenuCheckboxItem
      className={cn("menu__item", className)}
      closeOnSelect={closeOnSelect}
      value={value ?? id}
      {...props}
    >
      <span className="menu__check menu__check--box">
        <MenuItemIndicator render={<Icon name="check" aria-hidden="true" focusable="false" />} />
      </span>
      {children}
    </MenuCheckboxItem>
  )
}

function DropdownMenuSubTrigger({ className, ...props }: WithClass<typeof MenuSubTrigger>) {
  return <MenuSubTrigger className={cn("menu__item", className)} {...props} />
}

function DropdownMenuSubContent({
  className,
  // WHY: Measured from the trigger sitting 7px inside the menu edge to yield an 8px visual gap.
  sideOffset = 15,
  alignOffset = -7,
  ...props
}: WithClass<typeof MenuSubContent>) {
  return (
    <MenuSubContent
      className={cn("menu menu--sub", className)}
      sideOffset={sideOffset}
      alignOffset={alignOffset}
      {...props}
    />
  )
}

function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return <span data-slot="dropdown-menu-shortcut" className={cn("menu__meta", className)} {...props} />
}

export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuHeader,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
}
