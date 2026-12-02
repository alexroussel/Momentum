import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n";
import { ipc } from "@/lib/ipc";
import { normalizeSite } from "@/lib/mockBlocker";
import { AppBlockerSection, SiteBlockerSection } from "./BlockerSections";

describe("site blocker settings", () => {
  it("normalizes site patterns like the Rust side", () => {
    expect(normalizeSite(" https://www.YouTube.com/ ")).toBe("youtube.com");
    expect(normalizeSite("youtube.com/shorts?x=1")).toBe("youtube.com/shorts");
    expect(normalizeSite("not a site")).toBeNull();
  });

  it("shows the pairing code, adds suggestions and typed sites, switches to allow-list", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    render(<SiteBlockerSection />);

    const code = await screen.findByTestId("pairing-code");
    expect(code.textContent).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const before = code.textContent;
    await user.click(screen.getByRole("button", { name: /New code/ }));
    await waitFor(() => expect(screen.getByTestId("pairing-code").textContent).not.toBe(before));

    await user.click(screen.getByRole("button", { name: "youtube.com" }));
    await user.type(
      screen.getByRole("textbox", { name: "Add a site" }),
      "https://www.Reddit.com/{Enter}",
    );
    const list = await screen.findByRole("list", { name: "Add a site" });
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(2));
    expect(list).toHaveTextContent("reddit.com");
    expect(screen.queryByRole("button", { name: "youtube.com" })).toBeNull();

    await user.click(within(list).getByRole("button", { name: "Remove reddit.com" }));
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(1));

    await user.click(screen.getByRole("radio", { name: "Allow only these sites" }));
    await waitFor(async () => expect((await ipc.blocker()).settings.focusSitesMode).toBe("allow"));
    expect(screen.getByText("Every site is blocked except the ones listed.")).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "During breaks" }));
    expect(screen.getByRole("radio", { name: "Block these sites" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });
});

describe("app blocker settings", () => {
  it("enables blocking, picks the action and adds a running app", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    render(<AppBlockerSection />);

    await user.click(await screen.findByRole("switch", { name: "Block apps during focus" }));
    await user.click(screen.getByRole("radio", { name: "Quit" }));
    await waitFor(async () => {
      const s = (await ipc.blocker()).settings;
      expect(s.appsEnabled).toBe(true);
      expect(s.appAction).toBe("quit");
    });

    await user.click(screen.getByRole("button", { name: /Pick from running apps/ }));
    const running = await screen.findByRole("list", { name: "Running apps" });
    await user.click(within(running).getByRole("button", { name: /Discord/ }));
    await waitFor(async () =>
      expect((await ipc.blocker()).entries.map((e) => [e.kind, e.pattern])).toContainEqual([
        "app",
        "discord",
      ]),
    );
    expect(within(running).getByRole("button", { name: /Discord/ })).toBeDisabled();
  });
});
