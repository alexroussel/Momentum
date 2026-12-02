import { useCallback, useRef } from "react";
import { ipc } from "@/lib/ipc";

/** Plays the dial detent sound, rate-limited so fast spins don't flood the audio thread. */
export function useDialTicks(minIntervalMs = 35) {
  const last = useRef(0);
  return useCallback(() => {
    const now = performance.now();
    if (now - last.current < minIntervalMs) return;
    last.current = now;
    void ipc.playSound("tick");
  }, [minIntervalMs]);
}
