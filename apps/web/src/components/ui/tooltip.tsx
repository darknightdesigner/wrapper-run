import {
  createTooltipController,
  Tooltip as TooltipPrimitive,
  TooltipContent as TooltipContentPrimitive,
  TooltipTrigger as TooltipTriggerPrimitive,
  type TooltipController,
} from "@ui-sdk/react/tooltip";
import {
  createContext,
  use,
  useEffect,
  useImperativeHandle,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";

import {
  definedProps,
  withDataSlot,
  withPopupTriggerAttrs,
  type UiSdkProps,
} from "~/components/ui/primitive";
import { cn } from "~/lib/utils";
import { useNativeTitlebarHeight } from "~/lib/windowControlsOverlay";

const COLLISION_PADDING = 5;

function TooltipProvider({
  children,
}: {
  children?: ReactNode;
  delay?: number | undefined;
  closeDelay?: number | undefined;
  timeout?: number | undefined;
}) {
  return <>{children}</>;
}

interface TooltipActions {
  close: () => void;
  unmount: () => void;
}

type TooltipActionsRef = RefObject<TooltipActions | null>;

// The compiler freezes context values; update hovered tooltips through calls instead of shared ref writes.
function createTooltipHoverTracker() {
  let hovered: { trigger: HTMLElement; owner: object; close: () => void } | null = null;
  return {
    hover(trigger: HTMLElement, owner: object, close: () => void) {
      hovered = { trigger, owner, close };
    },
    release(owner: object) {
      if (hovered?.owner === owner) hovered = null;
    },
    dismissUnfocused() {
      const tooltip = hovered;
      if (!tooltip) return;
      const focused = tooltip.trigger.ownerDocument.activeElement;
      if (focused && tooltip.trigger.contains(focused) && focused.matches(":focus-visible")) {
        return;
      }
      hovered = null;
      tooltip.close();
    },
  };
}

type TooltipHoverTracker = ReturnType<typeof createTooltipHoverTracker>;
const TooltipControllerContext = createContext<TooltipController<unknown> | null>(null);
const TooltipScrollContext = createContext<{
  tracker: TooltipHoverTracker;
  holdPositionOnExit: boolean;
} | null>(null);

function TooltipScrollDismissArea({
  holdPositionOnExit = false,
  onScrollCapture,
  ...props
}: ComponentProps<"div"> & { holdPositionOnExit?: boolean }) {
  const [tracker] = useState(createTooltipHoverTracker);
  return (
    <TooltipScrollContext value={{ tracker, holdPositionOnExit }}>
      <div
        {...props}
        onScrollCapture={(event) => {
          onScrollCapture?.(event);
          tracker.dismissUnfocused();
        }}
      />
    </TooltipScrollContext>
  );
}

type TooltipProps = UiSdkProps<typeof TooltipPrimitive> & {
  actionsRef?: TooltipActionsRef | undefined;
};

function Tooltip({ actionsRef, controller: controllerProp, onOpenChange, ...props }: TooltipProps) {
  const tracker = useTooltipScrollTracker();
  const [localController] = useState(() => createTooltipController());
  const controller = controllerProp ?? localController;

  useImperativeHandle(
    actionsRef,
    () => ({
      close: () => {
        controller.close();
      },
      unmount: () => {
        controller.close();
      },
    }),
    [controller],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases this tooltip from the scroll tracker on unmount
  useEffect(() => () => tracker?.release(controller), [controller, tracker]);

  const primitiveProps = definedProps({
    ...props,
    controller,
    onOpenChange:
      tracker || onOpenChange
        ? (
            open: boolean,
            details: Parameters<NonNullable<UiSdkProps<typeof TooltipPrimitive>["onOpenChange"]>>[1],
          ) => {
            onOpenChange?.(open, details);
            if (!open && tracker) tracker.release(controller);
          }
        : undefined,
  });

  if (!tracker) return <TooltipPrimitive {...primitiveProps} />;
  return (
    <TooltipControllerContext value={controller}>
      <TooltipPrimitive {...primitiveProps} />
    </TooltipControllerContext>
  );
}

type TooltipTriggerProps = UiSdkProps<typeof TooltipTriggerPrimitive> & {
  delay?: number | undefined;
  closeDelay?: number | undefined;
};

function TooltipTrigger({
  delay: _delay,
  closeDelay: _closeDelay,
  onMouseEnter,
  render,
  ...props
}: TooltipTriggerProps) {
  const tracker = useTooltipScrollTracker();
  const controller = use(TooltipControllerContext);
  const primitiveProps = definedProps({
    ...props,
    onMouseEnter:
      tracker && controller
        ? (event: React.MouseEvent<HTMLButtonElement>) => {
            onMouseEnter?.(event);
            tracker.hover(event.currentTarget, controller, () => {
              controller.close();
            });
          }
        : onMouseEnter,
  });

  return (
    <TooltipTriggerPrimitive
      render={withPopupTriggerAttrs("tooltip-trigger", render)}
      {...primitiveProps}
    />
  );
}

function TooltipPopup({
  className,
  align = "center",
  sideOffset = 4,
  side = "top",
  variant = "default",
  anchor,
  instantPosition = false,
  render,
  children,
  ...props
}: UiSdkProps<typeof TooltipContentPrimitive> & {
  variant?: "default" | "glass" | "code" | undefined;
  /** Move to a new anchor at once rather than sliding from the previous one. */
  instantPosition?: boolean | undefined;
}) {
  const titlebarHeight = useNativeTitlebarHeight();

  const primitiveProps = definedProps({
    ...props,
    align,
    anchor,
    side,
    sideOffset,
    collisionPadding: COLLISION_PADDING + titlebarHeight,
    render: withDataSlot("tooltip-popup", render),
  });

  return (
    <TooltipContentPrimitive
      className={cn(
        "pointer-events-none relative flex max-w-(--available-width) origin-(--transform-origin) rounded-md text-popover-foreground text-xs transition-[scale,opacity] before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-md)-1px)] before:shadow-[0_1px_--theme(--color-black/4%)] data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0 data-instant:duration-0 dark:before:shadow-[0_-1px_--theme(--color-white/6%)]",
        instantPosition && "transition-none",
        variant === "glass"
          ? "dropdown-glass shadow-xl shadow-black/25 before:hidden"
          : "border bg-popover not-dark:bg-clip-padding shadow-md/5",
        variant === "code"
          ? "max-w-120 wrap-anywhere text-left font-mono text-[11px] leading-relaxed"
          : "max-w-80 wrap-anywhere whitespace-normal leading-snug",
        className,
      )}
      {...primitiveProps}
    >
      <div className="min-w-0 px-2 py-1" data-slot="tooltip-viewport">
        {children}
      </div>
    </TooltipContentPrimitive>
  );
}

/** The enclosing TooltipScrollDismissArea's tracker, for triggers that bypass TooltipTrigger. */
const useTooltipScrollTracker = () => use(TooltipScrollContext)?.tracker ?? null;
/** Whether the enclosing TooltipScrollDismissArea keeps a closing tooltip where it opened. */
const useTooltipHoldPositionOnExit = () => use(TooltipScrollContext)?.holdPositionOnExit ?? false;

export {
  TooltipProvider,
  Tooltip,
  TooltipTrigger,
  TooltipPopup,
  TooltipScrollDismissArea,
  useTooltipHoldPositionOnExit,
  useTooltipScrollTracker,
  type TooltipActions,
};
