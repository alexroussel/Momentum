import { useMemo, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, MoreHorizontal, Plus } from "lucide-react";
import { ipc, type CategoryDto } from "@/lib/ipc";
import { useTimerStore } from "@/stores/timer";
import { Caps } from "@/components/Caps";

const PALETTE = [
  "#E5484D",
  "#7C3AED",
  "#14B8A6",
  "#F59E0B",
  "#3B82F6",
  "#22C55E",
  "#EC4899",
  "#F97316",
  "#6366F1",
  "#06B6D4",
  "#84CC16",
  "#8B8D98",
];

interface Props {
  value: string | null;
  onChange: (id: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled?: boolean;
}

/** Category pill + searchable menu with inline creation and management (Ctrl/⌘+K). */
export function CategoryPicker({ value, onChange, open, onOpenChange, disabled }: Props) {
  const { t } = useTranslation();
  const categories = useTimerStore((s) => s.categories);
  const createCategory = useTimerStore((s) => s.createCategory);
  const refresh = useTimerStore((s) => s.refreshCategories);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const current = categories.find((c) => c.id === value) ?? null;
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return categories.filter((c) => !c.archived && c.title.toLowerCase().includes(q));
  }, [categories, query]);
  const archived = categories.filter((c) => c.archived);
  const exact = categories.some((c) => c.title.toLowerCase() === query.trim().toLowerCase());
  const canCreate = query.trim().length > 0 && !exact;
  const optionCount = visible.length + (canCreate ? 1 : 0);

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setQuery("");
      setError(null);
      setActive(
        Math.max(
          0,
          categories.filter((c) => !c.archived).findIndex((c) => c.id === value),
        ),
      );
    }
    onOpenChange(next);
  };

  const pick = (c: CategoryDto) => {
    onChange(c.id);
    onOpenChange(false);
  };

  const create = async () => {
    const cat = await createCategory(query.trim());
    if (cat) pick(cat);
  };

  const act = async (fn: () => Promise<void>) => {
    try {
      setError(null);
      await fn();
    } catch (e) {
      setError(String(e).includes("last category") ? t("categories.deleteLastError") : String(e));
    }
    await refresh();
  };

  const move = (id: string, dir: -1 | 1) =>
    act(async () => {
      const ids = categories.map((c) => c.id);
      const i = ids.indexOf(id);
      const j = i + dir;
      if (j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j]!, ids[i]!];
      await ipc.reorderCategories(ids);
    });

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(optionCount - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (active < visible.length) pick(visible[active]!);
      else if (canCreate) void create();
    }
  };

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger
        disabled={disabled}
        className="inline-flex h-8 items-center gap-2 rounded-full border border-line bg-card pr-2.5 pl-3 text-[13px] text-2 transition-colors hover:bg-hover hover:text-1 disabled:pointer-events-none"
        aria-label={`${t("categories.label")}: ${current?.title ?? ""}`}
      >
        <span className="size-2.5 rounded-full" style={{ background: current?.hexColor }} />
        <span className="max-w-[180px] truncate">{current?.title ?? "—"}</span>
        {!disabled && <ChevronDown size={14} strokeWidth={1.75} className="text-3" />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          sideOffset={8}
          align="center"
          className="z-50 w-72 rounded-[var(--radius-popover)] border border-line bg-panel p-1.5 shadow-[var(--shadow-popover)]"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            inputRef.current?.focus();
          }}
        >
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            placeholder={t("categories.search")}
            aria-label={t("categories.search")}
            className="mb-1 h-8 w-full rounded-md bg-card px-2.5 text-[13px] text-1 outline-none placeholder:text-3"
          />
          <ul role="listbox" aria-label={t("categories.label")} className="max-h-64 overflow-auto">
            {visible.map((c, i) => (
              <li
                key={c.id}
                role="option"
                aria-selected={c.id === value}
                className={`group flex h-8 items-center gap-2 rounded-md pr-1 pl-2.5 text-[13px] ${
                  i === active ? "bg-hover text-1" : "text-2"
                }`}
                onMouseEnter={() => setActive(i)}
              >
                {renaming === c.id ? (
                  <RenameField
                    category={c}
                    onDone={(title) => {
                      setRenaming(null);
                      if (title) void act(() => ipc.updateCategory(c.id, title, c.hexColor));
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="flex flex-1 items-center gap-2 text-left"
                    onClick={() => pick(c)}
                  >
                    <span className="size-2.5 rounded-full" style={{ background: c.hexColor }} />
                    <span className="flex-1 truncate">{c.title}</span>
                    {c.id === value && <Check size={14} className="text-2" />}
                  </button>
                )}
                <CategoryActions
                  category={c}
                  onRename={() => setRenaming(c.id)}
                  onColor={(hex) => void act(() => ipc.updateCategory(c.id, c.title, hex))}
                  onArchive={() => void act(() => ipc.setCategoryArchived(c.id, true))}
                  onDelete={() => void act(() => ipc.deleteCategory(c.id))}
                  onMove={(d) => void move(c.id, d)}
                />
              </li>
            ))}
            {canCreate && (
              <li
                role="option"
                aria-selected={false}
                className={`flex h-8 cursor-pointer items-center gap-2 rounded-md px-2.5 text-[13px] ${
                  active === visible.length ? "bg-hover text-1" : "text-2"
                }`}
                onMouseEnter={() => setActive(visible.length)}
                onClick={() => void create()}
              >
                <Plus size={14} />
                {t("categories.create", { name: query.trim() })}
              </li>
            )}
          </ul>
          {archived.length > 0 && !query && (
            <div className="mt-1 border-t border-line pt-1">
              <p className="label-mono px-2.5 py-1">
                <Caps>{t("categories.archived")}</Caps>
              </p>
              {archived.map((c) => (
                <div key={c.id} className="flex h-7 items-center gap-2 px-2.5 text-[12px] text-3">
                  <span
                    className="size-2 rounded-full opacity-60"
                    style={{ background: c.hexColor }}
                  />
                  <span className="flex-1 truncate">{c.title}</span>
                  <button
                    type="button"
                    className="hover:text-1"
                    onClick={() => void act(() => ipc.setCategoryArchived(c.id, false))}
                  >
                    {t("categories.unarchive")}
                  </button>
                </div>
              ))}
            </div>
          )}
          {error && (
            <p className="px-2.5 py-1.5 text-[12px] text-[color:var(--now-text)]">{error}</p>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function RenameField({
  category,
  onDone,
}: {
  category: CategoryDto;
  onDone: (title: string | null) => void;
}) {
  const [title, setTitle] = useState(category.title);
  return (
    <input
      autoFocus
      value={title}
      onChange={(e) => setTitle(e.target.value)}
      onBlur={() => onDone(title.trim() || null)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") onDone(title.trim() || null);
        if (e.key === "Escape") onDone(null);
      }}
      className="h-6 flex-1 rounded bg-card px-1.5 text-[13px] text-1 outline-none"
    />
  );
}

function CategoryActions({
  category,
  onRename,
  onColor,
  onArchive,
  onDelete,
  onMove,
}: {
  category: CategoryDto;
  onRename: () => void;
  onColor: (hex: string) => void;
  onArchive: () => void;
  onDelete: () => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const { t } = useTranslation();
  const item =
    "flex h-7 cursor-default items-center rounded px-2 text-[13px] text-2 outline-none data-[highlighted]:bg-hover data-[highlighted]:text-1";
  return (
    <Menu.Root>
      <Menu.Trigger
        className="flex size-6 items-center justify-center rounded text-3 opacity-0 group-hover:opacity-100 hover:text-1 focus-visible:opacity-100 data-[state=open]:opacity-100"
        aria-label={t("categories.manage", { name: category.title })}
      >
        <MoreHorizontal size={14} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          side="right"
          align="start"
          sideOffset={6}
          className="z-50 min-w-40 rounded-[var(--radius-popover)] border border-line bg-panel p-1 shadow-[var(--shadow-popover)]"
        >
          <Menu.Item className={item} onSelect={onRename}>
            {t("categories.rename")}
          </Menu.Item>
          <div className="grid grid-cols-6 gap-1.5 px-2 py-1.5" aria-label={t("categories.color")}>
            {PALETTE.map((hex) => (
              <Menu.Item
                key={hex}
                className="size-4 rounded-full outline-none data-[highlighted]:ring-[2px] data-[highlighted]:ring-[color:var(--text-2)]"
                style={{ background: hex }}
                aria-label={hex}
                onSelect={() => onColor(hex)}
              />
            ))}
          </div>
          <Menu.Item className={item} onSelect={() => onMove(-1)}>
            {t("categories.moveUp")}
          </Menu.Item>
          <Menu.Item className={item} onSelect={() => onMove(1)}>
            {t("categories.moveDown")}
          </Menu.Item>
          <Menu.Separator className="my-1 h-px bg-[var(--border)]" />
          <Menu.Item className={item} onSelect={onArchive}>
            {t("categories.archive")}
          </Menu.Item>
          <Menu.Item
            className={`${item} data-[highlighted]:!text-[color:var(--now-text)]`}
            onSelect={onDelete}
          >
            {t("categories.delete")}
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
