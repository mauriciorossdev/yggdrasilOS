import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The project color is picked freely: painting with it bare ends in unreadable buttons.
const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector!.trim(), body: body! }));

describe("styles using the project color", () => {
  it("set the paired text color wherever it is a background", () => {
    const bare = rules.filter(
      (r) => /background[\w-]*:\s*var\(--project-accent-color/.test(r.body) && !r.selector.includes(":hover") && !/(^|[;\s])color:\s*var\(--project-accent-fg\)/.test(r.body),
    );
    expect(bare.map((r) => r.selector)).toEqual([]);
  });

  it("use the readable shade for text and lines", () => {
    const bare = rules.filter((r) => /(^|[;\s])(color|border[\w-]*):[^;]*var\(--project-accent-color/.test(r.body));
    expect(bare.map((r) => r.selector)).toEqual([]);
  });
});
