import { FIXED_STORYBOARD_SHOTS } from "@ecomgen/contracts";

const PREFIX = "ecomgen.fixedShots.";
const VALID_IDS = new Set(FIXED_STORYBOARD_SHOTS.map((shot) => shot.id));

export function saveFixedShotIds(projectId: string, ids: readonly string[]): void {
  try {
    sessionStorage.setItem(`${PREFIX}${projectId}`, JSON.stringify(normalize(ids)));
  } catch {
    /* 隐私模式或配额：用户仍可在分镜页重新选择 */
  }
}

export function loadFixedShotIds(projectId: string): string[] {
  try {
    const raw = sessionStorage.getItem(`${PREFIX}${projectId}`);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? normalize(parsed.filter((id): id is string => typeof id === "string")) : [];
  } catch {
    return [];
  }
}

function normalize(ids: readonly string[]): string[] {
  return [...new Set(ids.filter((id) => VALID_IDS.has(id)))];
}
