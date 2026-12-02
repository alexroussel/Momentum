import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

// ---------------------------------------------------------------------------------------------

interface Tip {
  x: number;
  y: number;
  content: ReactNode;
}

/** A pointer-following tooltip rendered in a portal (never clipped by scroll containers). */
export function useTooltip() {
  const [tip, setTip] = useState<Tip | null>(null);
  const show = (e: { clientX: number; clientY: number }, content: ReactNode) =>
    setTip({ x: e.clientX, y: e.clientY, content });
  const hide = () => setTip(null);
  const node = tip
    ? createPortal(
        <div
          role="tooltip"
          className="pointer-events-none fixed z-50 max-w-64 rounded-[var(--radius-popover)] border border-line bg-hover px-2.5 py-1.5 text-xs text-1 shadow-[var(--shadow-popover)]"
          style={{
            left: Math.min(tip.x + 12, window.innerWidth - 264),
            top: Math.max(8, tip.y - 12),
            transform: "translateY(-100%)",
          }}
        >
          {tip.content}
        </div>,
        document.body,
      )
    : null;
  return { show, hide, node };
}
