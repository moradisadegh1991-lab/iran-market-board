// Client-safe protocol types & response parser for CIO Multi-Agent metadata + HITL Action Cards.
// Zero server-only imports (safe for Next.js Client Components and Capacitor APK static export).

import type { GroundingVerification } from './guardrails';
import type { RiskGuardianVerdict } from './specialists';
import type { HitlActionProposal } from './tools';

export const META_MARKER = '\n\n<!--MALI_META:';

export interface CioMetadata {
  readonly auditId: string;
  readonly model: string;
  readonly toolsCalled: string[];
  readonly riskGuardian: RiskGuardianVerdict;
  readonly marketAvailable: boolean;
  readonly staleWarning: string | null;
  readonly grounding: GroundingVerification;
  readonly proposals: HitlActionProposal[];
}

/** Splits an advisor response string into clean Markdown prose + optional structured CioMetadata footer. */
export function parseCioResponse(raw: string): { text: string; meta: CioMetadata | null } {
  const idx = raw.lastIndexOf(META_MARKER);
  if (idx < 0) return { text: raw, meta: null };
  const text = raw.slice(0, idx);
  const rest = raw.slice(idx + META_MARKER.length);
  const end = rest.lastIndexOf('-->');
  if (end < 0) return { text, meta: null };
  try {
    return { text, meta: JSON.parse(rest.slice(0, end)) as CioMetadata };
  } catch {
    return { text, meta: null };
  }
}
