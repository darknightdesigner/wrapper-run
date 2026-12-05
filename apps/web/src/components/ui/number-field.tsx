import {
  NumberInput as NumberInputPrimitive,
  NumberInputControl as NumberInputControlPrimitive,
  NumberInputDecrement as NumberInputDecrementPrimitive,
  NumberInputGroup as NumberInputGroupPrimitive,
  NumberInputIncrement as NumberInputIncrementPrimitive,
  type NumberInputValueChangeReason,
} from "@ui-sdk/react/number-input";
import type { CommitDetails } from "@ui-sdk/core";
import { MinusIcon, PlusIcon } from "lucide-react";
import * as React from "react";

import { definedProps, type UiSdkProps } from "~/components/ui/primitive";
import { cn } from "~/lib/utils";

type NumberFieldCommitDetails = {
  reason: NumberInputValueChangeReason | "input-blur";
  event?: Event | undefined;
};

type NumberFieldProps = Omit<UiSdkProps<typeof NumberInputPrimitive>, "step"> & {
  size?: "sm" | "default" | "lg" | undefined;
  step?: number | "any" | undefined;
  onValueCommitted?: ((value: number | null, details: NumberFieldCommitDetails) => void) | undefined;
};

export function NumberField({
  id,
  className,
  size = "default",
  step,
  onValueCommit,
  onValueCommitted,
  ...props
}: NumberFieldProps): React.ReactElement {
  const generatedId = React.useId();
  const fieldId = id ?? generatedId;
  const resolvedStep = step === "any" ? undefined : step;
  const handleCommit =
    onValueCommit || onValueCommitted
      ? (value: number | null, details: CommitDetails<NumberInputValueChangeReason>) => {
          onValueCommit?.(value, details);
          if (onValueCommitted) {
            const reason =
              details.reason === "input-commit" && details.event instanceof FocusEvent
                ? "input-blur"
                : details.reason;
            onValueCommitted(value, { reason, event: details.event });
          }
        }
      : undefined;

  const primitiveProps = definedProps({
    ...props,
    step: resolvedStep,
    onValueCommit: handleCommit,
  });

  return (
    <NumberInputPrimitive
      className={cn("flex w-full flex-col items-start gap-2", className)}
      data-size={size}
      data-slot="number-field"
      id={fieldId}
      {...primitiveProps}
    />
  );
}

export function NumberFieldGroup({
  className,
  ...props
}: UiSdkProps<typeof NumberInputGroupPrimitive>): React.ReactElement {
  return (
    <NumberInputGroupPrimitive
      className={cn(
        "relative flex w-full justify-between rounded-lg border border-input bg-background not-dark:bg-clip-padding text-base text-foreground shadow-xs/5 ring-ring/24 transition-shadow before:pointer-events-none before:absolute before:inset-0 before:rounded-[calc(var(--radius-lg)-1px)] not-data-disabled:not-focus-within:not-aria-invalid:before:shadow-[0_1px_--theme(--color-black/4%)] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-inset has-aria-invalid:border-destructive/36 has-autofill:bg-foreground/4 focus-within:has-aria-invalid:border-destructive/64 focus-within:has-aria-invalid:ring-destructive/48 data-disabled:pointer-events-none data-disabled:opacity-64 sm:text-sm dark:bg-input/32 dark:has-autofill:bg-foreground/8 dark:has-aria-invalid:ring-destructive/24 dark:not-data-disabled:not-focus-within:not-aria-invalid:before:shadow-[0_-1px_--theme(--color-white/6%)] [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0 [[data-disabled],:focus-within,[aria-invalid=true]]:shadow-none",
        className,
      )}
      data-slot="number-field-group"
      {...definedProps(props)}
    />
  );
}

export function NumberFieldDecrement({
  className,
  ...props
}: UiSdkProps<typeof NumberInputDecrementPrimitive>): React.ReactElement {
  return (
    <NumberInputDecrementPrimitive
      className={cn(
        "relative flex shrink-0 cursor-pointer items-center justify-center rounded-s-[calc(var(--radius-lg)-1px)] in-data-[size=sm]:px-[calc(--spacing(2.5)-1px)] px-[calc(--spacing(3)-1px)] transition-colors pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 hover:bg-accent",
        className,
      )}
      data-slot="number-field-decrement"
      {...definedProps(props)}
    >
      <MinusIcon />
    </NumberInputDecrementPrimitive>
  );
}

export function NumberFieldIncrement({
  className,
  ...props
}: UiSdkProps<typeof NumberInputIncrementPrimitive>): React.ReactElement {
  return (
    <NumberInputIncrementPrimitive
      className={cn(
        "relative flex shrink-0 cursor-pointer items-center justify-center rounded-e-[calc(var(--radius-lg)-1px)] in-data-[size=sm]:px-[calc(--spacing(2.5)-1px)] px-[calc(--spacing(3)-1px)] transition-colors pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 hover:bg-accent",
        className,
      )}
      data-slot="number-field-increment"
      {...definedProps(props)}
    >
      <PlusIcon />
    </NumberInputIncrementPrimitive>
  );
}

export function NumberFieldInput({
  className,
  ...props
}: UiSdkProps<typeof NumberInputControlPrimitive>): React.ReactElement {
  return (
    <NumberInputControlPrimitive
      className={cn(
        "h-8.5 in-data-[size=lg]:h-9.5 in-data-[size=sm]:h-7.5 w-full min-w-0 grow bg-transparent in-data-[size=sm]:px-[calc(--spacing(2.5)-1px)] px-[calc(--spacing(3)-1px)] text-center tabular-nums in-data-[size=lg]:leading-9.5 in-data-[size=sm]:leading-7.5 leading-8.5 outline-none [transition:background-color_5000000s_ease-in-out_0s] sm:h-7.5 sm:in-data-[size=lg]:h-8.5 sm:in-data-[size=sm]:h-6.5 sm:in-data-[size=lg]:leading-8.5 sm:in-data-[size=sm]:leading-8.5 sm:leading-7.5",
        className,
      )}
      data-slot="number-field-input"
      {...definedProps(props)}
    />
  );
}
