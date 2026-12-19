// Hands a one-shot prompt to the session pane after a Rexyn dialog switches
// the user to the original session. The pane consumes it only after its
// snapshot for the exact session is loaded, so the turn still runs through the
// normal LLM loop and stops with the session.
type PendingPrompt = { sessionId: string; text: string; at: number; attempts: number };

let pending: PendingPrompt | null = null;

export function queueSessionPrompt(sessionId: string, text: string) {
  if (!sessionId || !text.trim()) return;
  pending = { sessionId, text, at: Date.now(), attempts: 0 };
}

export function takeSessionPrompt(
  sessionId: string,
): { text: string; attempts: number } | undefined {
  if (!pending) return undefined;
  if (pending.sessionId !== sessionId || Date.now() - pending.at > 120000) {
    if (Date.now() - pending.at > 120000) pending = null;
    return undefined;
  }
  const item = { text: pending.text, attempts: pending.attempts };
  pending = null;
  return item;
}

export function requeueSessionPrompt(sessionId: string, text: string, attempts: number) {
  if (attempts >= 8) return;
  pending = { sessionId, text, at: Date.now(), attempts };
}
