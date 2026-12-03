import { describe, expect, it } from "vitest";
import { isOpenableTerminalUrl } from "./terminalLinks.js";

describe("terminal links", () => {
  it("opens web and mail links only", () => {
    expect(isOpenableTerminalUrl("http://localhost:3123/docs")).toBe(true);
    expect(isOpenableTerminalUrl("https://yggdrasil-os.dev")).toBe(true);
    expect(isOpenableTerminalUrl("mailto:a@b.dev")).toBe(true);
    expect(isOpenableTerminalUrl("file:///etc/passwd")).toBe(false);
    expect(isOpenableTerminalUrl("javascript:alert(1)")).toBe(false);
    expect(isOpenableTerminalUrl("not a url")).toBe(false);
  });
});
