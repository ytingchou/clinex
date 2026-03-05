import { createConnection } from "node:net";
import type { RpcRequest, RpcResponse } from "./types.js";
import { makeId } from "./util.js";

export interface DaemonCallOptions {
  timeoutMs?: number;
}

export interface RegisterWorkspaceParams {
  workspaceId: string;
  workspacePath: string;
  workspaceName: string;
}

export interface StartSessionParams {
  workspaceId: string;
  title: string;
  parentId?: string | null;
}

export class DaemonClient {
  constructor(
    private readonly socketPath: string,
    private readonly defaultTimeoutMs = 4000
  ) {}

  async call<T>(method: string, params?: unknown, options: DaemonCallOptions = {}): Promise<T> {
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;

    const payload: RpcRequest = {
      id: makeId(),
      method,
      params
    };

    return new Promise<T>((resolve, reject) => {
      const socket = createConnection(this.socketPath);
      let buffer = "";
      let resolved = false;

      const cleanup = () => {
        socket.removeAllListeners();
        socket.destroy();
      };

      const timeout = setTimeout(() => {
        if (resolved) {
          return;
        }

        resolved = true;
        cleanup();
        reject(new Error(`daemon request timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      socket.on("error", (error) => {
        if (resolved) {
          return;
        }

        resolved = true;
        clearTimeout(timeout);
        cleanup();
        reject(error);
      });

      socket.on("connect", () => {
        socket.write(`${JSON.stringify(payload)}\n`);
      });

      socket.on("data", (chunk) => {
        buffer += chunk.toString("utf8");
        const newlineIndex = buffer.indexOf("\n");
        if (newlineIndex === -1) {
          return;
        }

        const line = buffer.slice(0, newlineIndex);
        if (!line.trim()) {
          return;
        }

        let response: RpcResponse;
        try {
          response = JSON.parse(line) as RpcResponse;
        } catch {
          resolved = true;
          clearTimeout(timeout);
          cleanup();
          reject(new Error("daemon returned malformed JSON"));
          return;
        }

        resolved = true;
        clearTimeout(timeout);
        cleanup();

        if (!response.ok) {
          reject(new Error(response.error ?? "daemon request failed"));
          return;
        }

        resolve(response.result as T);
      });
    });
  }
}
