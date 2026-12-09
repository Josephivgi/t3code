import type { ScrollBoxRenderable } from "@opentui/core";
import { useEffect, useRef } from "react";

/** Keeps the row with `childId` visible in the returned scrollbox as a keyboard cursor moves. */
export function useScrollIntoView(childId: string | null) {
  const ref = useRef<ScrollBoxRenderable | null>(null);
  useEffect(() => {
    if (!childId || !ref.current) return;
    try {
      ref.current.scrollChildIntoView(childId);
    } catch {
      // The row may not be laid out yet; the next cursor move scrolls it.
    }
  }, [childId]);
  return ref;
}
