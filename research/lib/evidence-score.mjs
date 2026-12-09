export const EVIDENCE_RUBRIC_VERSION = "evidence-v2";

export const EVIDENCE_ALLOWED_SCORES = new Set([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);

export function isEvidenceScore(value) {
  return EVIDENCE_ALLOWED_SCORES.has(value);
}
