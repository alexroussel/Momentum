import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n";
import { App } from "@/App";

describe("day calendar", () => {
  it("adds a session by hand, edits it, deletes it and restores it", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    render(<App />);

    const calendar = await screen.findByRole("region", { name: "Day calendar" });
    expect(within(calendar).getByRole("tablist", { name: "Week" }).children).toHaveLength(7);

    await user.click(within(calendar).getByRole("button", { name: "Add a session" }));
    const sheet = await screen.findByRole("dialog", { name: "Add a session" });
    await user.type(within(sheet).getByPlaceholderText("Intention"), "Plan the week");
    await user.click(within(sheet).getByRole("radio", { name: "Focused" }));
    await user.click(within(sheet).getByRole("button", { name: "Add" }));

    const block = await within(calendar).findByRole("button", { name: /^Plan the week / });
    expect(block).toHaveAccessibleName(/^Plan the week 25m, /);
    expect(await within(calendar).findByText(/1 ↑ · 0 → · 0 ↓/)).toBeInTheDocument();

    await user.click(block);
    const edit = await screen.findByRole("dialog", { name: "Edit session" });
    const intent = within(edit).getByDisplayValue("Plan the week");
    await user.clear(intent);
    await user.type(intent, "Plan the sprint");
    await user.click(within(edit).getByRole("button", { name: "Save" }));
    const renamed = await within(calendar).findByRole("button", { name: /^Plan the sprint / });

    renamed.focus();
    await user.keyboard("{Delete}");
    expect(within(calendar).queryByRole("button", { name: /^Plan the sprint / })).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(
      await within(calendar).findByRole("button", { name: /^Plan the sprint / }),
    ).toBeInTheDocument();
  });

  it("collapses to the timer only and back", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("region", { name: "Day calendar" });
    await user.click(screen.getByRole("button", { name: "Hide calendar" }));
    expect(screen.queryByRole("region", { name: "Day calendar" })).toBeNull();
    await user.keyboard("{Control>}\\{/Control}");
    expect(await screen.findByRole("region", { name: "Day calendar" })).toBeInTheDocument();
  });
});
