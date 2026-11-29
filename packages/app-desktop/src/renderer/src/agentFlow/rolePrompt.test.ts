import { expect, it } from "vitest";
import { roleMarker, toggleRole } from "./rolePrompt.js";

it("adds a role next to what is there and takes only that out", () => {
  const added = toggleRole("my notes", "tester", "Test $& things.");
  expect(added).toContain(roleMarker("tester"));
  expect(added.startsWith("my notes")).toBe(true);
  expect(toggleRole(added, "tester", "Test $& things.")).toBe("my notes");
});

it("leaves a block the user edited", () => {
  const edited = toggleRole("", "tester", "Test.").replace("Test.", "Test more.");
  expect(toggleRole(edited, "tester", "Test.")).toBe(edited);
});
