import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@/i18n";
import { App } from "@/App";

// Acceptance check for phase 2: focus → reflection → break → focus without the mouse,
// driven against the in-memory mock backend.
describe("keyboard flow", () => {
  it("chains focus, reflection, break and a new focus", async () => {
    await i18n.changeLanguage("en");
    const user = userEvent.setup();
    render(<App />);

    const intent = await screen.findByRole("textbox", { name: /intention/i });
    intent.focus();
    await user.keyboard("Write tests{Enter}");
    expect(await screen.findByText(/breathe/i)).toBeInTheDocument();

    await user.keyboard(" ");
    expect(await screen.findByRole("button", { name: /pause/i })).toBeInTheDocument();

    await user.keyboard(" ");
    expect(await screen.findByRole("button", { name: /resume/i })).toBeInTheDocument();
    await user.keyboard(" ");
    await screen.findByRole("button", { name: /pause/i });

    await user.keyboard("{Enter}");
    expect(await screen.findByText("What did you learn during this session?")).toBeInTheDocument();

    await user.keyboard("3b");
    expect(screen.getByRole("radio", { name: /focused/i })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("checkbox", { name: /start break/i })).toBeChecked();

    await user.keyboard("{Enter}");
    expect(await screen.findByText("Break time")).toBeInTheDocument();

    await user.keyboard("{Enter}");
    expect(await screen.findByText("What are you focusing on?")).toBeInTheDocument();

    await user.keyboard("{Enter}");
    expect(await screen.findByText(/breathe/i)).toBeInTheDocument();
  });
});
