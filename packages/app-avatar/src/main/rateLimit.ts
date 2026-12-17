/** The longest a spoken reply is held back waiting for the provider to take it. */
const MAX_WAIT_MS = 12_000;
const ATTEMPTS = 3;

/** How long a 429 asks to wait: the Retry-After header, or Replicate's `retry_after` in the body. */
async function retryAfterMs(res: Response): Promise<number> {
  const header = Number(res.headers.get("retry-after"));
  if (header > 0) return header * 1000;
  const body = (await res.clone().json().catch(() => null)) as { retry_after?: number } | null;
  return (body?.retry_after && body.retry_after > 0 ? body.retry_after : 2) * 1000;
}

/** `fetch`, trying again after the wait a rate limit asks for. The last response is returned as it is. */
export async function fetchPastRateLimit(
  url: string,
  init: RequestInit,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<Response> {
  let waited = 0;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, init);
    if (res.status !== 429 || attempt === ATTEMPTS) return res;
    // Half a second more: the limit resets "in about" that long.
    const wait = (await retryAfterMs(res)) + 500;
    if (waited + wait > MAX_WAIT_MS) return res;
    waited += wait;
    await sleep(wait);
  }
}
