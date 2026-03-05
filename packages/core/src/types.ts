export type SessionStatus = "active" | "paused" | "done";

export interface Workspace {
  id: string;
  path: string;
  name: string;
  createdAt: number;
  lastActiveAt: number;
}

export interface Session {
  id: string;
  workspaceId: string;
  parentId: string | null;
  title: string;
  status: SessionStatus;
  createdAt: number;
  lastActiveAt: number;
  tokenLimit: number;
  tokenUsed: number;
  summary: string;
}

export interface SessionEvent {
  sessionId: string;
  ts: number;
  kind: string;
  payload: unknown;
}

export interface TokenPolicy {
  limit: number;
  rolloverThreshold: number;
}

export interface LayoutInput {
  sessionCount: number;
  columns: number;
  rows: number;
  tmuxAvailable: boolean;
}

export interface LayoutPlan {
  mode: "tmux" | "single";
  template: "single" | "two-pane" | "three-pane" | "grid-2x2" | "grid-2x3";
  reason: string;
}

export interface ClineTaskHistoryItem {
  id: string;
  ts: number;
  task: string;
  tokensIn: number;
  tokensOut: number;
  totalCost: number;
  cwdOnTaskInitialization: string;
  modelId?: string;
}

export interface RpcRequest {
  id: string;
  method: string;
  params?: unknown;
}

export interface RpcResponse {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}
