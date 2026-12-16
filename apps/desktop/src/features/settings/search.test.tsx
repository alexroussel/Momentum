import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n";
import { App } from "@/App";
import { ipc } from "@/lib/ipc";
import { useSettingsStore } from "@/stores/settings";
import { searchSettings } from "./search";

describe("settings search", () => {
  it("finds settings by their words, across sections", () => {
    const hits = searchSettings("breathing", "en");
    expect(hits[0]).toMatchObject({ section: "timer", match: "Breathing before focus" });
    // Section titles match too, before the settings they contain.
    expect(searchSettings("slack", "en")[0]).toMatchObject({ section: "slack", match: undefined });
    // Every word must match, in any order.
    expect(searchSettings("login launch", "en").map((h) => h.section)).toContain("general");
    expect(searchSettings("zzzz", "en")).toEqual([]);
    // A word of the description finds the setting once, by its label.
    const breath = searchSettings("breath", "en");
    expect(breath.filter((h) => h.section === "timer")).toEqual([
      { section: "timer", title: "Timer", match: "Breathing before focus" },
    ]);
    expect(searchSettings("tray", "en")).toContainEqual({
      section: "general",
      title: "General",
      match: "Start in the background",
    });
  });

  it("ignores case and accents", () => {
    const hits = searchSettings("RESPIRATION", "fr");
    expect(hits[0]?.section).toBe("timer");
    expect(searchSettings("theme", "fr").map((h) => h.section)).toContain("appearance");
  });

  it("opens the section of a result from the settings view", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    render(<App />);
    await screen.findByText("What are you focusing on?");
    await ipc.runUrl("momentum://settings/general");
    const view = await screen.findByRole("region", { name: "Settings" });

    const search = within(view).getByRole("searchbox", { name: "Search settings" });
    await user.type(search, "breathing");
    const results = within(view).getByRole("list", { name: "Search results" });
    await user.click(within(results).getByRole("button", { name: /Breathing before focus/ }));
    await waitFor(() => expect(useSettingsStore.getState().section).toBe("timer"));
    expect(
      await within(view).findByRole("switch", { name: "Breathing before focus" }),
    ).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, "nothing like this");
    expect(within(view).getByRole("status")).toHaveTextContent("No setting matches");
    await user.type(search, "{Escape}");
    expect(search).toHaveValue("");
    const nav = within(view).getByRole("navigation", { name: "Settings" });
    expect(within(nav).getByRole("button", { name: "Timer" })).toBeInTheDocument();
  });
});
