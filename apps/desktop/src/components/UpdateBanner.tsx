import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw, X } from "lucide-react";
import { ipc, type UpdateInfo } from "@/lib/ipc";

/** "Momentum x.y.z is available" after a background check; never installs on its own. */
export function UpdateBanner() {
  const { t } = useTranslation();
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const unlisten = ipc.onUpdateAvailable(setInfo);
    return () => void unlisten.then((u) => u());
  }, []);
  if (!info) return null;
  return (
    <div
      role="status"
      className="mx-4 mb-2 flex items-center gap-3 rounded-[var(--radius-card)] border border-line bg-panel px-4 py-2 text-[13px] text-2"
    >
      <RefreshCw size={14} className={`shrink-0 text-1 ${installing ? "animate-spin" : ""}`} />
      <p className="min-w-0 flex-1 truncate">
        {error ??
          (installing ? t("update.installing") : t("update.available", { version: info.version }))}
      </p>
      <button
        type="button"
        disabled={installing}
        onClick={() => {
          setInstalling(true);
          setError(null);
          ipc.installUpdate().catch((e: unknown) => {
            setInstalling(false);
            setError(String(e));
          });
        }}
        className="h-7 shrink-0 rounded-full border border-line bg-card px-3 text-xs text-1 hover:bg-hover disabled:opacity-40"
      >
        {t("update.restart")}
      </button>
      <button
        type="button"
        onClick={() => setInfo(null)}
        aria-label={t("update.later")}
        title={t("update.later")}
        className="flex size-7 shrink-0 items-center justify-center rounded-full text-3 hover:bg-hover hover:text-1"
      >
        <X size={14} />
      </button>
    </div>
  );
}
