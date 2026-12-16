import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n, { resolveLanguage } from "@/i18n";
import { App } from "@/App";
import { useAppStore } from "@/stores/app";

describe("resolveLanguage", () => {
  it("maps preferences to supported languages", () => {
    expect(resolveLanguage("fr-FR")).toBe("fr");
    expect(resolveLanguage("en")).toBe("en");
    expect(resolveLanguage("de")).toBe("en");
  });
});

describe("App shell", () => {
  it("renders the prompt, switches theme and follows the language", async () => {
    await i18n.changeLanguage("en");
    render(<App />);
    expect(await screen.findByText("What are you focusing on?")).toBeInTheDocument();
    expect(await screen.findByText("Focus")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "Light" }));
    expect(document.documentElement.dataset.theme).toBe("light");

    // The language is only chosen in Settings.
    expect(screen.queryByRole("combobox", { name: "Language" })).not.toBeInTheDocument();
    await useAppStore.getState().setLanguage("fr");
    expect(await screen.findByText("Sur quoi te concentres-tu ?")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("fr");
  });
});

describe("calendar toggle", () => {
  // The shell test above leaves the app in French.
  beforeEach(() => useAppStore.getState().setLanguage("en"));
  afterEach(() => vi.unstubAllGlobals());

  /** jsdom has no layout: stub the width query the shell reads. */
  const stubWidth = (wide: boolean) =>
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("min-width") ? wide : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

  it("hides the calendar, then stays available to bring it back", async () => {
    stubWidth(true);
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Hide calendar" }));
    expect(useAppStore.getState().prefs.calendarCollapsed).toBe(true);

    await userEvent.click(await screen.findByRole("button", { name: "Show calendar" }));
    expect(useAppStore.getState().prefs.calendarCollapsed).toBe(false);
  });

  it("offers to show the calendar when the window is too narrow for it", async () => {
    stubWidth(false);
    render(<App />);
    const toggle = await screen.findByRole("button", { name: "Show calendar" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});
