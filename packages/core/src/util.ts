import { createHash, randomUUID } from "node:crypto";

export const nowMs = (): number => Date.now();

export const hashShort = (input: string): string =>
  createHash("sha1").update(input).digest("hex").slice(0, 8);

export const makeId = (): string => randomUUID();

export const safeJsonParse = <T>(raw: string, fallback: T): T => {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

export const clamp = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));
