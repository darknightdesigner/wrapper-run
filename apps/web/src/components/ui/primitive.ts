import type { Anchor, ChangeDetails } from "@ui-sdk/core";
import type { DialogFinalFocus, DialogInitialFocus } from "@ui-sdk/react/dialog";
import { mergeProps, renderElement, type RenderProp } from "@ui-sdk/react/primitive";
import type * as React from "react";

// Inherit --available-width / --available-height so popup descendants (lists, panels, cards) can
// size against them; @ui-sdk/core otherwise registers them non-inheriting on first popup open.
if (typeof CSS !== "undefined" && typeof CSS.registerProperty === "function") {
  for (const name of ["--available-width", "--available-height"]) {
    try {
      CSS.registerProperty({ name, syntax: "*", inherits: true });
    } catch {
      // Already registered.
    }
  }
}

type AllowUndefinedOptional<T> = {
  [K in keyof T]: {} extends Pick<T, K> ? T[K] | undefined : T[K];
};

type RequiredDefinedKeys<T> = {
  [K in keyof T]-?: undefined extends T[K] ? never : K;
}[keyof T];

type OptionalOrUndefinedKeys<T> = Exclude<keyof T, RequiredDefinedKeys<T>>;

type DefinedOptionalProps<T> = {
  [K in RequiredDefinedKeys<T>]: T[K];
} & {
  [K in OptionalOrUndefinedKeys<T>]?: Exclude<T[K], undefined>;
};

type PartProps<Tag extends keyof React.JSX.IntrinsicElements> = React.ComponentProps<Tag> & {
  render?: RenderProp<{}> | undefined;
};

type UiSdkProps<C extends React.ElementType> = AllowUndefinedOptional<
  Omit<React.ComponentProps<C>, "className" | "style" | "children">
> & {
  className?: string | undefined;
  style?: React.CSSProperties | undefined;
  children?: React.ReactNode;
};

function definedProps<T extends object>(props: T): DefinedOptionalProps<T> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result as DefinedOptionalProps<T>;
}

function withDataSlot<State = unknown>(
  slot: string,
  render?: RenderProp<State>,
  tag: keyof React.JSX.IntrinsicElements = "div",
): RenderProp<State> {
  return (props, state) =>
    renderElement(tag, { ...props, "data-slot": slot }, render, state);
}

function withPopupTriggerAttrs<State extends { open: boolean }>(
  slot: string,
  render?: RenderProp<State>,
  tag: keyof React.JSX.IntrinsicElements = "button",
): RenderProp<State> {
  return (props, state) =>
    renderElement(
      tag,
      { ...props, "data-slot": slot, "data-popup-open": state.open ? "" : undefined },
      render,
      state,
    );
}

type CompatAnchor =
  | string
  | Anchor
  | Element
  | React.RefObject<Element | null>
  | (() => Anchor | Element | null | undefined)
  | null
  | undefined;

function toUiSdkAnchor(anchor: CompatAnchor): string | Anchor | null | undefined {
  if (anchor === undefined || anchor === null || typeof anchor === "string") {
    return anchor;
  }
  if (typeof anchor === "function") {
    return {
      getBoundingClientRect: () => {
        const resolved = anchor();
        if (!resolved) return new DOMRect(0, 0, 0, 0);
        if ("getBoundingClientRect" in resolved) return resolved.getBoundingClientRect();
        return new DOMRect(resolved.x, resolved.y, 0, 0);
      },
    };
  }
  if (typeof anchor === "object" && "current" in anchor) {
    return {
      getBoundingClientRect: () =>
        anchor.current?.getBoundingClientRect() ?? new DOMRect(0, 0, 0, 0),
    };
  }
  if (anchor instanceof HTMLElement) {
    return anchor;
  }
  if ("getBoundingClientRect" in anchor) {
    return anchor;
  }
  return anchor;
}

type CompatInitialFocus =
  | DialogInitialFocus
  | boolean
  | React.RefObject<HTMLElement | null>
  | ((openType: string) => HTMLElement | boolean | null | undefined)
  | undefined;

function toUiSdkInitialFocus(
  focus: CompatInitialFocus,
  getInteractionType?: () => string,
): DialogInitialFocus | undefined {
  if (focus === undefined) return undefined;
  if (focus === false) return "none";
  if (focus === true) return "auto";
  if (typeof focus === "string" || focus instanceof HTMLElement) return focus;
  if (typeof focus === "object" && "current" in focus) {
    return () => focus.current;
  }
  return () => {
    const result = focus(getInteractionType?.() ?? "keyboard");
    if (result === false) return null;
    if (result === true || result === undefined) return undefined;
    return result;
  };
}

type CompatFinalFocus =
  | DialogFinalFocus
  | boolean
  | React.RefObject<HTMLElement | null>
  | ((closeType: string) => HTMLElement | boolean | null | undefined)
  | undefined;

function toUiSdkFinalFocus(
  focus: CompatFinalFocus,
  getInteractionType?: () => string,
): DialogFinalFocus | undefined {
  if (focus === undefined) return undefined;
  if (focus === false) return "none";
  if (focus === true) return "trigger";
  if (typeof focus === "string" || focus instanceof HTMLElement) return focus;
  if (typeof focus === "object" && "current" in focus) {
    return () => focus.current;
  }
  return () => {
    const result = focus(getInteractionType?.() ?? "keyboard");
    if (result === false) return null;
    if (result === true || result === undefined) return undefined;
    return result;
  };
}

type CompatChangeDetails<Reason extends string> = Omit<ChangeDetails<Reason>, "event"> & {
  readonly event: Event;
  readonly isCanceled: boolean;
  readonly allowPropagation: () => void;
};

const EMPTY_COMPAT_EVENT = { type: "" } as Event;

function withCompatChangeDetails<Reason extends string>(
  details: ChangeDetails<Reason>,
): CompatChangeDetails<Reason> {
  return Object.defineProperty(
    { ...details, event: details.event ?? EMPTY_COMPAT_EVENT, allowPropagation: () => {} },
    "isCanceled",
    {
      enumerable: true,
      get: () => details.canceled,
    },
  ) as unknown as CompatChangeDetails<Reason>;
}

export {
  definedProps,
  mergeProps,
  renderElement,
  toUiSdkAnchor,
  toUiSdkFinalFocus,
  toUiSdkInitialFocus,
  withCompatChangeDetails,
  withDataSlot,
  withPopupTriggerAttrs,
  type AllowUndefinedOptional,
  type CompatAnchor,
  type CompatChangeDetails,
  type CompatFinalFocus,
  type CompatInitialFocus,
  type DefinedOptionalProps,
  type PartProps,
  type RenderProp,
  type UiSdkProps,
};
