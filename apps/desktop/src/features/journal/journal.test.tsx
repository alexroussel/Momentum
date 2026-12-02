import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n";
import { App } from "@/App";
import { ipc } from "@/lib/ipc";
import { generateDemoSessions } from "./demoData";

describe("journal", () => {
  it("opens from the toolbar, shows the report, filters, drills into a day and closes", async () => {
    await i18n.changeLanguage("en");
    await ipc.importSessionsText(JSON.stringify(generateDemoSessions(Date.now(), 40)));
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("button", { name: /^Analytics/ }));
    const journal = await screen.findByRole("region", { name: "Journal" });
    expect(within(journal).getByRole("tab", { name: "Month" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const periods = within(journal).getByRole("navigation", { name: "Periods" });
    expect(within(periods).getAllByRole("button").length).toBeGreaterThanOrEqual(12);
    expect(within(journal).getByText("Total focus")).toBeInTheDocument();
    expect(within(journal).getByRole("img", { name: /^Stacked bars/ })).toBeInTheDocument();

    // Table view as the accessible alternative to the histogram.
    await user.click(within(journal).getByRole("button", { name: "Table" }));
    expect(within(journal).getByRole("table")).toBeInTheDocument();

    // A filter narrows the mood counters to distracted sessions only.
    await user.click(within(journal).getByRole("button", { name: "Distracted" }));
    expect(within(journal).getByRole("button", { name: "Distracted" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(journal).getByRole("button", { name: /Clear/ })).toBeInTheDocument();
    await user.click(within(journal).getByRole("button", { name: /Clear/ }));

    // Day granularity: the detail lists the day's sessions.
    await user.click(within(journal).getByRole("tab", { name: "Day" }));
    expect(within(journal).getByRole("region", { name: "Sessions" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Journal" })).toBeNull();
    expect(await screen.findByRole("region", { name: "Day calendar" })).toBeInTheDocument();
  });

  it("finds sessions by full-text search", async () => {
    await i18n.changeLanguage("en");
    await ipc.importSessionsText(
      JSON.stringify([
        {
          id: "f00d0000-0000-4000-8000-000000000001",
          title: "Quarterly zebra report",
          category: null,
          type: "fullFocus",
          duration: 1500,
          pauseDuration: 0,
          startDate: new Date(Date.now() - 2 * 3_600_000).toISOString(),
          endDate: new Date(Date.now() - 2 * 3_600_000 + 1_500_000).toISOString(),
          notes: "",
          pauses: [],
          mood: "focused",
          plannedDuration: 1500,
          kind: "focus",
          result: "fullFocus",
        },
      ]),
    );
    expect(await ipc.searchSessions("zebra")).toEqual(["f00d0000-0000-4000-8000-000000000001"]);
    expect(await ipc.searchSessions("zebra unicorn")).toEqual([]);
  });
});
