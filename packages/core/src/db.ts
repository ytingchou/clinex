import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Session, SessionEvent, SessionStatus, Workspace } from "./types.js";
import { makeId, nowMs } from "./util.js";

export interface SessionRecord extends Session {
  workspacePath: string;
  workspaceName: string;
}

export interface UsageMetricRecord {
  day: string;
  workspaceId: string;
  workspacePath: string;
  tokensIn: number;
  tokensOut: number;
  cost: number;
}

export class ClinexDb {
  private readonly db: DatabaseSync;

  constructor(private readonly dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_active_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        parent_id TEXT,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_active_at INTEGER NOT NULL,
        token_limit INTEGER NOT NULL,
        token_used INTEGER NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        FOREIGN KEY(workspace_id) REFERENCES workspaces(id),
        FOREIGN KEY(parent_id) REFERENCES sessions(id)
      );

      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        ts INTEGER NOT NULL,
        kind TEXT NOT NULL,
        payload TEXT NOT NULL,
        FOREIGN KEY(session_id) REFERENCES sessions(id)
      );

      CREATE TABLE IF NOT EXISTS snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        data TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS profiles (
        name TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS plugins (
        name TEXT PRIMARY KEY,
        entrypoint TEXT NOT NULL,
        enabled INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS metrics (
        day TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        tokens_in INTEGER NOT NULL,
        tokens_out INTEGER NOT NULL,
        cost REAL NOT NULL,
        PRIMARY KEY(day, workspace_id),
        FOREIGN KEY(workspace_id) REFERENCES workspaces(id)
      );
    `);
  }

  upsertWorkspace(input: { id: string; path: string; name: string }): Workspace {
    const ts = nowMs();
    const insert = this.db.prepare(`
      INSERT INTO workspaces (id, path, name, created_at, last_active_at)
      VALUES (:id, :path, :name, :created_at, :last_active_at)
      ON CONFLICT(path) DO UPDATE SET
        id = excluded.id,
        name = excluded.name,
        last_active_at = excluded.last_active_at
    `);

    insert.run({
      id: input.id,
      path: input.path,
      name: input.name,
      created_at: ts,
      last_active_at: ts
    });

    const row = this.db
      .prepare(
        "SELECT id, path, name, created_at as createdAt, last_active_at as lastActiveAt FROM workspaces WHERE path = :path"
      )
      .get({ path: input.path }) as Workspace | undefined;

    if (!row) {
      throw new Error(`failed to upsert workspace '${input.path}'`);
    }

    return row;
  }

  getWorkspace(id: string): Workspace | null {
    const row = this.db
      .prepare(
        "SELECT id, path, name, created_at as createdAt, last_active_at as lastActiveAt FROM workspaces WHERE id = :id"
      )
      .get({ id }) as Workspace | undefined;

    return row ?? null;
  }

  listWorkspaces(): Workspace[] {
    return this.db
      .prepare(
        "SELECT id, path, name, created_at as createdAt, last_active_at as lastActiveAt FROM workspaces ORDER BY last_active_at DESC"
      )
      .all() as unknown as Workspace[];
  }

  createSession(input: {
    workspaceId: string;
    parentId?: string | null;
    title: string;
    status?: SessionStatus;
    tokenLimit?: number;
  }): Session {
    const id = makeId();
    const ts = nowMs();
    this.db
      .prepare(
        `INSERT INTO sessions (
          id,
          workspace_id,
          parent_id,
          title,
          status,
          created_at,
          last_active_at,
          token_limit,
          token_used,
          summary
        ) VALUES (
          :id,
          :workspace_id,
          :parent_id,
          :title,
          :status,
          :created_at,
          :last_active_at,
          :token_limit,
          0,
          ''
        )`
      )
      .run({
        id,
        workspace_id: input.workspaceId,
        parent_id: input.parentId ?? null,
        title: input.title,
        status: input.status ?? "active",
        created_at: ts,
        last_active_at: ts,
        token_limit: input.tokenLimit ?? 128_000
      });

    const session = this.getSession(id);
    if (!session) {
      throw new Error(`failed to create session ${id}`);
    }

    return session;
  }

  getSession(id: string): Session | null {
    const row = this.db
      .prepare(
        `SELECT
          id,
          workspace_id as workspaceId,
          parent_id as parentId,
          title,
          status,
          created_at as createdAt,
          last_active_at as lastActiveAt,
          token_limit as tokenLimit,
          token_used as tokenUsed,
          summary
        FROM sessions
        WHERE id = :id`
      )
      .get({ id }) as Session | undefined;

    return row ?? null;
  }

  listSessions(limit = 30): SessionRecord[] {
    return this.db
      .prepare(
        `SELECT
          s.id,
          s.workspace_id as workspaceId,
          s.parent_id as parentId,
          s.title,
          s.status,
          s.created_at as createdAt,
          s.last_active_at as lastActiveAt,
          s.token_limit as tokenLimit,
          s.token_used as tokenUsed,
          s.summary,
          w.path as workspacePath,
          w.name as workspaceName
        FROM sessions s
        INNER JOIN workspaces w ON w.id = s.workspace_id
        ORDER BY s.last_active_at DESC
        LIMIT :limit`
      )
      .all({ limit }) as unknown as SessionRecord[];
  }

  touchSession(id: string, status?: SessionStatus): void {
    const ts = nowMs();
    if (status) {
      this.db
        .prepare(
          "UPDATE sessions SET last_active_at = :ts, status = :status WHERE id = :id"
        )
        .run({ id, ts, status });
      return;
    }

    this.db
      .prepare("UPDATE sessions SET last_active_at = :ts WHERE id = :id")
      .run({ id, ts });
  }

  pauseActiveSessions(workspaceId?: string): number {
    const ts = nowMs();
    if (workspaceId) {
      const result = this.db
        .prepare(
          "UPDATE sessions SET status = 'paused', last_active_at = :ts WHERE status = 'active' AND workspace_id = :workspace_id"
        )
        .run({ ts, workspace_id: workspaceId });

      return Number(result.changes);
    }

    const result = this.db
      .prepare(
        "UPDATE sessions SET status = 'paused', last_active_at = :ts WHERE status = 'active'"
      )
      .run({ ts });

    return Number(result.changes);
  }

  updateSessionToken(id: string, tokenUsed: number): void {
    this.db
      .prepare(
        "UPDATE sessions SET token_used = :token_used, last_active_at = :ts WHERE id = :id"
      )
      .run({ id, token_used: Math.max(0, Math.floor(tokenUsed)), ts: nowMs() });
  }

  updateSessionSummary(id: string, summary: string): void {
    this.db
      .prepare(
        "UPDATE sessions SET summary = :summary, last_active_at = :ts WHERE id = :id"
      )
      .run({ id, summary, ts: nowMs() });
  }

  branchSession(parentSessionId: string, title: string, summary: string): Session {
    const parent = this.getSession(parentSessionId);
    if (!parent) {
      throw new Error(`parent session '${parentSessionId}' not found`);
    }

    const child = this.createSession({
      workspaceId: parent.workspaceId,
      parentId: parent.id,
      title,
      status: "active",
      tokenLimit: parent.tokenLimit
    });

    this.updateSessionSummary(child.id, summary);
    return child;
  }

  appendEvent(event: SessionEvent): void {
    this.db
      .prepare(
        "INSERT INTO events (session_id, ts, kind, payload) VALUES (:session_id, :ts, :kind, :payload)"
      )
      .run({
        session_id: event.sessionId,
        ts: event.ts,
        kind: event.kind,
        payload: JSON.stringify(event.payload ?? null)
      });
  }

  listEvents(sessionId: string, limit = 200): SessionEvent[] {
    const rows = this.db
      .prepare(
        `SELECT
          session_id as sessionId,
          ts,
          kind,
          payload
        FROM events
        WHERE session_id = :session_id
        ORDER BY id DESC
        LIMIT :limit`
      )
      .all({ session_id: sessionId, limit }) as Array<{
      sessionId: string;
      ts: number;
      kind: string;
      payload: string;
    }>;

    return rows.map((row) => ({
      ...row,
      payload: JSON.parse(row.payload)
    }));
  }

  saveSnapshot(data: unknown): number {
    const ts = nowMs();
    const result = this.db
      .prepare("INSERT INTO snapshots (ts, data) VALUES (:ts, :data)")
      .run({
        ts,
        data: JSON.stringify(data ?? null)
      });

    return Number(result.lastInsertRowid);
  }

  getLatestSnapshot(): { id: number; ts: number; data: unknown } | null {
    const row = this.db
      .prepare("SELECT id, ts, data FROM snapshots ORDER BY id DESC LIMIT 1")
      .get() as { id: number; ts: number; data: string } | undefined;

    if (!row) {
      return null;
    }

    return {
      id: row.id,
      ts: row.ts,
      data: JSON.parse(row.data)
    };
  }

  saveProfile(name: string, data: unknown): void {
    const ts = nowMs();
    this.db
      .prepare(
        `INSERT INTO profiles (name, data, created_at, updated_at)
         VALUES (:name, :data, :created_at, :updated_at)
         ON CONFLICT(name) DO UPDATE SET
           data = excluded.data,
           updated_at = excluded.updated_at`
      )
      .run({
        name,
        data: JSON.stringify(data ?? null),
        created_at: ts,
        updated_at: ts
      });
  }

  getProfile(name: string): unknown | null {
    const row = this.db
      .prepare("SELECT data FROM profiles WHERE name = :name")
      .get({ name }) as { data: string } | undefined;

    return row ? JSON.parse(row.data) : null;
  }

  listProfiles(): Array<{ name: string; updatedAt: number }> {
    return this.db
      .prepare(
        "SELECT name, updated_at as updatedAt FROM profiles ORDER BY updated_at DESC"
      )
      .all() as Array<{ name: string; updatedAt: number }>;
  }

  deleteProfile(name: string): void {
    this.db.prepare("DELETE FROM profiles WHERE name = :name").run({ name });
  }

  upsertPlugin(name: string, entrypoint: string, enabled: boolean): void {
    const ts = nowMs();
    this.db
      .prepare(
        `INSERT INTO plugins (name, entrypoint, enabled, created_at, updated_at)
         VALUES (:name, :entrypoint, :enabled, :created_at, :updated_at)
         ON CONFLICT(name) DO UPDATE SET
           entrypoint = excluded.entrypoint,
           enabled = excluded.enabled,
           updated_at = excluded.updated_at`
      )
      .run({
        name,
        entrypoint,
        enabled: enabled ? 1 : 0,
        created_at: ts,
        updated_at: ts
      });
  }

  listPlugins(): Array<{ name: string; entrypoint: string; enabled: boolean; updatedAt: number }> {
    const rows = this.db
      .prepare(
        "SELECT name, entrypoint, enabled, updated_at as updatedAt FROM plugins ORDER BY name"
      )
      .all() as Array<{ name: string; entrypoint: string; enabled: number; updatedAt: number }>;

    return rows.map((row) => ({
      name: row.name,
      entrypoint: row.entrypoint,
      enabled: row.enabled === 1,
      updatedAt: row.updatedAt
    }));
  }

  setPluginEnabled(name: string, enabled: boolean): void {
    this.db
      .prepare("UPDATE plugins SET enabled = :enabled, updated_at = :ts WHERE name = :name")
      .run({ name, enabled: enabled ? 1 : 0, ts: nowMs() });
  }

  upsertMetric(input: {
    day: string;
    workspaceId: string;
    tokensIn: number;
    tokensOut: number;
    cost: number;
  }): void {
    this.db
      .prepare(
        `INSERT INTO metrics (day, workspace_id, tokens_in, tokens_out, cost)
         VALUES (:day, :workspace_id, :tokens_in, :tokens_out, :cost)
         ON CONFLICT(day, workspace_id) DO UPDATE SET
           tokens_in = metrics.tokens_in + excluded.tokens_in,
           tokens_out = metrics.tokens_out + excluded.tokens_out,
           cost = metrics.cost + excluded.cost`
      )
      .run({
        day: input.day,
        workspace_id: input.workspaceId,
        tokens_in: input.tokensIn,
        tokens_out: input.tokensOut,
        cost: input.cost
      });
  }

  listMetrics(limit = 30): UsageMetricRecord[] {
    return this.db
      .prepare(
        `SELECT
          m.day,
          m.workspace_id as workspaceId,
          w.path as workspacePath,
          m.tokens_in as tokensIn,
          m.tokens_out as tokensOut,
          m.cost
        FROM metrics m
        INNER JOIN workspaces w ON w.id = m.workspace_id
        ORDER BY m.day DESC, m.cost DESC
        LIMIT :limit`
      )
      .all({ limit }) as unknown as UsageMetricRecord[];
  }

  close(): void {
    this.db.close();
  }
}
