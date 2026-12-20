import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Caps } from "./Caps";

describe("Caps", () => {
  it("names a control with the words as written, once", () => {
    render(
      <button type="button" className="uppercase">
        <Caps>Start session</Caps>
      </button>,
    );
    expect(screen.getByRole("button", { name: "Start session" })).toBeTruthy();
    expect(screen.getAllByText("Start session")).toHaveLength(1);
  });
});
