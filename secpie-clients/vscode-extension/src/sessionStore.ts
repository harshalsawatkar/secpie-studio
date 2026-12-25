import type * as vscode from "vscode";
import type { ChatMessage, SessionSummary } from "./protocol";

export interface StoredSession {
  id: string;
  title: string;
  updatedAt: string;
  model: string;
  messages: ChatMessage[];
}

const STORAGE_KEY = "secpie.code.sessions.v1";
const MAX_SESSIONS = 30;

export class SessionStore {
  constructor(private readonly state: vscode.Memento) {}

  private readAll(): StoredSession[] {
    const raw = this.state.get<StoredSession[]>(STORAGE_KEY);
    return Array.isArray(raw) ? raw : [];
  }

  private async writeAll(sessions: StoredSession[]): Promise<void> {
    const bounded = sessions
      .slice()
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, MAX_SESSIONS);
    await this.state.update(STORAGE_KEY, bounded);
  }

  public listSessions(): SessionSummary[] {
    return this.readAll()
      .slice()
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((s) => ({
        id: s.id,
        title: s.title,
        updatedAt: s.updatedAt,
        messageCount: s.messages.length,
        model: s.model,
      }));
  }

  public getSession(sessionId: string): StoredSession | null {
    return this.readAll().find((s) => s.id === sessionId) ?? null;
  }

  public async createSession(model: string, title = "New session"): Promise<StoredSession> {
    const session: StoredSession = {
      id: `sess-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      title,
      updatedAt: new Date().toISOString(),
      model,
      messages: [],
    };
    await this.writeAll([session, ...this.readAll()]);
    return session;
  }

  public async saveSession(session: StoredSession): Promise<StoredSession> {
    const title = session.title === "New session"
      ? session.messages.find((m) => m.role === "user")?.content.trim().slice(0, 48) || "New session"
      : session.title;
    const next: StoredSession = { ...session, title, updatedAt: new Date().toISOString() };
    const others = this.readAll().filter((s) => s.id !== session.id);
    await this.writeAll([next, ...others]);
    return next;
  }

  public async deleteSession(sessionId: string): Promise<void> {
    await this.writeAll(this.readAll().filter((s) => s.id !== sessionId));
  }

  public async forkFromMessage(sessionId: string, messageId: string): Promise<StoredSession | null> {
    const orig = this.getSession(sessionId);
    if (!orig) return null;
    const idx = orig.messages.findIndex((m) => m.id === messageId);
    if (idx < 0) return null;
    const forked: StoredSession = {
      id: `sess-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      title: `Fork: ${orig.title}`.slice(0, 48),
      updatedAt: new Date().toISOString(),
      model: orig.model,
      messages: orig.messages.slice(0, idx + 1).map((m) => ({ ...m })),
    };
    await this.writeAll([forked, ...this.readAll()]);
    return forked;
  }
}
