import { createServer, type Server, type Socket } from "node:net";
import { existsSync, rmSync } from "node:fs";
import {
  ClinexDb,
  getClinexPaths,
  ensureClinexDirs,
  type RpcRequest,
  type RpcResponse,
  readClineTaskHistory,
  summarizeUsageByWorkspaceDay,
  hashShort
} from "@clinex/core";

export interface ClinexDaemonOptions {
  socketPath?: string;
  dbPath?: string;
}

export class ClinexDaemon {
  private readonly db: ClinexDb;
  private readonly socketPath: string;
  private server: Server | null = null;

  constructor(options: ClinexDaemonOptions = {}) {
    const paths = getClinexPaths();
    ensureClinexDirs(paths);

    this.socketPath = options.socketPath ?? paths.socketPath;
    this.db = new ClinexDb(options.dbPath ?? paths.dbPath);
  }

  async start(): Promise<void> {
    if (this.server) {
      return;
    }

    if (existsSync(this.socketPath)) {
      rmSync(this.socketPath, { force: true });
    }

    this.server = createServer((socket) => this.handleSocket(socket));

    await new Promise<void>((resolve, reject) => {
      this.server?.once("error", reject);
      this.server?.listen(this.socketPath, () => {
        this.server?.off("error", reject);
        resolve();
      });
    });
  }

  async close(): Promise<void> {
    if (!this.server) {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      this.server?.close((error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });

    this.server = null;
    this.db.close();

    if (existsSync(this.socketPath)) {
      rmSync(this.socketPath, { force: true });
    }
  }

  private handleSocket(socket: Socket): void {
    let buffer = "";

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");

      while (true) {
        const newline = buffer.indexOf("\n");
        if (newline === -1) {
          break;
        }

        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);

        if (!line.trim()) {
          continue;
        }

        this.handleLine(line, socket);
      }
    });
  }

  private writeResponse(socket: Socket, response: RpcResponse): void {
    socket.write(`${JSON.stringify(response)}\n`);
  }

  private handleLine(raw: string, socket: Socket): void {
    let request: RpcRequest;

    try {
      request = JSON.parse(raw) as RpcRequest;
    } catch {
      this.writeResponse(socket, {
        id: "unknown",
        ok: false,
        error: "invalid JSON request"
      });
      return;
    }

    Promise.resolve(this.dispatch(request))
      .then((result) => {
        this.writeResponse(socket, {
          id: request.id,
          ok: true,
          result
        });
      })
      .catch((error: unknown) => {
        this.writeResponse(socket, {
          id: request.id,
          ok: false,
          error: error instanceof Error ? error.message : String(error)
        });
      });
  }

  private dispatch(request: RpcRequest): unknown {
    switch (request.method) {
      case "ping":
        return { pong: true, ts: Date.now() };

      case "registerWorkspace": {
        const params = request.params as {
          workspaceId: string;
          workspacePath: string;
          workspaceName: string;
        };

        return this.db.upsertWorkspace({
          id: params.workspaceId,
          path: params.workspacePath,
          name: params.workspaceName
        });
      }

      case "listWorkspaces":
        return this.db.listWorkspaces();

      case "startSession": {
        const params = request.params as {
          workspaceId: string;
          title: string;
          parentId?: string | null;
          tokenLimit?: number;
        };

        return this.db.createSession({
          workspaceId: params.workspaceId,
          title: params.title,
          parentId: params.parentId,
          tokenLimit: params.tokenLimit
        });
      }

      case "listSessions": {
        const params = (request.params ?? {}) as { limit?: number };
        return this.db.listSessions(params.limit ?? 30);
      }

      case "getSession": {
        const params = request.params as { sessionId: string };
        return this.db.getSession(params.sessionId);
      }

      case "touchSession": {
        const params = request.params as { sessionId: string; status?: "active" | "paused" | "done" };
        this.db.touchSession(params.sessionId, params.status);
        return { ok: true };
      }

      case "sessions.pauseActive": {
        const params = (request.params ?? {}) as { workspaceId?: string };
        const paused = this.db.pauseActiveSessions(params.workspaceId);
        return { paused };
      }

      case "updateSessionToken": {
        const params = request.params as { sessionId: string; tokenUsed: number };
        this.db.updateSessionToken(params.sessionId, params.tokenUsed);
        return { ok: true };
      }

      case "updateSessionSummary": {
        const params = request.params as { sessionId: string; summary: string };
        this.db.updateSessionSummary(params.sessionId, params.summary);
        return { ok: true };
      }

      case "branchSession": {
        const params = request.params as {
          parentSessionId: string;
          title: string;
          summary: string;
        };
        return this.db.branchSession(params.parentSessionId, params.title, params.summary);
      }

      case "appendEvent": {
        const params = request.params as {
          sessionId: string;
          ts: number;
          kind: string;
          payload: unknown;
        };

        this.db.appendEvent(params);
        return { ok: true };
      }

      case "listEvents": {
        const params = request.params as { sessionId: string; limit?: number };
        return this.db.listEvents(params.sessionId, params.limit ?? 200);
      }

      case "snapshot": {
        const payload = {
          ts: Date.now(),
          workspaces: this.db.listWorkspaces(),
          sessions: this.db.listSessions(500)
        };

        const snapshotId = this.db.saveSnapshot(payload);
        return { snapshotId, ts: payload.ts };
      }

      case "restore":
        return this.db.getLatestSnapshot();

      case "profile.save": {
        const params = request.params as { name: string; data: unknown };
        this.db.saveProfile(params.name, params.data);
        return { ok: true };
      }

      case "profile.get": {
        const params = request.params as { name: string };
        return this.db.getProfile(params.name);
      }

      case "profile.list":
        return this.db.listProfiles();

      case "profile.delete": {
        const params = request.params as { name: string };
        this.db.deleteProfile(params.name);
        return { ok: true };
      }

      case "plugin.register": {
        const params = request.params as { name: string; entrypoint: string; enabled?: boolean };
        this.db.upsertPlugin(params.name, params.entrypoint, params.enabled ?? true);
        return { ok: true };
      }

      case "plugin.list":
        return this.db.listPlugins();

      case "plugin.enable": {
        const params = request.params as { name: string; enabled: boolean };
        this.db.setPluginEnabled(params.name, params.enabled);
        return { ok: true };
      }

      case "metrics.syncClineHistory": {
        const items = readClineTaskHistory();
        const summary = summarizeUsageByWorkspaceDay(items);

        for (const row of summary) {
          const workspaceId = hashShort(row.workspacePath);
          this.db.upsertWorkspace({
            id: workspaceId,
            path: row.workspacePath,
            name: row.workspacePath.split("/").filter(Boolean).pop() ?? row.workspacePath
          });

          this.db.upsertMetric({
            day: row.day,
            workspaceId,
            tokensIn: row.tokensIn,
            tokensOut: row.tokensOut,
            cost: row.totalCost
          });
        }

        return {
          ingestedTasks: items.length,
          usageRows: summary.length
        };
      }

      case "metrics.list": {
        const params = (request.params ?? {}) as { limit?: number };
        return this.db.listMetrics(params.limit ?? 30);
      }

      default:
        throw new Error(`unknown method '${request.method}'`);
    }
  }
}
