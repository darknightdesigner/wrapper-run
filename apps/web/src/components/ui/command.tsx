import {
  Dialog as CommandDialogPrimitive,
  DialogBackdrop as CommandDialogBackdropPrimitive,
  DialogContent as CommandDialogContentPrimitive,
  DialogTrigger as CommandDialogTriggerPrimitive,
} from "@ui-sdk/react/dialog";
import { SearchIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import type * as React from "react";
import { cn } from "~/lib/utils";
import { useNativeTitlebarHeight } from "~/lib/windowControlsOverlay";
import {
  Autocomplete,
  AutocompleteCollection,
  AutocompleteGroup,
  AutocompleteGroupLabel,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompleteListHeading,
  AutocompleteListVirtualized,
} from "~/components/ui/autocomplete";
import { Button } from "~/components/ui/button";
import { assignRef } from "~/components/ui/dialog";
import { DIALOG_BACKDROP_CLASS, DIALOG_POPUP_CLASS } from "~/components/ui/dialog-styles";
import { closeOpenPopups } from "~/components/ui/open-popups";
import {
  definedProps,
  toUiSdkFinalFocus,
  withDataSlot,
  type CompatFinalFocus,
  type UiSdkProps,
} from "~/components/ui/primitive";

function CommandDialog({
  disablePointerDismissal,
  closeOnOutsidePress,
  ...props
}: UiSdkProps<typeof CommandDialogPrimitive> & {
  disablePointerDismissal?: boolean | undefined;
}) {
  const primitiveProps = definedProps({
    ...props,
    closeOnOutsidePress: disablePointerDismissal ? false : closeOnOutsidePress,
  });
  return <CommandDialogPrimitive {...primitiveProps} />;
}

function CommandDialogTrigger(props: UiSdkProps<typeof CommandDialogTriggerPrimitive>) {
  return (
    <CommandDialogTriggerPrimitive data-slot="command-dialog-trigger" {...definedProps(props)} />
  );
}

function CommandDialogBackdrop({
  className,
  render,
  ...props
}: UiSdkProps<typeof CommandDialogBackdropPrimitive>) {
  return (
    <CommandDialogBackdropPrimitive
      className={cn(DIALOG_BACKDROP_CLASS, "data-ending-style:pointer-events-none", className)}
      render={withDataSlot("command-dialog-backdrop", render)}
      {...definedProps(props)}
    />
  );
}

const POPUP =
  '[data-open]:is([data-slot="menu-popup"],[data-slot="select-popup"],[data-slot="popover-popup"],[data-slot="combobox-popup"])';
const canFocus = (el: HTMLElement | null): el is HTMLElement =>
  !!(el && el !== document.body && !el.closest(":disabled,[inert]")) &&
  el.checkVisibility({ visibilityProperty: true });
// Rendered inside the popup, so it mounts each time the palette opens.
function CloseOpenPopups({ triggerRef }: { triggerRef: React.RefObject<HTMLElement | null> }) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- capture the open popup trigger before focus moves or popups close
  useLayoutEffect(() => {
    const byId = (el: Element) => document.getElementById(el.getAttribute("aria-controls") ?? "");
    const open = [...document.querySelectorAll<HTMLElement>("[data-open][aria-controls], [data-popup-open][aria-controls]")];
    triggerRef.current = open.find((el) => !el.closest(POPUP) && byId(el)?.closest(POPUP)) ?? null;
  }, [triggerRef]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- popups opened before the palette would stay drawn above it
  useEffect(closeOpenPopups, []);
  return null;
}

function CommandDialogPopup({
  className,
  children,
  finalFocus,
  onBackdropPointerDown,
  ref,
  render,
  style,
  ...props
}: Omit<UiSdkProps<typeof CommandDialogContentPrimitive>, "finalFocus"> & {
  finalFocus?: CompatFinalFocus;
  onBackdropPointerDown?: React.PointerEventHandler<HTMLDivElement> | undefined;
}) {
  const popupRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const nativeTitlebarHeight = useNativeTitlebarHeight();
  // A popup open under the palette had focus, and that element is hidden once the popup closes,
  // so fall back to the popup's trigger.
  const resolveFinalFocus = () => {
    const resolved = toUiSdkFinalFocus(finalFocus);
    if (resolved === "none") return null;
    const active = document.activeElement;
    if (
      (resolved === undefined || resolved === "trigger") &&
      typeof finalFocus !== "function" &&
      active &&
      active !== document.body &&
      !popupRef.current?.contains(active)
    ) {
      return null;
    }
    const target =
      typeof resolved === "function"
        ? (resolved() ?? null)
        : resolved instanceof HTMLElement
          ? resolved
          : null;
    if (canFocus(target)) return target;
    const trigger = triggerRef.current;
    return canFocus(trigger) ? trigger : (target ?? undefined);
  };
  const primitiveProps = definedProps({
    ...props,
    style: {
      "--command-titlebar-height": `${nativeTitlebarHeight}px`,
      ...style,
    } as React.CSSProperties,
  });

  return (
    <>
      <CommandDialogBackdrop onPointerDown={onBackdropPointerDown} />
      <CommandDialogContentPrimitive
        // The first tabbable can be an input addon, such as a submenu's Back button.
        // Skip disabled inputs and Autocomplete's hidden sync input so focus lands on the search input.
        initialFocus={() =>
          popupRef.current?.querySelector<HTMLInputElement>(
            'input:not(:disabled):not([aria-hidden="true"])',
          ) ?? undefined
        }
        finalFocus={resolveFinalFocus}
        ref={(node) => {
          popupRef.current = node;
          assignRef(ref, node);
        }}
        className={cn(
          DIALOG_POPUP_CLASS,
          "bottom-auto top-[max(--spacing(4),4vh,calc(var(--command-titlebar-height)+--spacing(2)))] sm:top-[max(min(25vh,calc(90vh-26.25rem)),10vh,calc(var(--command-titlebar-height)+--spacing(2)))] pointer-events-auto max-h-105 max-w-xl text-foreground data-ending-style:pointer-events-none",
          className,
        )}
        render={withDataSlot("command-dialog-popup", render)}
        {...primitiveProps}
      >
        <CloseOpenPopups triggerRef={triggerRef} />
        {children}
      </CommandDialogContentPrimitive>
    </>
  );
}

function Command({
  autoHighlight = "always",
  keepHighlight = true,
  ...props
}: React.ComponentProps<typeof Autocomplete>) {
  return (
    <Autocomplete
      autoHighlight={autoHighlight}
      inline
      keepHighlight={keepHighlight}
      open
      {...props}
    />
  );
}

function CommandInput({
  className,
  placeholder,
  ...props
}: React.ComponentProps<typeof AutocompleteInput>) {
  return (
    <div className="px-[var(--command-shell-inset)] py-1.5 [&_[data-slot=autocomplete-start-addon]]:ps-[calc(var(--command-shell-inset)+0.0625rem)]">
      <AutocompleteInput
        autoFocus
        className={cn(
          "border-transparent! bg-transparent! shadow-none before:hidden has-focus-visible:ring-0 placeholder:text-placeholder *:data-[slot=autocomplete-input]:ps-9! sm:*:data-[slot=autocomplete-input]:ps-[calc(var(--command-shell-inset)+1.5rem)]!",
          className,
        )}
        placeholder={placeholder}
        size="lg"
        startAddon={<SearchIcon className="translate-x-0.5 text-icon-muted" />}
        {...props}
      />
    </div>
  );
}

function CommandList({ className, ...props }: React.ComponentProps<typeof AutocompleteList>) {
  return (
    <AutocompleteList
      className={cn("not-empty:scroll-py-2 not-empty:p-2", className)}
      data-slot="command-list"
      {...props}
    />
  );
}

function CommandListVirtualized({
  className,
  ...props
}: React.ComponentProps<typeof AutocompleteListVirtualized>) {
  return (
    <AutocompleteListVirtualized
      className={cn("flex max-h-[inherit] min-h-0 flex-col", className)}
      data-slot="command-list"
      {...props}
    />
  );
}

function CommandListHeading({
  className,
  ...props
}: React.ComponentProps<typeof AutocompleteListHeading>) {
  return (
    <AutocompleteListHeading className={className} data-slot="command-group-label" {...props} />
  );
}

function CommandPanel({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "relative min-h-0 overflow-hidden rounded-t-xl not-has-[+[data-slot=command-footer]]:rounded-b-2xl bg-transparent **:data-[slot=scroll-area-scrollbar]:mt-2 [touch-action:pan-y]",
        className,
      )}
      {...props}
    />
  );
}

function CommandGroup({ className, ...props }: React.ComponentProps<typeof AutocompleteGroup>) {
  return <AutocompleteGroup className={className} data-slot="command-group" {...props} />;
}

function CommandGroupLabel({
  className,
  ...props
}: React.ComponentProps<typeof AutocompleteGroupLabel>) {
  return (
    <AutocompleteGroupLabel className={className} data-slot="command-group-label" {...props} />
  );
}

function CommandCollection({ ...props }: React.ComponentProps<typeof AutocompleteCollection>) {
  return <AutocompleteCollection data-slot="command-collection" {...props} />;
}

// Pass active to override primitive hover/keyboard highlights when the palette tracks its own row.
function CommandItem({
  className,
  active,
  ...props
}: React.ComponentProps<typeof AutocompleteItem> & { active?: boolean }) {
  return (
    <AutocompleteItem
      className={cn(
        "rounded-lg py-1.5 data-selected:bg-foreground/[0.06] data-highlighted:bg-foreground/[0.09] data-highlighted:text-foreground [&[data-highlighted][data-selected]]:bg-foreground/[0.09] [&[data-highlighted][data-selected]]:text-foreground",
        active !== undefined &&
          "cursor-pointer hover:bg-transparent hover:text-inherit data-highlighted:bg-transparent data-highlighted:text-inherit data-selected:bg-transparent data-selected:text-inherit [&[data-highlighted][data-selected]]:bg-transparent [&[data-highlighted][data-selected]]:text-inherit",
        active && "bg-accent! text-accent-foreground!",
        className,
      )}
      data-active={active || undefined}
      data-slot="command-item"
      {...props}
    />
  );
}

function CommandShortcut({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      className={cn(
        "ms-auto font-medium font-sans text-secondary-label text-xs tracking-widest",
        className,
      )}
      data-slot="command-shortcut"
      {...props}
    />
  );
}

function CommandFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "relative flex items-center justify-between gap-2 rounded-b-[calc(var(--radius-2xl)-1px)] border-t border-foreground/[0.07] bg-foreground/[0.025] px-[var(--command-content-inset)] py-2.5 font-medium text-sm text-muted-foreground [&_[data-slot=kbd-group]]:font-sans [&_[data-slot=kbd]]:bg-foreground/[0.08] [&_[data-slot=kbd]]:text-foreground [&_[data-slot=kbd]]:ring-0",
        className,
      )}
      data-slot="command-footer"
      {...props}
    />
  );
}

function CommandFooterAction({
  className,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "size" | "variant">) {
  return (
    <Button
      {...props}
      variant="ghost-muted"
      size="xs"
      className={cn("h-auto px-2 text-xs hover:bg-transparent", className)}
    />
  );
}

export {
  Command,
  CommandCollection,
  CommandDialog,
  CommandDialogPopup,
  CommandDialogTrigger,
  CommandFooter,
  CommandFooterAction,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandListHeading,
  CommandListVirtualized,
  CommandPanel,
  CommandShortcut,
};
