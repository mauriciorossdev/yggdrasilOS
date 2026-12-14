/**
 * Which conversations belong to this engine and which folders the user trusted. Kept in the
 * user's home, never in the project: a downloaded folder must not be able to declare itself trusted.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

type State = { trusted: string[]; sessions: Record<string, string> };

export class EngineState {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly dir = process.env.YGGDRASIL_HOME?.trim() || join(homedir(), ".yggdrasil")) {}

  private get file() {
    return join(this.dir, "claude-code.json");
  }

  private async read(): Promise<State> {
    try {
      const raw = JSON.parse(await readFile(this.file, "utf8")) as Partial<State>;
      return { trusted: raw.trusted ?? [], sessions: raw.sessions ?? {} };
    } catch {
      return { trusted: [], sessions: {} };
    }
  }

  private update(change: (state: State) => void): Promise<void> {
    const next = this.queue.then(async () => {
      const state = await this.read();
      change(state);
      await mkdir(this.dir, { recursive: true });
      await writeFile(`${this.file}.tmp`, JSON.stringify(state, null, 2), { mode: 0o600 });
      await rename(`${this.file}.tmp`, this.file);
    });
    this.queue = next.catch(() => {});
    return next;
  }

  // One project's session keys can repeat in another, so they are stored per folder.
  private key(root: string, sessionKey: string) {
    return `${resolve(root)}::${sessionKey}`;
  }

  async isTrusted(root: string) {
    return (await this.read()).trusted.includes(resolve(root));
  }

  trust(root: string) {
    return this.update((s) => {
      if (!s.trusted.includes(resolve(root))) s.trusted.push(resolve(root));
    });
  }

  async session(root: string, sessionKey: string): Promise<string | undefined> {
    return (await this.read()).sessions[this.key(root, sessionKey)];
  }

  setSession(root: string, sessionKey: string, claudeSessionId: string | undefined) {
    return this.update((s) => {
      // "" means the conversation belongs to this engine but Claude has no session for it yet.
      if (claudeSessionId !== undefined) s.sessions[this.key(root, sessionKey)] = claudeSessionId;
      else delete s.sessions[this.key(root, sessionKey)];
    });
  }
}
