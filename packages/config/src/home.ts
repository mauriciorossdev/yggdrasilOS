import { homedir } from "node:os";
import { join } from "node:path";

/** Where what every project shares lives. `YGGDRASIL_HOME` moves it, e.g. to test without touching the real one. */
export function yggdrasilHome(): string {
  return process.env.YGGDRASIL_HOME?.trim() || join(homedir(), ".yggdrasil");
}
