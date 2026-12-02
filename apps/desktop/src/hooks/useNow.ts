import { useEffect, useState } from "react";

/**
 * Current time for animations. With `smooth`, updates every animation frame (60 fps, and
 * automatically paused by the browser while the window is hidden); otherwise once per second.
 * `prefers-reduced-motion` downgrades smooth updates to 1 Hz.
 */
export function useNow(smooth: boolean): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    if (smooth && !reduced && typeof requestAnimationFrame === "function") {
      let raf = 0;
      const loop = () => {
        setNow(Date.now());
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
      return () => cancelAnimationFrame(raf);
    }
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [smooth]);

  return now;
}
