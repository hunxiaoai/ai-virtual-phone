# 分页面美化 CSS API v1

入口：外观 → 分页面美化。启用后只注入该目标的 CSS；关闭开关保留 CSS 和方案，以便恢复。保留原有全局 CSS、聊天应用 CSS、单会话 CSS，按浏览器正常层叠优先级处理。独立主题包会备份页面 CSS、开关和方案。

## 公共定位接口
- `[data-appearance-page="desktop"]`：桌面。
- `messages` / `contacts` / `feeds` / `me`：聊天导航各页。
- `online` / `offline`：线上聊天 / 线下剧情，根节点 `data-appearance-mode="private|group|spectator"`。
- `chat-settings`：聊天信息（独立 portal）。
- `side-stories`：番外及其底部导航；内部 `.side-story-panel[data-appearance-mode="list|create|online|offline"]`。
- `mascot`：AI 助手。
- 内置应用使用应用 ID，名单由 `PAGE_APPEARANCE_TARGETS` 维护；新增应用可注册稳定 ID。
- `[data-appearance-part="thought"]`：心声弹窗遮罩与内部。
- `[data-appearance-part="reasoning"]`：思考过程入口与底部弹窗。两者同一组件样式目标。
- 外观编辑器不在分页面美化目标内，便于恢复。

## 稳定组件选择器
| 区域 | 选择器 |
| --- | --- |
| 通用 | `[data-ui="header"]`、`[data-ui="card"]`、`.ui-btn`、`.ui-textarea`（以实际页面存在的节点为准） |
| 桌面 | `.phone-wallpaper`、`.phone-status-bar`、`.dock`、`.page-controls` |
| 聊天主页 | `.chat-main-content`、`.chat-tab-bar` |
| 线上 | `.chat-header`、`.chat-input-bar`、`.chat-msg-avatar`、`.chat-bubble-role-user`、`.chat-bubble-role-assistant` |
| 线下 | `.chat-offline-turn`、`.chat-offline-entry[data-role="user"]`、`.chat-offline-entry[data-role="assistant"]`、`.chat-offline-text`、`.chat-offline-summary-fold`、`.chat-offline-summary-content` |
| 番外 | `.side-story-panel`、`.side-story-header`、`.side-story-content`、`.side-story-premise`、`.side-story-user`、`.side-story-assistant`、`.side-story-composer`、`.side-story-create`、`.side-story-list`、`.side-story-list-item` |
| 心声 | `.chat-thought-popover`、`.chat-thought-popover-header`、`.chat-thought-popover-body`、`.chat-thought-card`、`.chat-thought-close` |
| 思考过程 | `:scope.chat-reasoning-trigger`、`.chat-reasoning-trigger-text`、`.chat-reasoning-sheet`、`.chat-reasoning-sheet-body` |

## CSS 写法
页面编辑器使用浏览器原生 `@scope`，不需要再自己添加页面外层前缀。根元素使用 `:scope`，不是文档的 `:root`。例如在线下页：
```css
:scope { --c-card: #f8f5f0; }
.chat-offline-text { font-size: 15px; line-height: 1.9; }
:scope[data-appearance-mode="spectator"] .chat-offline-entry { border-radius: 18px; }
@media (max-width: 480px) {
  .chat-offline-paragraph { letter-spacing: .03em; }
}
```
支持 CSS 变量、选择器组合、伪类/伪元素、嵌套、图片 URL、媒体查询和容器查询（取决于浏览器）。字体、动画、层等全局注册（@font-face、@keyframes、@import、@layer、@property 等）仍写在全局 CSS，再在页面 CSS 引用。其他应用原有类名可以使用，但不全部视作稳定接口。iframe 内部内容需要该应用自己的接口，不会被外层 CSS 直接改写。页面 CSS 不是安全沙箱，任意 CSS 仍可覆盖布局；只使用可信的主题。
 
## 恢复与兼容
每个页面的开关关闭时保留方案；「恢复默认」清除当前页应用 CSS，不删除保存方案。总开关暂停所有分页面美化，不影响旧 CSS。若页面操作被遮挡，在网站网址追加 `?appearance=off`（有查询参数改用 `&appearance=off`）可暂停新样式，进入外观后关闭出问题的目标。移除参数后重新加载恢复。老浏览器没有 @scope 支持时不会应用新页面 CSS。
