import * as React from "react"
import { bindHold } from "@ui-sdk/core"
import { Icon } from "@/components/ui/icon";
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { isEditable, overlayOpen } from "@/lib/shortcuts"
import { cn } from "@/lib/utils"

// WHY: Must stay in step with --duration-hold and --duration-drain in tokens.css.
export const HOLD_MS = 600
export const HINT_MS = 1500
const HOVER_HINT_DELAY_MS = 400

const POINTER_TYPES = ["mouse", "touch", "pen"]

type HoldButtonProps = Omit<React.ComponentProps<typeof Button>, "variant" | "onClick" | "children" | "ref"> & {
  children: React.ReactNode
  onConfirm: () => unknown
  holdLabel: string
  confirmedLabel: React.ReactNode
  variant?: "secondary" | "default"
  fill?: "sweep" | "dots" | "line" | "ring"
  shortcut?: string
}

// WHY: CSS matrix cannot interpolate into scaleX(0), so both ends of a drain use scaleX.
function scaleX(transform: string) {
  return transform === "none" ? "none" : `scaleX(${new DOMMatrix(transform).a})`
}

function drain(button: HTMLElement) {
  const fill = button.querySelector<HTMLElement>(".hold-button__fill")
  if (!fill || typeof fill.animate !== "function" || typeof fill.getAnimations !== "function") return
  const style = getComputedStyle(button)
  const duration = parseFloat(style.getPropertyValue("--duration-drain")) || 200
  const easing = style.getPropertyValue("--ease-out").trim() || "ease-out"
  const now = getComputedStyle(fill)
  // WHY: Copy computed styles before cancelling, because cancelling mutates them immediately.
  const read = () => ({
    transform: scaleX(now.transform),
    opacity: now.opacity,
    right: now.right,
    strokeDashoffset: now.strokeDashoffset,
  })
  const from = read()
  // WHY: A running CSS transition outranks animations in the cascade, so stop it before resetting.
  for (const running of fill.getAnimations()) running.cancel()
  fill.animate([from, read()], { duration, easing })
}

export function isAssistiveClick(event: Pick<MouseEvent, "detail"> & { pointerType?: string }) {
  if (event.detail === 0) return true
  return typeof event.pointerType === "string" && !POINTER_TYPES.includes(event.pointerType)
}

function HoldButton({
  onConfirm,
  holdLabel,
  confirmedLabel,
  variant = "secondary",
  fill = "sweep",
  shortcut,
  className,
  children,
  disabled,
  style,
  ...props
}: HoldButtonProps) {
  const ref = React.useRef<HTMLButtonElement>(null)
  const [confirmed, setConfirmed] = React.useState(false)
  const [lockedWidth, setLockedWidth] = React.useState<number | undefined>()
  const [hint, setHint] = React.useState(false)
  const [hover, setHover] = React.useState(false)
  const hintTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  // WHY: A short Space or Enter press fires a synthetic click that must not confirm the hold.
  const skipClick = React.useRef(false)

  const latest = React.useRef({ confirmed, disabled, onConfirm })
  const syncLatestRef = (el: Element | null) => {
    if (el) latest.current = { confirmed, disabled, onConfirm }
  }

  const confirm = React.useCallback(async () => {
    if (latest.current.confirmed || latest.current.disabled) return
    const width = ref.current ? Math.ceil(ref.current.getBoundingClientRect().width) : 0
    setLockedWidth(width > 0 ? width : undefined)
    setHint(false)
    setConfirmed(true)
    latest.current.confirmed = true
    try {
      await latest.current.onConfirm()
    } catch (error) {
      // WHY: onConfirm owns its own error feedback; swallow escaped rejections without an unhandled rejection.
      reportError(error)
    } finally {
      latest.current.confirmed = false
      setConfirmed(false)
      setLockedWidth(undefined)
    }
  }, [])

  const showHint = React.useCallback(() => {
    clearTimeout(hintTimer.current)
    setHint(true)
    hintTimer.current = setTimeout(() => setHint(false), HINT_MS)
  }, [])

  const bindRef = React.useCallback(
    (el: HTMLButtonElement | null) => {
      ref.current = el
      if (!el) return
      const bind = () =>
        bindHold(el, {
          delay: HOLD_MS,
          disabled: () => Boolean(latest.current.confirmed || latest.current.disabled),
          onPress: () => {
            clearTimeout(hintTimer.current)
            setHint(false)
            setHover(false)
          },
          onHold: () => {
            void confirm()
          },
          onEnd: ({ held, canceled, input }) => {
            if (held) return
            if (input === "keyboard" && !canceled) skipClick.current = true
            drain(el)
            showHint()
          },
        })
      let unbind = bind()
      const onLeave = () => {
        if (!el.hasAttribute("data-holding") || el.hasAttribute("data-held")) return
        unbind()
        unbind = bind()
        drain(el)
        showHint()
      }
      // WHY: Touch and pen keep sending pointermove after leaving the button, so check bounds explicitly.
      const onMove = (event: PointerEvent) => {
        // WHY: Ignore secondary fingers while the primary pointer holds.
        if (!event.isPrimary) return
        const box = el.getBoundingClientRect()
        const { clientX: x, clientY: y } = event
        if (x < box.left || x > box.right || y < box.top || y > box.bottom) onLeave()
      }
      // WHY: Ignore secondary fingers leaving while the primary pointer holds.
      const onPointerLeave = (event: PointerEvent) => event.isPrimary && onLeave()
      el.addEventListener("pointerleave", onPointerLeave)
      el.addEventListener("pointermove", onMove)

      let keyTimer: ReturnType<typeof setTimeout> | undefined
      let keyHolding = false
      const isShortcut = (event: KeyboardEvent) => Boolean(shortcut) && event.key.toLowerCase() === shortcut!.toLowerCase()
      const onKeyDown = (event: KeyboardEvent) => {
        // WHY: Escape must cancel a shortcut hold just like a pointer or Space hold.
        if (event.key === "Escape" && keyTimer) return releaseKey()
        if (!isShortcut(event) || event.repeat || event.defaultPrevented) return
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
        if (isEditable(event.target) || overlayOpen() || el.hasAttribute("data-holding")) return
        if (latest.current.confirmed || latest.current.disabled) return
        event.preventDefault()
        clearTimeout(hintTimer.current)
        setHint(false)
        keyHolding = true
        el.setAttribute("data-holding", "")
        keyTimer = setTimeout(() => {
          keyTimer = undefined
          void confirm()
        }, HOLD_MS)
      }
      const releaseKey = () => {
        if (!keyHolding) return
        keyHolding = false
        el.removeAttribute("data-holding")
        if (!keyTimer) return
        clearTimeout(keyTimer)
        keyTimer = undefined
        drain(el)
        showHint()
      }
      const onKeyUp = (event: KeyboardEvent) => isShortcut(event) && releaseKey()
      if (shortcut) {
        window.addEventListener("keydown", onKeyDown)
        window.addEventListener("keyup", onKeyUp)
        window.addEventListener("blur", releaseKey)
      }
      return () => {
        el.removeEventListener("pointerleave", onPointerLeave)
        el.removeEventListener("pointermove", onMove)
        window.removeEventListener("keydown", onKeyDown)
        window.removeEventListener("keyup", onKeyUp)
        window.removeEventListener("blur", releaseKey)
        clearTimeout(keyTimer)
        unbind()
        clearTimeout(hintTimer.current)
      }
    },
    [confirm, showHint, shortcut],
  )

  const onClick = (event: React.MouseEvent<HTMLElement>) => {
    if (skipClick.current) {
      skipClick.current = false
      return
    }
    if (isAssistiveClick({ detail: event.detail, pointerType: (event.nativeEvent as PointerEvent).pointerType })) {
      void confirm()
    }
  }

  return (
    <Tooltip
      type="description"
      delay={HOVER_HINT_DELAY_MS}
      open={!confirmed && (hint || hover)}
      onOpenChange={(open) => setHover(open)}
    >
      <TooltipTrigger
        render={
          <Button
            ref={bindRef}
            variant={variant}
            size={fill === "ring" ? "icon-sm" : undefined}
            className={cn("hold-button", fill !== "sweep" && `hold-button--${fill}`, className)}
            style={
              fill !== "ring" && lockedWidth
                ? typeof style === "function"
                  ? (state) => ({ ...style(state), minWidth: lockedWidth })
                  : { ...style, minWidth: lockedWidth }
                : style
            }
            aria-keyshortcuts={shortcut?.toUpperCase()}
            disabled={disabled}
            data-confirmed={confirmed ? "" : undefined}
            aria-busy={confirmed || undefined}
            onClick={onClick}
            {...props}
          />
        }
      >
        {fill === "ring" ? (
          <svg ref={syncLatestRef} className="hold-button__ring" viewBox="0 0 32 32" aria-hidden="true">
            <circle className="hold-button__fill" cx="16" cy="16" r="15" pathLength={100} />
          </svg>
        ) : (
          <span ref={syncLatestRef} className="hold-button__fill" aria-hidden="true" />
        )}
        {fill === "ring" ? (
          confirmed ? (
            <>
              <span className="visually-hidden">{children}</span>
              <span className="hold-button__label" aria-hidden="true">
                <Icon name="check" />
              </span>
            </>
          ) : (
            <span className="hold-button__label">{children}</span>
          )
        ) : (
          <span className="hold-button__stack" data-confirmed-label={confirmedLabel}>
            {confirmed ? (
              <>
                <span className="visually-hidden">{children}</span>
                <span className="hold-button__label" aria-hidden="true">
                  <Icon name="check" />
                  {confirmedLabel}
                </span>
              </>
            ) : (
              <span className="hold-button__label">
                {children}
                {shortcut ? (
                  <span className="kbd" aria-hidden="true">
                    Hold {shortcut.toUpperCase()}
                  </span>
                ) : null}
              </span>
            )}
          </span>
        )}
      </TooltipTrigger>
      <TooltipContent>{holdLabel}</TooltipContent>
    </Tooltip>
  )
}

export { HoldButton }
export type { HoldButtonProps }
