import { hydrateKvDb, isKvHydrated, kvCompareAndSet, kvGet } from "./kv-db";
import { validateCustomThoughtSchemes, type ThoughtScheme } from "./thought-schemes";

export const THOUGHT_SCHEMES_KEY = "ai_phone_thought_schemes_v1";
export type ThoughtSchemeSnapshot = { raw: string | null; schemes: ThoughtScheme[] };

export async function loadThoughtSchemes(): Promise<ThoughtSchemeSnapshot> {
  await hydrateKvDb();
  if (!isKvHydrated()) throw new Error("无法读取本地数据，请重试");
  const raw = kvGet(THOUGHT_SCHEMES_KEY);
  if (raw === null) return { raw, schemes: [] };
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || !("version" in parsed) || parsed.version !== 1 || !("schemes" in parsed)) throw new Error("心声方案库版本不受支持，请先备份数据");
  return { raw, schemes: validateCustomThoughtSchemes(parsed.schemes) };
}

export async function saveThoughtSchemes(expected: string | null, schemes: ThoughtScheme[]): Promise<ThoughtSchemeSnapshot> {
  const checked = validateCustomThoughtSchemes(schemes);
  const raw = JSON.stringify({ version: 1, schemes: checked });
  if (!await kvCompareAndSet(THOUGHT_SCHEMES_KEY, expected, raw)) throw new Error("方案库已被其他页面修改。请退出并重新进入，避免覆盖新数据。");
  return { raw, schemes: checked };
}
