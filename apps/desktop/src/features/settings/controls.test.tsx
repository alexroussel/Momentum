import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NumberRow, Toggle } from "./controls";

describe("settings controls", () => {
  it("describes a switch with its hint and error", () => {
    render(
      <Toggle
        label="Start in the background"
        hint="Stay in the tray."
        error="Not allowed."
        checked={false}
        onChange={() => {}}
      />,
    );
    expect(
      screen.getByRole("switch", {
        name: "Start in the background",
        description: "Stay in the tray. Not allowed.",
      }),
    ).toBeTruthy();
  });

  it("describes a number field with its hint", () => {
    render(
      <NumberRow
        label="Cooldown"
        hint="Minutes between prompts."
        value={5}
        min={1}
        max={9}
        onCommit={() => {}}
      />,
    );
    expect(
      screen.getByRole("spinbutton", { description: "Minutes between prompts." }),
    ).toBeTruthy();
  });
});
