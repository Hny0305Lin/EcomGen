/**
 * 按项目记住套图选择，关闭标签页后仍可继续配置。只存分镜标识，提示词始终从套图库读取。
 * 存储的是分镜 assetType（<suiteId>::<shotId>），规划提交时随 MANUAL 请求发送 requestedSuiteShots。
 */
const PREFIX = "ecomgen.suiteShots.";
const fallback = new Map<string, string[]>();

export function saveSuiteShots(projectId: string, assetTypes: readonly string[]): void {
  try {
    if (assetTypes.length) localStorage.setItem(`${PREFIX}${projectId}`, JSON.stringify(assetTypes));
    else localStorage.removeItem(`${PREFIX}${projectId}`);
    fallback.delete(projectId);
  } catch {
    // 浏览器禁用存储时仍要把工坊的选择交给当前工作台。
    fallback.set(projectId, [...assetTypes]);
  }
}

export function loadSuiteShots(projectId: string): string[] {
  const pending = fallback.get(projectId);
  if (pending) return pending;
  try {
    const raw = localStorage.getItem(`${PREFIX}${projectId}`);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.length > 0);
  } catch {
    return [];
  }
}
