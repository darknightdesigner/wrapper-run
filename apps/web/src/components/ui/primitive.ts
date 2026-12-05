import { mergeProps, renderElement, type RenderProp } from "@ui-sdk/react/primitive";
import type * as React from "react";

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

export {
  definedProps,
  mergeProps,
  renderElement,
  type AllowUndefinedOptional,
  type DefinedOptionalProps,
  type PartProps,
  type RenderProp,
  type UiSdkProps,
};
