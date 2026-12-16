import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n";
import { App } from "@/App";
import { ipc } from "@/lib/ipc";
import { useTimerStore } from "@/stores/timer";

async function openSection(slug: string) {
  render(<App />);
  await screen.findByText("What are you focusing on?");
  await ipc.runUrl(`momentum://settings/${slug}`);
  return screen.findByRole("region", { name: "Settings" });
}

describe("core settings sections", () => {
  it("edits the timer defaults, clamping out-of-range values", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    const view = await openSection("timer");
    const focus = await within(view).findByRole("spinbutton", { name: "Focus" });
    await user.clear(focus);
    await user.type(focus, "50{Enter}");
    await waitFor(async () => expect((await ipc.timerConfig()).focusDefaultSec).toBe(50 * 60));
    expect(useTimerStore.getState().config?.focusDefaultSec).toBe(50 * 60);

    const every = within(view).getByRole("spinbutton", { name: "Long break every" });
    await user.clear(every);
    await user.type(every, "99{Enter}");
    await waitFor(async () => expect((await ipc.timerConfig()).longBreakEvery).toBe(12));
    expect(every).toHaveValue(12);

    await user.click(within(view).getByRole("switch", { name: "Start the break automatically" }));
    await waitFor(async () => expect((await ipc.timerConfig()).autoStartBreak).toBe(true));
  });

  it("turns the breathing intro off and back on with its length", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    const view = await openSection("timer");
    const length = await within(view).findByRole("spinbutton", { name: "Length" });
    await user.clear(length);
    await user.type(length, "3{Enter}");
    await waitFor(async () => expect((await ipc.timerConfig()).breathingCycles).toBe(3));

    const breathing = within(view).getByRole("switch", { name: "Breathing before focus" });
    await user.click(breathing);
    await waitFor(async () => expect((await ipc.timerConfig()).breathingCycles).toBe(0));
    expect(within(view).queryByRole("spinbutton", { name: "Length" })).not.toBeInTheDocument();

    await user.click(breathing);
    await waitFor(async () => expect((await ipc.timerConfig()).breathingCycles).toBe(3));
  });

  it("saves the profile name and daily goal", async () => {
    const user = userEvent.setup();
    const view = await openSection("profile");
    const name = await within(view).findByRole("textbox", { name: "Your name" });
    await user.type(name, "Grace{Enter}");
    await waitFor(async () => expect((await ipc.preferences()).name).toBe("Grace"));
    const goal = within(view).getByRole("spinbutton", { name: "Daily goal" });
    await user.clear(goal);
    await user.type(goal, "5{Enter}");
    await waitFor(() => expect(useTimerStore.getState().summary.dailyGoal).toBe(5));
  });

  it("adds, renames, reorders and archives categories", async () => {
    const user = userEvent.setup();
    const view = await openSection("categories");
    await user.type(
      await within(view).findByRole("textbox", { name: "New category name" }),
      "Reading{Enter}",
    );
    const renamed = await within(view).findByRole("textbox", { name: "Name of Reading" });
    await user.clear(renamed);
    await user.type(renamed, "Books{Enter}");
    await waitFor(async () =>
      expect((await ipc.categories()).map((c) => c.title)).toContain("Books"),
    );
    await user.click(await within(view).findByRole("button", { name: "Move up · Books" }));
    await waitFor(async () => expect((await ipc.categories())[0]?.title).toBe("Books"));
    await user.click(within(view).getByRole("button", { name: "Archive · Books" }));
    await waitFor(async () =>
      expect((await ipc.categories()).find((c) => c.title === "Books")?.archived).toBe(true),
    );
    expect(useTimerStore.getState().categories.find((c) => c.title === "Books")?.archived).toBe(
      true,
    );
  });

  it("switches theme and language from their sections", async () => {
    const user = userEvent.setup();
    const view = await openSection("display");
    await user.click(await within(view).findByRole("radio", { name: /Light/ }));
    await waitFor(() => expect(document.documentElement.dataset.theme).toBe("light"));
    await user.click(within(view).getByRole("button", { name: "Language" }));
    await user.click(await within(view).findByRole("radio", { name: "Français" }));
    await waitFor(() => expect(i18n.language).toBe("fr"));
    await i18n.changeLanguage("en");
    await ipc.setPreferences({ ...(await ipc.preferences()), language: null, theme: "dark" });
  });

  it("checks for updates from About", async () => {
    const user = userEvent.setup();
    const view = await openSection("about");
    await user.click(await within(view).findByRole("button", { name: /Check now/ }));
    expect(await within(view).findByText("Momentum is up to date.")).toBeInTheDocument();
    await user.click(within(view).getByRole("switch", { name: "Check for updates automatically" }));
    await waitFor(async () => expect(await ipc.autoUpdate()).toBe(false));
  });
});
