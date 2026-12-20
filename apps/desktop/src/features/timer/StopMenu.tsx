import * as Menu from "@radix-ui/react-dropdown-menu";
import { useTranslation } from "react-i18next";
import { Coffee, Flag, Square, X } from "lucide-react";
import { useTimerStore } from "@/stores/timer";

/** ■ button: Finish session · Abandon (undoable) · Start break. */
export function StopMenu({ overtime = false }: { overtime?: boolean }) {
  const { t } = useTranslation();
  const send = useTimerStore((s) => s.send);
  const item =
    "flex h-8 cursor-default items-center gap-2.5 rounded-md px-2.5 text-[13px] text-2 outline-none data-[highlighted]:bg-hover data-[highlighted]:text-1";
  return (
    <Menu.Root>
      <Menu.Trigger
        className="flex size-11 items-center justify-center rounded-full border border-line bg-card text-2 transition-colors hover:bg-hover hover:text-1"
        aria-label={overtime ? t("timer.stopWorking") : t("timer.stop")}
        title={overtime ? t("timer.stopWorking") : t("timer.stop")}
      >
        <Square size={14} strokeWidth={2} fill="currentColor" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          side="top"
          sideOffset={10}
          className="z-50 min-w-52 rounded-[var(--radius-popover)] border border-line bg-panel p-1 shadow-[var(--shadow-popover)]"
        >
          <Menu.Item
            className={item}
            aria-keyshortcuts="Enter"
            onSelect={() => void send({ type: "finish" })}
          >
            <Flag size={14} /> <span className="flex-1">{t("timer.finish")}</span>
            <kbd aria-hidden className="label-mono">
              {t("timer.shortcuts.finish")}
            </kbd>
          </Menu.Item>
          <Menu.Item
            className={item}
            aria-keyshortcuts="B"
            onSelect={() => void send({ type: "startBreak" })}
          >
            <Coffee size={14} /> <span className="flex-1">{t("timer.takeBreak")}</span>
            <kbd aria-hidden className="label-mono">
              {t("timer.shortcuts.break")}
            </kbd>
          </Menu.Item>
          <Menu.Separator className="my-1 h-px bg-[var(--border)]" />
          <Menu.Item
            className={item}
            aria-keyshortcuts="Control+Backspace"
            onSelect={() => void send({ type: "abandon" })}
          >
            <X size={14} /> <span className="flex-1">{t("timer.abandon")}</span>
            <kbd aria-hidden className="label-mono">
              {t("timer.shortcuts.abandon")}
            </kbd>
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
