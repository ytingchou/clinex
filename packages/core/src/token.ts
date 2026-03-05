import type { TokenPolicy } from "./types.js";
import { clamp } from "./util.js";

export const DEFAULT_TOKEN_POLICY: TokenPolicy = {
  limit: 128_000,
  rolloverThreshold: 0.85
};

export interface TokenSnapshot {
  limit: number;
  used: number;
  ratio: number;
  remaining: number;
}

export const getTokenSnapshot = (
  used: number,
  policy: TokenPolicy = DEFAULT_TOKEN_POLICY
): TokenSnapshot => {
  const normalizedUsed = clamp(Math.floor(used), 0, Number.MAX_SAFE_INTEGER);
  const ratio = policy.limit > 0 ? normalizedUsed / policy.limit : 1;

  return {
    limit: policy.limit,
    used: normalizedUsed,
    ratio,
    remaining: Math.max(0, policy.limit - normalizedUsed)
  };
};

export const shouldBranchSession = (
  used: number,
  atTaskBoundary: boolean,
  policy: TokenPolicy = DEFAULT_TOKEN_POLICY
): boolean => {
  if (!atTaskBoundary) {
    return false;
  }

  return getTokenSnapshot(used, policy).ratio >= policy.rolloverThreshold;
};

export const branchReason = (
  used: number,
  policy: TokenPolicy = DEFAULT_TOKEN_POLICY
): string => {
  const snap = getTokenSnapshot(used, policy);
  const pct = Math.round(snap.ratio * 100);
  return `Token budget reached ${pct}% (${snap.used}/${snap.limit}), creating branch session.`;
};
