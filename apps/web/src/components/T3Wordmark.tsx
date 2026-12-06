import { AppWindowIcon } from "lucide-react";
import type { ComponentProps } from "react";

// T3's wordmark cannot ship (TRADEMARK.md) and Wrapper has no glyph yet, so the app's own rows
// get a neutral icon. Named as upstream names it so its call sites stay unchanged.
export function T3Wordmark(props: ComponentProps<typeof AppWindowIcon>) {
  return <AppWindowIcon {...props} />;
}
