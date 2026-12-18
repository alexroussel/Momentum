import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n";
import { App } from "@/App";
import { ipc } from "@/lib/ipc";
import { sectionOf, useSettingsStore } from "@/stores/settings";
import { useTimerStore } from "@/stores/timer";

describe("settings", () => {
  it("maps deep-link slugs to sections, falling back to General", () => {
    expect(sectionOf("shortcuts")).toBe("shortcuts");
    expect(sectionOf("slack")).toBe("slack");
    expect(sectionOf("sounds")).toBe("sounds");
    expect(sectionOf("display")).toBe("appearance");
    expect(sectionOf("nope")).toBe("general");
    expect(sectionOf(null)).toBe("general");
  });

  it("opens from the toolbar, saves toggles and records a shortcut", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: /^Settings/ }));
    const view = await screen.findByRole("region", { name: "Settings" });
    const toggle = await within(view).findByRole("switch", { name: "Launch at login" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await user.click(toggle);
    await waitFor(async () =>
      expect((await ipc.systemSettings()).settings.launchAtLogin).toBe(true),
    );

    await user.click(within(view).getByRole("button", { name: "Keyboard shortcuts" }));
    const recorder = within(view).getByRole("button", { name: /, Take a break$/ });
    expect(recorder).toHaveTextContent("Ctrl+Alt+B");
    await user.click(recorder);
    expect(recorder).toHaveTextContent("Press keys…");
    // A bare letter is refused, then Ctrl+Shift+K is accepted.
    await user.keyboard("k");
    expect(recorder).toHaveTextContent("Add Ctrl, Alt or ⌘");
    await user.keyboard("{Control>}{Shift>}K{/Shift}{/Control}");
    await waitFor(async () =>
      expect((await ipc.systemSettings()).settings.shortcuts.startBreak).toBe(
        "CommandOrControl+Shift+K",
      ),
    );
    expect(recorder).toHaveTextContent("Ctrl+Shift+K");

    // Esc while recording cancels the recording, not the view.
    await user.click(recorder);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("region", { name: "Settings" })).toBeInTheDocument();
    recorder.blur();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Settings" })).toBeNull();
  });

  it("follows navigation requests from the URL scheme", async () => {
    await i18n.changeLanguage("en");
    render(<App />);
    await screen.findByText("What are you focusing on?");

    await ipc.runUrl("momentum://settings/automations");
    const view = await screen.findByRole("region", { name: "Settings" });
    expect(within(view).getByRole("button", { name: "Automations" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(await within(view).findByText("Do Not Disturb")).toBeInTheDocument();

    await ipc.runUrl("momentum://analytics");
    expect(await screen.findByRole("region", { name: "Journal" })).toBeInTheDocument();
    expect(useSettingsStore.getState().open).toBe(false);

    await ipc.runUrl("momentum://main");
    await waitFor(() => expect(screen.queryByRole("region", { name: "Journal" })).toBeNull());
  });

  it("starts a session from a momentum:// link", async () => {
    render(<App />);
    await screen.findByText("What are you focusing on?");
    await ipc.runUrl("momentum://start?intent=Write%20report&duration=45&categoryName=focus");
    await waitFor(() =>
      expect(useTimerStore.getState().snapshot?.run?.intent).toBe("Write report"),
    );
    const run = useTimerStore.getState().snapshot!.run!;
    expect(run.plannedMs).toBe(45 * 60_000);
    expect(run.categoryId).toBe("focus");
    await ipc.performAction({ type: "abandon" });
  });
});
