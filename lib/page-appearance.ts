/**
 * Page appearance API v1. IDs and semantic hooks are public theme contracts.
 * CSS is wrapped in a native @scope, not split on comma or rewritten as regex selectors.
 */
export const PAGE_APPEARANCE_TARGETS = [
  ["desktop", "桌面"], ["messages", "消息列表"], ["contacts", "联系人"], ["feeds", "动态"],
  ["me", "个人主页"], ["online", "线上聊天"], ["offline", "线下剧情"], ["chat-settings", "聊天信息"],
  ["side-stories", "番外（列表 / 创建 / 正文）"], ["mascot", "AI 助手"],
  ["settings", "系统设置"], ["characters", "角色管理"], ["resources", "资源管理"],
  ["diary", "手记"], ["music", "音乐"], ["calendar", "日历"], ["checkphone", "查手机"],
  ["shopping", "购物"], ["reading", "阅读"], ["realitybridge", "在场"], ["qa", "问答"],
  ["resource_hub", "资源集市"], ["xiaohongshu", "小红书"], ["story", "故事"],
  ["vnmode", "视觉小说"], ["mapmode", "地图"], ["dwelling", "筑境"], ["game", "游戏"],
  ["mixology", "独家特调"], ["appmarket", "应用市场"], ["interview_magazine", "访谈"], ["cocreate", "共创"],
  ["thought", "心声弹窗"], ["reasoning", "思考过程（入口 / 弹窗）"],
] as const;
export type AppearanceTarget = typeof PAGE_APPEARANCE_TARGETS[number][0];
export type AppearanceScheme = { id: string; name: string; css: string };
export type AppearanceLayer = { enabled: boolean; css: string; schemes: AppearanceScheme[] };
export type PageAppearance = { enabled: boolean; layers: Partial<Record<AppearanceTarget, AppearanceLayer>> };

export const emptyAppearanceLayer = (): AppearanceLayer => ({ enabled: false, css: "", schemes: [] });
export const emptyPageAppearance = (): PageAppearance => ({ enabled: true, layers: {} });
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const MAX_CSS = 2_000_000;

export function normalizePageAppearance(raw: unknown): PageAppearance {
  const source = record(raw);
  const layers = record(source.layers);
  const result = emptyPageAppearance();
  result.enabled = source.enabled !== false;
  for (const [id] of PAGE_APPEARANCE_TARGETS) {
    if (!Object.prototype.hasOwnProperty.call(layers, id)) continue;
    const layer = record(layers[id]);
    const seen = new Set<string>();
    const schemes: AppearanceScheme[] = [];
    if (Array.isArray(layer.schemes)) for (const value of layer.schemes) {
      const s = record(value);
      if (typeof s.id !== "string" || !s.id || seen.has(s.id) || typeof s.name !== "string" || !s.name.trim() || typeof s.css !== "string") continue;
      seen.add(s.id);
      schemes.push({ id: s.id, name: s.name.trim().slice(0, 100), css: s.css });
    }
    result.layers[id] = { enabled: layer.enabled === true, css: typeof layer.css === "string" ? layer.css : "", schemes };
  }
  return result;
}

// Global registrations (@import, @font-face, @keyframes, @property, @layer, etc.)
// are intentionally reserved for the global editor; they cannot be isolated by @scope.
const SCOPED_AT_RULES = new Set(["media", "supports", "container", "starting-style", "scope"]);
export function validatePageCSS(css: string): string | null {
  if (css.length > MAX_CSS) return "单个页面 CSS 不能超过 200 万字符。";
  const stack: string[] = [];
  let quote = "";
  let comment = false;
  for (let i = 0; i < css.length; i++) {
    const c = css[i], n = css[i + 1];
    if (comment) { if (c === "*" && n === "/") { comment = false; i++; } continue; }
    if (c === "\\") { if (!n) return "CSS 末尾有未完成的转义。"; i++; continue; }
    if (quote) { if (c === quote) quote = ""; else if (c === "\n" || c === "\r" || c === "\f") return "CSS 字符串未闭合。"; continue; }
    if (c === "/" && n === "*") { comment = true; i++; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === "@" && !stack.includes("(") && !stack.includes("[")) {
      const name = css.slice(i + 1).match(/^[a-zA-Z-]+/)?.[0] || "";
      if (!SCOPED_AT_RULES.has(name.toLowerCase()) || css[i + 1 + name.length] === "\\") {
        return "此页面不支持全局 @ 规则（如 @import、@font-face、@keyframes）；请在全局 CSS 中声明。";
      }
    }
    if (c === "{" || c === "(" || c === "[") stack.push(c);
    if (c === "}" || c === ")" || c === "]") {
      const expected = c === "}" ? "{" : c === ")" ? "(" : "[";
      if (stack.pop() !== expected) return "CSS 括号不匹配，请检查后再应用。";
    }
  }
  return stack.length || quote || comment ? "CSS 存在未闭合的括号、字符串或注释。" : null;
}
export function isAppearancePart(target: AppearanceTarget): boolean {
  return target === "thought" || target === "reasoning";
}
export function compilePageAppearance(value: PageAppearance | undefined): string {
  if (!value?.enabled) return "";
  const sections: string[] = [];
  for (const [id] of PAGE_APPEARANCE_TARGETS) {
    const layer = value.layers[id];
    if (!layer?.enabled || !layer.css.trim() || validatePageCSS(layer.css)) continue;
    const attr = isAppearancePart(id) ? "data-appearance-part" : "data-appearance-page";
    // Scope limit excludes nested page roots (including cached chat rooms).
    const limit = isAppearancePart(id) ? "" : ' to (:scope [data-appearance-page])';
    sections.push(`@scope ([${attr}="${id}"])${limit} {\n${layer.css}\n}`);
  }
  return sections.join("\n");
}
