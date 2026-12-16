import i18n from "@/i18n";
import { SETTINGS_SECTIONS, type SettingsSection } from "@/stores/settings";

/**
 * Where each section's words live in the locale files: whole subtrees, or a subtree filtered by
 * key. Section titles are always searched too.
 */
type Source = string | { tree: string; keys: (key: string) => boolean };

const isApp = (key: string) => /app/i.test(key);
const sharedBlocker = (key: string) => /^(mode|lists|emergency|add$|remove$|emptyList)/.test(key);

const SOURCES: Record<SettingsSection, Source[]> = {
  general: ["settings.general"],
  profile: ["settings.profile"],
  timer: ["settings.timer"],
  sounds: ["settings.sounds"],
  ambient: ["settings.ambient"],
  categories: ["settings.categories"],
  calendars: ["settings.calendars"],
  "site-blocker": [{ tree: "blocker", keys: (k) => !isApp(k) || sharedBlocker(k) }],
  "app-blocker": [{ tree: "blocker", keys: (k) => isApp(k) || sharedBlocker(k) }],
  slack: ["settings.slack"],
  todo: ["settings.todo"],
  automations: ["settings.automations", "settings.scripts"],
  "window-tracker": ["settings.tracker"],
  shortcuts: ["settings.shortcuts"],
  menubar: ["settings.menubar"],
  window: ["settings.window"],
  appearance: ["settings.appearance", "appearance"],
  language: ["settings.language", "language"],
  data: ["settings.data", "journal.data"],
  developer: ["settings.developer"],
  about: ["settings.about"],
};

/** Lowercase, without accents, so "reglage" finds "Réglage". */
export const normalize = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The text a user can read: placeholders such as `{{count}}` are dropped. */
const readable = (s: string) =>
  s
    .replace(/\{\{[^}]*\}\}/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** A setting as found: the label shown in the results, and all the words it can be found by. */
interface Entry {
  label: string;
  words: string;
}

/**
 * Settings of a locale subtree: each label with its `<key>Hint` description, so a word of the
 * description finds the setting itself. Section intros (`intro`) stand for the section.
 */
function entries(
  value: unknown,
  keep: (key: string) => boolean,
  intro: string,
  out: Entry[],
  top = true,
) {
  if (!value || typeof value !== "object") return;
  const tree = value as Record<string, unknown>;
  for (const [key, v] of Object.entries(tree)) {
    if (top && !keep(key)) continue;
    // Placeholders, errors and confirmations are not what people look for.
    if (/(Placeholder|Error|Confirm)$/.test(key)) continue;
    if (typeof v !== "string") {
      entries(v, keep, intro, out, false);
      continue;
    }
    const text = readable(v);
    if (text.length < 2) continue;
    if (key.endsWith("Hint") && typeof tree[key.slice(0, -4)] === "string") continue;
    const hint = tree[`${key}Hint`];
    const words = typeof hint === "string" ? `${text} ${readable(hint)}` : text;
    out.push({ label: key === "intro" ? intro : text, words });
  }
}

function sectionEntries(section: SettingsSection, title: string, language: string): Entry[] {
  const out: Entry[] = [];
  for (const source of SOURCES[section]) {
    const { tree, keys } = typeof source === "string" ? { tree: source, keys: () => true } : source;
    entries(i18n.getResource(language, "common", tree), keys, title, out);
  }
  return out;
}

export interface SettingsHit {
  section: SettingsSection;
  title: string;
  /** The setting that matched, when the match is not the section title itself. */
  match?: string;
}

/** Settings matching every word of the query (label or description), best first; at most two
 * per section. */
export function searchSettings(query: string, language = i18n.language): SettingsHit[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const has = (text: string) => {
    const n = normalize(text);
    return words.every((w) => n.includes(w));
  };
  const hits: (SettingsHit & { rank: number })[] = [];
  for (const section of SETTINGS_SECTIONS) {
    const title = i18n.t(`settings.sections.${section}`, { lng: language });
    const found = sectionEntries(section, title, language).filter((e) => has(e.words));
    const titleHit = has(title) || found.some((e) => e.label === title);
    if (titleHit) hits.push({ section, title, rank: 0 });
    const labels = [...new Set(found.map((e) => e.label))]
      .filter((label) => label !== title)
      // Short labels first.
      .sort((a, b) => a.length - b.length)
      .slice(0, titleHit ? 1 : 2);
    for (const match of labels) hits.push({ section, title, match, rank: 1 });
  }
  return hits
    .sort((a, b) => a.rank - b.rank)
    .map(({ section, title, match }) => ({ section, title, match }));
}
