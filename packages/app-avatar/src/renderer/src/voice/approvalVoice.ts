import {
  approvalPhrases,
  describeApproval,
  parseApprovalAnswer,
  type ApprovalRequest,
  type VoiceLanguage,
} from "./approval.js";

export const ANSWER_TIMEOUT_MS = 30_000;

type Deps = {
  language: () => VoiceLanguage;
  /** Resolves once the words have finished playing. They wait their turn: `wanted` drops them if too late. */
  speak: (text: string, wanted?: () => boolean) => Promise<void>;
  respond: (requestId: string, approved: boolean) => void;
};

/**
 * Asks for pending approvals aloud, one at a time and in order. An answer only counts for the
 * question that has just been asked: what is heard while it is still playing is ignored.
 */
export class ApprovalVoice {
  private queue: ApprovalRequest[] = [];
  private current: { request: ApprovalRequest; listening: boolean; retried: boolean } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly deps: Deps) {}

  get pending(): boolean {
    return this.current !== null;
  }

  add(request: ApprovalRequest): void {
    if (this.current?.request.requestId === request.requestId) return;
    if (this.queue.some((r) => r.requestId === request.requestId)) return;
    this.queue.push(request);
    if (!this.current) void this.next();
  }

  /** Answered elsewhere (a click, the gateway's timeout). */
  resolved(requestId: string): void {
    this.queue = this.queue.filter((r) => r.requestId !== requestId);
    if (this.current?.request.requestId === requestId) this.finish();
  }

  clear(): void {
    this.queue = [];
    this.current = null;
    clearTimeout(this.timer);
  }

  heard(text: string): void {
    const current = this.current;
    if (!current?.listening) return;
    const phrases = approvalPhrases(this.deps.language());
    const answer = parseApprovalAnswer(text);
    if (answer === "unclear" && !current.retried) {
      current.retried = true;
      void this.ask(current, phrases.again);
      return;
    }
    const approved = answer === "yes";
    this.settle(approved, approved ? phrases.approved : phrases.denied);
  }

  private async next(): Promise<void> {
    const request = this.queue.shift();
    if (!request) return;
    const current = { request, listening: false, retried: false };
    this.current = current;
    await this.ask(current, describeApproval(request, this.deps.language()));
  }

  private async ask(current: NonNullable<ApprovalVoice["current"]>, text: string): Promise<void> {
    clearTimeout(this.timer);
    current.listening = false;
    await this.deps.speak(text, () => this.current === current).catch(() => undefined);
    if (this.current !== current) return;
    current.listening = true;
    this.timer = setTimeout(() => this.settle(false, approvalPhrases(this.deps.language()).timeout), ANSWER_TIMEOUT_MS);
  }

  private settle(approved: boolean, announcement: string): void {
    const current = this.current;
    if (!current) return;
    this.deps.respond(current.request.requestId, approved);
    this.current = null;
    clearTimeout(this.timer);
    void this.deps
      .speak(announcement)
      .catch(() => undefined)
      .then(() => {
        if (!this.current) void this.next();
      });
  }

  private finish(): void {
    this.current = null;
    clearTimeout(this.timer);
    void this.next();
  }
}
