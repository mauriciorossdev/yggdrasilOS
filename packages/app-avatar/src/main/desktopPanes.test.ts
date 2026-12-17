import { describe, expect, it } from "vitest";
import { matchOpenProject, matchPane } from "./desktopPanes.js";

const panes = [
  { id: "1", title: "jefe" },
  { id: "2", title: "QA / Test Engineer" },
  { id: "3", title: "Product Manager" },
  { id: "4", title: "Product Designer" },
];
const projects = [
  { id: "a", name: "demo-app" },
  { id: "b", name: "web-shop-monorepo" },
];

describe("matchPane", () => {
  it("finds a pane by id, title in any case, or part of the title", () => {
    expect(matchPane(panes, "1").id).toBe("1");
    expect(matchPane(panes, "Jefe").id).toBe("1");
    expect(matchPane(panes, "qa").id).toBe("2");
  });

  it("doesn't guess between several, or make one up", () => {
    expect(() => matchPane(panes, "product")).toThrow(/More than one pane/);
    expect(() => matchPane(panes, "boss")).toThrow(/No pane called "boss".*jefe/);
    expect(() => matchPane(panes, "")).toThrow(/No pane/);
  });
});

describe("matchOpenProject", () => {
  it("takes the only open project when none is named", () => {
    expect(matchOpenProject(projects, ["b"], undefined).id).toBe("b");
  });

  it("asks when several are open, and only picks among the open ones", () => {
    expect(() => matchOpenProject(projects, ["a", "b"], undefined)).toThrow(/Several projects/);
    expect(matchOpenProject(projects, ["a", "b"], "shop").id).toBe("b");
    expect(() => matchOpenProject(projects, ["a"], "shop")).toThrow(/No open project/);
  });
});
