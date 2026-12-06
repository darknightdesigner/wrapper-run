import { CommandBlock } from "./CommandBlock";

// Wrapper has no installer script, and T3's would install T3 Code: `t3` ships with the desktop app.
export function InstallT3Commands({
  command,
  className,
}: {
  readonly command: string;
  readonly className?: string;
}) {
  return (
    <div className={className}>
      <CommandBlock command={command} />
    </div>
  );
}
