// Immutable, privacy-safe AI Audit Trail (records model, tools, Risk Guardian decisions, tokens, latency).
// Never stores user chat text, PII, or secrets — only operational & compliance telemetry.

import { randomBytes } from 'node:crypto';
import { kv } from '@/lib/store';

export interface AiAuditEntry {
  readonly id: string;
  readonly at: string;
  readonly route: '/api/advisor' | '/api/chart/analyst' | '/api/simulate';
  readonly requestedModel: string;
  readonly actualModel: string;
  readonly toolsCalled: string[];
  readonly riskGuardianVetoed: boolean;
  readonly hitlProposalsCount: number;
  readonly groundingPassed: boolean | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cacheReadTokens: number | null;
  readonly latencyMs: number;
  readonly stopReason: string | null;
  readonly error: string | null;
}

const AUDIT_KEY = 'ai:audit:v1';
const MAX_AUDIT_ENTRIES = 200;

export function newAuditId(): string {
  return `ai-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
}

/** Appends a structured audit entry to Redis (non-fatal if storage is unavailable). */
export async function recordAiAudit(entry: AiAuditEntry): Promise<void> {
  try {
    const prev = (await kv.get<AiAuditEntry[]>(AUDIT_KEY)) ?? [];
    const next = [entry, ...(Array.isArray(prev) ? prev : [])].slice(0, MAX_AUDIT_ENTRIES);
    await kv.set(AUDIT_KEY, next, 30 * 86_400);
  } catch (e) {
    console.warn('[ai-audit] persist failed:', e instanceof Error ? e.message : String(e));
  }
}

export async function listAiAudit(limit = 50): Promise<AiAuditEntry[]> {
  try {
    const rows = (await kv.get<AiAuditEntry[]>(AUDIT_KEY)) ?? [];
    return Array.isArray(rows) ? rows.slice(0, Math.max(1, Math.min(200, limit))) : [];
  } catch {
    return [];
  }
}
