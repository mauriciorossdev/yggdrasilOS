import React from "react";
import { describe, expect, it } from "vitest";
import { render } from "ink-testing-library";
import { EventBar } from "./EventBar.js";

const show = (text: string | null) => render(React.createElement(EventBar, { text })).lastFrame() ?? "";

describe("EventBar", () => {
  it("shows the line it is given", () => {
    expect(show("Copied 38 characters")).toContain("Copied 38 characters");
  });

  it("draws nothing without one", () => {
    expect(show(null).trim()).toBe("");
  });
});
