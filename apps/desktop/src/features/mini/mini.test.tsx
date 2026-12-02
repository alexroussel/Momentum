import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n";
import { ipc } from "@/lib/ipc";
import { MiniPlayer } from "./MiniPlayer";

describe("mini player", () => {
  it("shows the running session and pauses, resumes and finishes it", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    render(<MiniPlayer />);
    expect(await screen.findByText("Ready to focus")).toBeInTheDocument();

    await ipc.performAction({
      type: "start",
      intent: "Draft the outline",
      durationMin: 30,
      categoryId: null,
      categoryName: null,
      notes: null,
    });
    // Skip the breathing intro (like the first press of the toggle shortcut).
    await ipc.performAction({ type: "togglePause" });
    expect(await screen.findByText("Draft the outline")).toBeInTheDocument();
    expect(screen.getByText(/^(30:00|29:5\d)$/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(await screen.findByRole("button", { name: "Resume" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Resume" }));

    await user.click(await screen.findByRole("button", { name: "Finish session" }));
    expect(await screen.findByText("Reflect")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Open Momentum" })).toBeInTheDocument(),
    );
  });

  it("applies the opacity setting", async () => {
    const status = await ipc.systemSettings();
    await ipc.setSystemSettings({ ...status.settings, miniOpacity: 60 });
    const { container } = render(<MiniPlayer />);
    await waitFor(() =>
      expect((container.firstElementChild as HTMLElement).style.opacity).toBe("0.6"),
    );
  });
});
