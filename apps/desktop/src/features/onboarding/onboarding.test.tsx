import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n";
import { App } from "@/App";
import { ipc } from "@/lib/ipc";

describe("onboarding", () => {
  it("walks through the four screens, saves the choices and lands in the intention field", async () => {
    await i18n.changeLanguage("en");
    await ipc.setPreferences({ ...(await ipc.preferences()), onboarded: false });
    const user = userEvent.setup();
    render(<App />);

    const view = await screen.findByRole("region", { name: "Welcome" });
    expect(within(view).getByText("Step 1 of 4")).toBeInTheDocument();
    await user.keyboard("Ada");
    const goal = within(view).getByRole("spinbutton", { name: "Focus sessions per day" });
    goal.focus();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(goal).toHaveAttribute("aria-valuenow", "6");
    await user.click(within(view).getByRole("button", { name: /Continue/ }));

    // Existing "Focus" + two suggestions are preselected; swap "Study" for "Code".
    await within(view).findByText("What will you focus on?");
    expect(within(view).getByRole("button", { name: "Focus", pressed: true })).toBeInTheDocument();
    await user.click(within(view).getByRole("button", { name: "Study", pressed: true }));
    await user.click(within(view).getByRole("button", { name: "Code", pressed: false }));
    expect(within(view).getByText("3 categories selected")).toBeInTheDocument();
    await user.click(within(view).getByRole("button", { name: /Continue/ }));

    await within(view).findByText("How long do you like to focus?");
    await user.click(within(view).getByRole("radio", { name: /45 \/ 15/ }));
    await user.click(within(view).getByRole("button", { name: /Continue/ }));

    await within(view).findByText("A few extras");
    await user.click(within(view).getByRole("checkbox", { name: /Global keyboard shortcuts/ }));
    await user.click(within(view).getByRole("button", { name: /Start focusing/ }));

    await waitFor(() => expect(screen.queryByRole("region", { name: "Welcome" })).toBeNull());
    const prefs = await ipc.preferences();
    expect(prefs).toMatchObject({ name: "Ada", onboarded: true });
    const config = await ipc.timerConfig();
    expect(config).toMatchObject({
      dailyGoal: 6,
      focusDefaultSec: 45 * 60,
      breakDefaultSec: 15 * 60,
    });
    const active = (await ipc.categories()).filter((c) => !c.archived).map((c) => c.title);
    expect(active).toEqual(["Focus", "Work", "Code"]);
    const shortcuts = (await ipc.systemSettings()).settings.shortcuts;
    expect(Object.values(shortcuts).every((s) => s === null)).toBe(true);

    const intent = await screen.findByRole("textbox", { name: /intention/i });
    await waitFor(() => expect(intent).toHaveFocus());
  });

  it("can be skipped from the first screen", async () => {
    await ipc.setPreferences({ ...(await ipc.preferences()), onboarded: false });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "Skip" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Welcome" })).toBeNull());
    expect((await ipc.preferences()).onboarded).toBe(true);
  });
});
