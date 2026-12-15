import { beforeEach, describe, expect, it, vi } from "vitest";

const attached = new Set<unknown>();

vi.mock("electron", () => {
  // Anything the page wiring touches that this test does not care about.
  const stub = (): any =>
    new Proxy(function () {}, {
      get: (_t, key) => (key === "then" || typeof key === "symbol" ? undefined : stub()),
      apply: () => stub(),
    });
  class WebContentsView {
    url = "";
    webContents = new Proxy(
      {
        getURL: () => this.url,
        getTitle: () => "",
        loadURL: async (url: string) => {
          this.url = url;
        },
        isDestroyed: () => false,
        isLoading: () => false,
        getZoomFactor: () => 1,
      } as Record<string, unknown>,
      { get: (target, key: string) => (key in target ? target[key] : stub()) },
    );
    setBounds() {}
    setBackgroundColor() {}
  }
  return { WebContentsView, shell: stub(), app: stub(), session: stub() };
});

const { createBrowserTabView } = await import("./browserTabView.js");

const win = {
  contentView: {
    addChildView: (view: unknown) => attached.add(view),
    removeChildView: (view: unknown) => attached.delete(view),
  },
  isDestroyed: () => false,
  webContents: { isDestroyed: () => false, send: () => {}, on: () => {}, removeListener: () => {} },
} as any;

describe("browser tab view on screen", () => {
  beforeEach(() => attached.clear());

  it("stays off screen while covered, even when something navigates", async () => {
    const tab = createBrowserTabView(win, {} as any);
    tab.show();
    await tab.navigate("http://localhost:3000/one");
    expect(attached.size).toBe(1);

    tab.setCovered(true);
    expect(attached.size).toBe(0);

    await tab.navigate("http://localhost:3000/two");
    await tab.newTab("http://localhost:3000/three");
    tab.show();
    expect(attached.size).toBe(0);

    tab.setCovered(false);
    expect(attached.size).toBe(1);
  });

  it("does not come back on uncover while the Browser tab is hidden", async () => {
    const tab = createBrowserTabView(win, {} as any);
    tab.show();
    await tab.navigate("http://localhost:3000/one");
    tab.setCovered(true);
    tab.hide();
    tab.setCovered(false);
    expect(attached.size).toBe(0);
  });

  it("is not put on screen by navigating while another section is showing", async () => {
    const tab = createBrowserTabView(win, {} as any);
    await tab.navigate("http://localhost:3000/one");
    await tab.go("http://localhost:3000/two");
    await tab.newTab("http://localhost:3000/three");
    expect(attached.size).toBe(0);

    tab.show();
    expect(attached.size).toBe(1);
  });
});
