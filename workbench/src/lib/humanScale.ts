/** 人工预览 0–10（11 档，含真零分）。没有 scale 的旧 0–3 只换算成选中态，不改已落盘的分。 */
export const HUMAN_LEVEL_COUNT = 11;
export const LEGACY_DISPLAY = [0, 3, 7, 10] as const;

export function displayLevel(score: number | null | undefined, scale?: string | null): number | null {
  if (score == null || Number.isNaN(Number(score))) return null;
  if (scale === 'human-10') return Number(score);
  const i = Math.round(Number(score));
  return i >= 0 && i < LEGACY_DISPLAY.length ? LEGACY_DISPLAY[i] : null;
}

/** 0–2 红（失效/极差），3–4 橙（偏弱），5–7 紫（及格~良好），8–10 绿（优秀~标杆）。 */
export function levelBand(level: number): 0 | 1 | 2 | 3 {
  if (level <= 2) return 0;
  if (level <= 4) return 1;
  if (level <= 7) return 2;
  return 3;
}

/** 分段视觉分组边界：将 0–10 切为 [0] | [1–2] | [3–4] | [5–7] | [8–10] 五组便于快速扫读。 */
export function isBandBoundary(level: number): boolean {
  return level === 1 || level === 3 || level === 5 || level === 8;
}

export function levelBandLabel(level: number): string {
  if (level <= 0) return '失效';
  if (level <= 2) return '极差';
  if (level <= 4) return '偏弱';
  if (level <= 7) return '达标';
  if (level <= 9) return '优秀';
  return '标杆';
}
