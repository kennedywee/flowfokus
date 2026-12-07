import type { ErrorCode } from "@flowfokus/api";

export type FailureCode =
  | ErrorCode
  | "access_unavailable"
  | "api_not_configured"
  | "api_unreachable"
  | "invalid_input"
  | "signed_out"
  | "unexpected_response";

export interface Failure {
  status: number;
  code: FailureCode;
  message: string;
  details?: Record<string, string[]>;
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: Failure };
