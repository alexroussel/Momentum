import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n";
import { App } from "@/App";
import { ipc } from "@/lib/ipc";
import { filterTasks, normalizeIcsUrl } from "@/lib/mockIntegrations";
import { TrackerPromptView } from "@/features/prompt/TrackerPromptView";
import { useTimerStore } from "@/stores/timer";
import {
  AmbientSection,
  CalendarsSection,
  ScriptsAndWebhooks,
  WindowTrackerSection,
} from "./IntegrationSections";

afterEach(() => vi.restoreAllMocks());

describe("integrations", () => {
  it("normalizes ICS addresses and filters tasks like the Rust side", () => {
    expect(normalizeIcsUrl(" webcal://example.com/cal.ics ")).toBe("https://example.com/cal.ics");
    expect(normalizeIcsUrl("ftp://example.com/cal.ics")).toBeNull();
    const tasks = [
      {
        reference: "a",
        source: "github" as const,
        title: "Fix login",
        context: "octo/web",
        url: null,
      },
      {
        reference: "b",
        source: "todoist" as const,
        title: "Buy milk",
        context: "Inbox",
        url: null,
      },
    ];
    expect(filterTasks(tasks, "octo fix", 5).map((t) => t.reference)).toEqual(["a"]);
    expect(filterTasks(tasks, "", 1)).toHaveLength(1);
  });

  it("subscribes to an ICS calendar with clear errors and a Test button", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    render(<CalendarsSection />);

    const url = await screen.findByRole("textbox", { name: "Calendar address" });
    await user.type(url, "not a url");
    await user.click(screen.getByRole("button", { name: /Subscribe/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "enter an https:// or webcal:// address",
    );

    await user.clear(url);
    await user.type(url, "webcal://example.com/team.ics");
    await user.type(screen.getByRole("textbox", { name: "Name (optional)" }), "Team");
    await user.click(screen.getByRole("button", { name: /Subscribe/ }));
    expect(await screen.findByText("Team")).toBeInTheDocument();
    expect(screen.getByTitle("https://example.com/team.ics")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Test" }));
    expect(await screen.findByRole("status")).toHaveTextContent("OK · 3 events in the next 7 days");
    // Google needs a client ID first: the button explains why it is disabled.
    expect(screen.getAllByText("Add an OAuth client ID below first.")).toHaveLength(2);
  });

  it("offers to start a session on a calendar event in the timeline", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    render(<App />);
    const calendar = await screen.findByRole("region", { name: "Day calendar" });
    const event = await within(calendar).findByRole("button", { name: /^Team stand-up, / });
    await user.click(event);
    const dialog = await screen.findByRole("dialog", { name: "Team stand-up" });
    await user.click(within(dialog).getByRole("button", { name: /Start a \d+ min session/ }));
    await waitFor(() =>
      expect(useTimerStore.getState().snapshot?.run?.intent).toBe("Team stand-up"),
    );
    await ipc.performAction({ type: "abandon" });
  });

  it("suggests open tasks with their source and starts a session linked to the task", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    const command = vi.spyOn(ipc, "command");
    render(<App />);
    await screen.findByText("What are you focusing on?");
    await user.type(screen.getByRole("textbox", { name: /intention/i }), "quarterly");
    const option = await screen.findByRole("option", { name: /Draft the quarterly report/ });
    expect(option).toHaveTextContent("Markdown · todo.md");
    await user.click(option);
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(command).toHaveBeenCalledWith(
        expect.objectContaining({ type: "start", sourceTaskRef: "markdown:local:12-a1" }),
      ),
    );
    await ipc.performAction({ type: "abandon" });
  });

  it("adds webhooks, tests an event and shows the run log", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    render(<ScriptsAndWebhooks />);
    const hook = await screen.findByRole("textbox", { name: "Webhook address" });
    await user.type(hook, "nope");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("enter an http:// or https://");

    await user.clear(hook);
    await user.type(hook, "https://example.com/hook");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByText("https://example.com/hook")).toBeInTheDocument();

    const row = screen.getAllByRole("row").find((r) => r.textContent?.includes("Session start"))!;
    await user.click(within(row).getByRole("button", { name: "Test" }));
    expect(await within(row).findByRole("status")).toHaveTextContent("1 automation ran");
    await waitFor(() => expect(screen.queryByText("Nothing has run yet.")).toBeNull());
  });

  it("adds a tracker keyword and shows the prompt, which starts a session", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    render(<WindowTrackerSection />);
    await user.type(await screen.findByRole("textbox", { name: "Keyword" }), "x");
    expect(screen.getByRole("button", { name: /Add/ })).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "Keyword" }), "-report");
    await user.click(screen.getByRole("button", { name: /Add/ }));
    expect(await screen.findByText("x-report")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Test" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Prompt shown");

    const respond = vi.spyOn(ipc, "respondTrackerPrompt");
    render(<TrackerPromptView />);
    const card = await screen.findByRole("alertdialog", { name: "Start a session on “x-report”?" });
    await user.click(within(card).getByRole("button", { name: /Start/ }));
    expect(respond).toHaveBeenCalledWith(true);
  });

  it("previews and saves ambient tracks per phase", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    const preview = vi.spyOn(ipc, "previewAmbient");
    const { unmount } = render(<AmbientSection />);
    const focus = await screen.findByRole("combobox", { name: "Focus" });
    expect(focus).toHaveValue("rain");
    await user.selectOptions(focus, "waves");
    await waitFor(async () => expect((await ipc.integrations()).ambient.focus.sound).toBe("waves"));
    await user.click(screen.getAllByRole("button", { name: "Preview" })[0]!);
    expect(preview).toHaveBeenLastCalledWith({ sound: "waves", volume: 0.5 });
    unmount();
    expect(preview).toHaveBeenLastCalledWith(null);
  });
});
