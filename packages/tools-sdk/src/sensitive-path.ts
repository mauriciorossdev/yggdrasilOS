import { homedir } from "node:os";
import { basename, resolve, sep } from "node:path";

/** `.env` and its variants, which hold real values. The example files people commit don't. */
export function isEnvFile(path: string): boolean {
  const name = basename(path).toLowerCase();
  return /^\.env(\..+)?$/.test(name) && !/\.(example|sample|template|dist)$/.test(name);
}

const HOME_SENSITIVE = [".ssh", ".aws", ".config/gcloud", ".netrc", ".npmrc", ".yggdrasil"];

/** Files whose content is a credential: reading one asks first, wherever it is. */
export function isSensitivePath(absolute: string, home = homedir()): boolean {
  if (isEnvFile(absolute)) return true;
  const name = basename(absolute).toLowerCase();
  if (name.endsWith(".pem") || /^id_(rsa|dsa|ecdsa|ed25519)$/.test(name)) return true;
  return HOME_SENSITIVE.some((entry) => {
    const full = resolve(home, entry);
    return absolute === full || absolute.startsWith(full + sep);
  });
}
