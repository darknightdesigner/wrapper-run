import {
  createHoverCardController,
  HoverCard as HoverCardPrimitive,
  HoverCardContent as HoverCardContentPrimitive,
  HoverCardTrigger as HoverCardTriggerPrimitive,
} from "@ui-sdk/react/hover-card";
import { useImperativeHandle, useState, type RefObject } from "react";

import {
  defaultPortalContainer,
  definedProps,
  withDataSlot,
  withPopupTriggerAttrs,
  type UiSdkProps,
} from "~/components/ui/primitive";
import { cn } from "~/lib/utils";

interface PreviewCardActions {
  close: () => void;
  unmount: () => void;
}

type PreviewCardProps = UiSdkProps<typeof HoverCardPrimitive> & {
  actionsRef?: RefObject<PreviewCardActions | null> | undefined;
};

function PreviewCard({ actionsRef, controller: controllerProp, ...props }: PreviewCardProps) {
  const [localController] = useState(() => createHoverCardController());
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

  return <HoverCardPrimitive controller={controller} {...definedProps(props)} />;
}

function PreviewCardTrigger({
  delay: _delay,
  closeDelay: _closeDelay,
  render,
  ...props
}: UiSdkProps<typeof HoverCardTriggerPrimitive> & {
  delay?: number | undefined;
  closeDelay?: number | undefined;
}) {
  return (
    <HoverCardTriggerPrimitive
      render={withPopupTriggerAttrs("preview-card-trigger", render)}
      {...definedProps(props)}
    />
  );
}

function PreviewCardPopup({
  className,
  align = "start",
  side = "top",
  sideOffset = 6,
  container,
  render,
  ...props
}: UiSdkProps<typeof HoverCardContentPrimitive>) {
  return (
    <HoverCardContentPrimitive
      align={align}
      className={cn(
        "max-w-(--available-width) origin-(--transform-origin) rounded-lg border bg-popover text-popover-foreground shadow-lg outline-none transition-[scale,opacity] data-anchor-hidden:pointer-events-none data-anchor-hidden:opacity-0 data-ending-style:scale-98 data-starting-style:scale-98 data-ending-style:opacity-0 data-starting-style:opacity-0",
        className,
      )}
      render={withDataSlot("preview-card-popup", render)}
      side={side}
      sideOffset={sideOffset}
      {...definedProps({ ...props, container: container ?? defaultPortalContainer() })}
    />
  );
}

export { PreviewCard, PreviewCardPopup, PreviewCardTrigger, type PreviewCardActions };
