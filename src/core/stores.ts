import { randomUUID } from "node:crypto";
import type { PendingAction } from "./types.js";
import type { ProviderConversation } from "../llm/provider.js";

/**
 * In-Memory-Stores. Für den Betrieb mit mehreren Instanzen durch Azure Cache for Redis
 * oder Cosmos DB ersetzen (Schnittstelle bleibt gleich). Gesprächsinhalte werden
 * bewusst NICHT dauerhaft gespeichert und nach Ablauf der TTL verworfen.
 */
export class ConversationStore {
  private readonly items = new Map<string, { conv: ProviderConversation; lastUsed: number; notes: string[] }>();

  constructor(private readonly ttlMs: number) {}

  get(key: string) {
    this.sweep();
    const item = this.items.get(key);
    if (item) item.lastUsed = Date.now();
    return item;
  }

  set(key: string, conv: ProviderConversation) {
    const item = { conv, lastUsed: Date.now(), notes: [] as string[] };
    this.items.set(key, item);
    return item;
  }

  delete(key: string) {
    this.items.delete(key);
  }

  /** Hinweis, der der nächsten Benutzernachricht vorangestellt wird (z.B. «Aktion X ausgeführt») */
  addNote(key: string, note: string) {
    this.items.get(key)?.notes.push(note);
  }

  private sweep() {
    const cutoff = Date.now() - this.ttlMs;
    for (const [k, v] of this.items) if (v.lastUsed < cutoff) this.items.delete(k);
  }
}

export class PendingActionStore {
  private readonly items = new Map<string, PendingAction & { conversationKey: string; ttlMs: number }>();

  constructor(private readonly defaultTtlMs = 15 * 60_000) {}

  add(a: Omit<PendingAction, "id" | "createdAt">, conversationKey: string, ttlMs = this.defaultTtlMs): PendingAction {
    const action: PendingAction = { ...a, id: randomUUID(), createdAt: Date.now() };
    this.items.set(action.id, { ...action, conversationKey, ttlMs });
    return action;
  }

  /** Entnimmt eine Aktion – nur für die Person, für die sie erstellt wurde (verhindert Fremdbestätigung). */
  take(id: string, userOid: string) {
    const a = this.items.get(id);
    if (!a || a.userOid !== userOid) return undefined;
    this.items.delete(id);
    if (Date.now() - a.createdAt > a.ttlMs) return undefined;
    return a;
  }
}
