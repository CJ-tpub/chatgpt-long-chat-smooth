# ChatGPT 网页长对话交互卡顿优化

[English](#english-chatgpt-web-long-chat-interaction-optimizer)

一个默认开启、无面板的 Tampermonkey 用户脚本，专门优化 **ChatGPT 网页版（chatgpt.com）的长对话 / 长会话交互卡顿**：解决输入迟钝、删除掉帧、菜单点击延迟和滚动卡顿。装好后不需要配置，也不会改变模型上下文或发送内容。

**这是浏览器端的 ChatGPT 网页优化**：只改善页面交互响应，不加速模型生成，也不修改对话内容；不是 API、桌面客户端或模型服务。

> **[🚀 篡改猴一键安装（GitHub 直链）](https://raw.githubusercontent.com/CJ-tpub/chatgpt-long-chat-smooth/main/chatgpt-long-chat-smooth.user.js)** ｜ [Greasy Fork 安装](https://greasyfork.org/zh-CN/scripts/601032)<br>
> 需先安装 [Tampermonkey](https://www.tampermonkey.net/)，点击直链会自动弹出安装界面，装完刷新 ChatGPT 页面即生效。

## 状态：普通长对话已由官方解决，含交互式回答的长会话仍然需要（2026-12 更新）

ChatGPT 网页版在 2026 年 11 月改为虚拟化渲染：只挂载视口附近的回合，离屏内容直接卸载，外层用固定高度占位。同一个长会话实测（不加载本脚本），参与渲染的元素从 1.6 万级降到约 2 千，输入时的样式重算从 500–600 ms 降到 100–180 ms。普通长对话的卡顿，官方已经从渲染层解决了。

但 2026-12 实测发现，**会话里只要有交互式回答**（滑杆、按钮、图表、测验等内嵌组件），网页每次按键都会把所有交互组件连同整条长回答重渲染一遍，虚拟化帮不上忙，打字、尤其是拼音输入会明显卡顿。这类长会话仍然需要本脚本：

| 场景 | 不装脚本 | 装脚本（0.6.16） | 建议 |
| --- | --- | --- | --- |
| 含超大交互式回答的长会话（10 个滑杆） | 拼音 12 字主线程 18.6 s；菜单弹出 p50 233 ms | 0.9 s；58 ms | **建议安装** |
| 20 题测验类长会话 | 拼音 12 字主线程 3.8 s | 1.0 s | **建议安装** |
| 旧版（非虚拟化）页面的长对话 | 每次输入都有上万个节点参与重排 | 旧回答收起、最新回答静态副本 | **建议安装** |
| 没有交互式回答的普通长对话（新版界面） | 已比较流畅 | 差别不大 | 可装可不装 |

- 脚本默认无感运行：没有面板，不改对话内容；0.6.16 起，跨轮滚动也回到无脚本水平。
- 如果你只用普通长对话，停用脚本不会明显变卡；只要会话里会出现滑杆、测验、图表这类交互式回答，建议保持开启。

*由 10 月 17 日发布的 DeepSeek V4.1 Flash-1017（deepseekv4.1flash-1017）完成优化；蓝色大肥鱼不只吃白饭了！*

脚本默认启用，不再要求会话达到某个节点数；出现完整回答后，会等它稳定再应用。旧回答收起只在确实很重的多回答会话里做，避免短对话被改得面目全非。

## 最近更新

**0.6.19** 全面消除输入框「`+`」菜单、回答底部「三个点」、某轮中间滚动及模态弹窗引发的全树样式重算，按需挂卸滚轮锁并优化重型交互回答（DIL）滑块连续拖拽：屏蔽 ChatGPT 无用 1px 不可见阅读锚点属性（`data-thread-reading*`），并以零 JS 状态机的静态 CSS 隔离离屏虚拟化大回合，同时让后台刷新在点击期间让路（实测 `6acc48b2` 某轮中间滚轮卡顿 `1,491 → 0 ms`，回答底部「三个点」提速 `2×–2.5×`）；在安全白名单下虚拟化普通 `DIV[hidden=""]` 并将弹层内嵌多色图标 `svg[data-icon-p3] > style` 去重提升至 `<head>`（`+` 菜单样式重算下降 `80%–93%`，连续开关达 `8.4–11.7 次/秒`）；重定向 Radix 尾部焦点守卫并虚拟化 `body` 模态锁（空闲态零常驻非 passive 滚轮/触摸监听，模态弹窗提速 `3×–4.5×`）；对 ≥ 800 节点的重型 DIL 滑块按需合并高频 `pointermove`（83Hz 拖拽主线程耗时下降 `43%–50%`，慢拖与松手终值 100% 精确）。

**0.6.18** 修复反复点击菜单（左侧加号、账号头像、模型/思考强度）关闭卡顿、反应不跟手的问题，并降低虚拟化页面的滚动与输入叠加开销：将 `document.body` 上动态弹层与辅助节点重定向到末尾固定 `display:contents` 容器内增删（实测模型菜单关闭延迟 164–224 ms → 17–21 ms、样式重算 154–212 ms → 8–12 ms），在原生虚拟化页面自动旁路无收益的观察器抑制与 `content-visibility` 观察器，并为 `0.6.17` 的 `markDilSnapshots()` 增加增量缓存。

**0.6.17** 修复部分虚拟化长对话在末尾反复跳动的问题。交互回答在拼音组字期间重复收到空状态时，脚本会复用同一订阅的空值，减少选中文字并点击“询问 ChatGPT”后继续打字的卡顿。

**0.6.16：修复多轮对话之间滚动的额外卡顿**——新版页面的虚拟列表已经卸载屏幕外回合，旧的 content-visibility 层却还在给已挂载的较早回答打标记，滚动时反复重算样式。0.6.16 让原生虚拟列表里的回答不再打标记：超大交互式回答会话的滚动卡顿总量 476.5 → 298.5 ms（无脚本 344.5 ms），样式重算 244.5 → 66.5 ms。

**0.6.15（随 0.6.16 一起发布）：根治交互式回答会话里的逐字卡顿**——网页每次按键都会重新发布一组「数据没变、只有函数换新」的快照，交互组件因此整条回答重渲染。脚本在 React 取快照的入口只消除这一种假变化，不替换、不遮挡输入框；拼音输入主线程耗时 −74%～−95%。

0.6.14：撤回轻量输入层——0.6.11–0.6.13 的输入框替换会破坏原生交互，已完全撤回，恢复 0.6.10 的稳定行为。

0.6.13：轻量输入默认关闭 + 定位修复——修正空输入框时的细条；需要时用 `localStorage['cgpt-lcl:v1:lite-composer']='1'` 开启。

0.6.12：轻量输入加固——@、富文本粘贴、附件/模型菜单、格式化快捷键、空文本 Esc 自动交还原输入框；打字仍走轻量层。

0.6.11：超大交互式回答挂载时，用轻量输入层接管打字，Enter 发送时再同步回原输入框；实测 10 字符 Task 1008→152 ms。**

0.6.10：状态说明版，不改代码。

0.6.9：适配新版虚拟化结构，只在真正回到底部时建立最新回答副本，滚上去立即恢复原文；副本不再携带重复的消息 ID，单击副本正文即可切回原文。

完整记录见 [CHANGELOG.md](CHANGELOG.md)；安装用户也可以看 [Greasy Fork 版本历史](https://greasyfork.org/zh-CN/scripts/601032/versions)。

## 它解决什么问题

ChatGPT 聊得越久，页面里的回答越多，下面这些操作会越来越慢：

- 在输入框里打字、删除文字，尤其是中文输入法组合输入时，光标和文字有明显延迟。
- 打开/关闭附件菜单、模型菜单等按钮时，要等一下才响应。
- 从长对话底部向上滚，或者滚回底部露出“ChatGPT 可能会出错”时掉帧。

这不是网络慢，也不是模型回复慢，而是浏览器在反复重排已经很多的消息。脚本的目标是让这些**交互**更顺滑，而不是加速模型。

## 原理（尽量说人话）

ChatGPT 每次输入或点击，都会触发它自己的布局读取和样式失效，让整段回答反复参与样式计算。脚本做了三件事：

1. **旧回答按需收起来**：只在确实很重的多回答会话中，把较早的助手回答在原位置收起，只留一个等高的占位；滚到附近再自动展开，位置和滚动高度不乱。
2. **最新回答用静态副本**：把最新一条已完成的回答做成静态副本，原节点隐藏；副本里的块级内容只渲染看得见的部分。回答里真的带输入框/下拉框时保留原节点、不建立副本；只带引用角标时仍建立副本，点击引用会先恢复原节点再转发点击。
3. **减少观察器风暴**：合并页面里反复触发的文档级 MutationObserver/ResizeObserver，跳过没有语义变化的重复属性写入。

脚本不拦截 React 事件，不改输入框，不改模型上下文，也不向外部发送数据。

## 优化前后：数据对比

同一台机器、同一个约 2.2 万 DOM 元素的长对话、同一组输入/菜单/滚动操作；数字是受管 Chromium 上的抽测，单位毫秒，越低越好。

![ChatGPT 长对话优化前后交互耗时对比](assets/performance-zh.svg)

| 指标 | 原始 | 优化后 |
| --- | --- | --- |
| 输入 p95 | 376 ms | 160 ms（约 -57%） |
| 菜单点击 p95 | 696 ms | 176 ms（约 -75%） |
| 近底部滚动长任务合计 | 约 1900 ms | 136 ms（约 -93%） |
| 输入/菜单长任务合计 | 7.4～8.0 s | 0.74～1.6 s |

补充说明：

- 首次自动展开一条旧回答，可能出现约 0.35 秒的一次性布局；这是恢复几千个节点的正常成本，不是持续卡顿。
- 真实体验会受浏览器、扩展、CPU 和 ChatGPT 前端版本影响；如果你装了翻译类或其他 ChatGPT 脚本，结果可能不同。
- 这些数字是交互耗时，不是模型回复速度，也不是正式 INP 指标。

## 安装使用

1. 确保浏览器已安装 [Tampermonkey](https://www.tampermonkey.net/)。
2. **[点击这里一键安装用户脚本](https://raw.githubusercontent.com/CJ-tpub/chatgpt-long-chat-smooth/main/chatgpt-long-chat-smooth.user.js)**；也可以在仓库里复制 chatgpt-long-chat-smooth.user.js，手动新建脚本并保存。
   也可以从 [Greasy Fork 安装](https://greasyfork.org/zh-CN/scripts/601032)。GitHub 与 Greasy Fork 是同一个脚本的两个入口，任选其一；反馈可发到 [Greasy Fork 反馈页](https://greasyfork.org/zh-CN/scripts/601032/feedback) 或 [GitHub Issues](https://github.com/CJ-tpub/chatgpt-long-chat-smooth/issues)。
3. 刷新一个 ChatGPT 网页长对话页面即可生效；脚本静默运行，没有常驻面板，也不需要配置。
4. 要停用，在 Tampermonkey 中关闭脚本并刷新页面。

## 兼容与限制

- 正式版没有常驻面板、菜单或关闭按钮；要停用直接在 Tampermonkey 禁用脚本。
- 只在 https://chatgpt.com/* 的对话页启用；首页或没有助手回答的页面不会修改。短对话也会为最新回答建立静态副本，但不会收起旧回答。
- 最新回答是静态副本；如果某条内联控件依赖 React 内部状态，桥接可能失败，停用脚本并刷新即可恢复。
- 最新回答包含输入框、下拉框或可编辑区域时，脚本会保留原回答、不建立静态副本（这类控件复制后无法输入）；只带引用角标 `span[role="button"]` 的回答仍使用副本，引用弹层通过「先恢复原节点再转发点击」正常工作。
- 回答正在流式生成、重新生成时，脚本会先显示原节点，稳定后再应用；生成过程中看到原始回答是预期行为。
- ChatGPT 前端结构改版可能导致脚本无法识别；只有轻量显示连续初始化失败、退避重试仍未恢复时，右下角才会出现临时提示，页面保持原样。
- 0.6.15 的拼音卡顿修复通过 React DevTools 的标准接入点工作，与 React DevTools 扩展兼容。若脚本注入晚于页面初始化（通常是刚安装、尚未刷新），本次不生效，刷新即可。
- 跨轮滚动时仍可能有的卡顿来自 ChatGPT 自身：交互式回答移出、移回渲染窗口时，官方会销毁并重建组件、整棵重渲染（每次 150–200 ms）。绕开它需要伪造页面内部协议，脚本不做。
- 0.6.18 已通过动态弹层容器隔离解决「关闭菜单时触发整页样式重算」的问题；菜单定位与层级保持与原生一致。

## 隐私

脚本不发起网络请求，不上传任何数据；所有收起/恢复和布局处理只发生在当前页面内存中，不收集对话正文、按键内容、消息 ID 或会话 URL。

## 适用场景与关键词

适合：ChatGPT 长对话卡顿、长会话输入延迟、含交互式回答（滑杆、测验、图表）的会话拼音输入卡顿、菜单点击不跟手、长对话滚动掉帧，以及希望脚本默认开启、无感运行的用户。

<details>
<summary>搜索关键词 / Keywords</summary>

ChatGPT 网页长对话交互卡顿优化、ChatGPT 网页卡顿优化、ChatGPT 长对话交互卡顿优化、ChatGPT 长会话交互卡顿优化、长对话卡顿、长会话卡顿、长对话输入延迟、长会话点击卡顿、长会话滚动卡顿、ChatGPT 网页流畅、长对话顺滑、长会话优化、Tampermonkey 性能脚本、userscript、ChatGPT smooth、ChatGPT web performance、smoother interactions、long ChatGPT conversation lag、long chat interaction performance、smoother long conversations、content-visibility。

</details>

## License

PolyForm Noncommercial 1.0.0，见 LICENSE。允许个人和非商业使用、修改、分发；禁止商业用途。

如需商业授权，请通过 [Issues](https://github.com/CJ-tpub/chatgpt-long-chat-smooth/issues) 联系维护者。

---

## English: ChatGPT Web Long Chat Interaction Optimizer

A default-on, no-panel Tampermonkey userscript for **long conversations on the ChatGPT web app (chatgpt.com)**. It makes typing, deleting, menu clicks and scrolling feel smoother. No setup, no model or context changes.

This is a **browser-side optimization for the ChatGPT web app**: it improves interaction responsiveness only. It does not speed up model generation, change the conversation, or work with the API or a desktop client.

> **[🚀 One-Click Install for Tampermonkey (GitHub Direct)](https://raw.githubusercontent.com/CJ-tpub/chatgpt-long-chat-smooth/main/chatgpt-long-chat-smooth.user.js)** | [Install from Greasy Fork](https://greasyfork.org/zh-CN/scripts/601032)<br>
> Requires [Tampermonkey](https://www.tampermonkey.net/). Clicking the direct link opens the install prompt automatically; refresh ChatGPT after installing.

*Optimized with DeepSeek V4.1 Flash-1017, released on October 17. The big blue fish is no longer just eating plain rice!*

### Status (December 2026): solved natively for plain long chats, still needed for chats with interactive answers

ChatGPT web moved to virtualized rendering in November 2026: only turns near the viewport are mounted; off-screen turns are unmounted and replaced with fixed-height spacers. On the same long conversation without the script, rendered elements dropped from ~16k to ~2k, and style recalculation during typing from 500–600 ms to 100–180 ms. Lag in plain long chats has been fixed natively.

However, measurements in December 2026 show that **as soon as a conversation contains interactive answers** (sliders, buttons, charts, quizzes and other embedded widgets), the page re-renders every widget together with the whole long answer on each keystroke. Virtualization does not help here, and typing, especially with an IME such as Pinyin, lags badly. These conversations still need the script:

| Scenario | Without script | With script (0.6.16) | Recommendation |
| --- | --- | --- | --- |
| Long chat with a very large interactive answer (10 sliders) | 12 Pinyin chars: 18.6 s main thread; menu open p50 233 ms | 0.9 s; 58 ms | **Install** |
| 20-question quiz conversation | 12 Pinyin chars: 3.8 s main thread | 1.0 s | **Install** |
| Long chats on the old (non-virtualized) UI | Tens of thousands of nodes re-laid out on every keystroke | Older answers parked, latest answer as a static twin | **Install** |
| Plain long chats without interactive answers (new UI) | Already fairly smooth | Little difference | Optional |

- The script stays invisible: no panel, no content changes. Since 0.6.16, scrolling across turns also matches the no-script baseline.
- If you only use plain long chats, disabling the script will not make things noticeably slower; if your conversations include sliders, quizzes or charts, keep it enabled.

The script is on by default and no longer waits for a conversation to reach a certain node count. Once a complete answer appears, it waits for the answer to stabilize before applying. Older answers are parked only in genuinely heavy multi-answer threads, so short chats are left mostly intact.

### What's new

**0.6.19** Eliminates full-tree style recalculations across the composer `+` menu, turn action ("...") menus, mid-turn scrolling, and Radix modals, switches scroll-lock listeners to on-demand, and coalesces heavy DIL slider drags: blocks ChatGPT's invisible 1px reading-anchor attributes (`data-thread-reading*`), isolates off-screen `[data-virtualized-turn]` blocks via zero-JS static CSS, and pauses background display refreshes during clicks (cutting mid-turn scroll jank from `1,491 ms` to `0 ms` and speeding up turn `"..."` menus by `2×–2.5×`); virtualizes safe `DIV[hidden=""]` toggles and hoists portal `svg[data-icon-p3] > style` sheets (cutting `+` recalc by `80%–93%` to `8.4–11.7 clicks/s`); isolates modal locks and focus guards with zero idle non-passive wheel listeners (`3×–4.5×` faster modals); and coalesces heavy (`>= 800` nodes) DIL slider drags on both thumb and track (`43%–50%` lower `TaskDuration` with exact final values).

**0.6.18** Fixes sluggish menu closing and repeated open/close interactions (plus button, account menu, model/thinking effort) and trims overhead on virtualized threads: isolates dynamic body-level overlays inside a trailing `display:contents` host (cutting model-menu close latency from 164–224 ms to 17–21 ms and style recalc from 154–212 ms to 8–12 ms in managed Edge benchmarks), bypasses redundant observer damping and `content-visibility` observers on natively virtualized pages, and caches scanned DIL hosts.

**0.6.17** Fixes repeated jumps at the bottom of some virtualized conversations. Reusing unchanged empty snapshots for interactive answers reduces lag during Chinese IME composition, including after selecting text and choosing Ask ChatGPT.

- **0.6.16**: scrolling up and down across turns is no longer jankier than without the script. On the new virtualized UI, the old content-visibility layer kept tagging already-mounted older answers, so every scroll step re-styled whole answers. Answers inside the native virtual list are no longer tagged: scroll jank on a large interactive conversation dropped from 476.5 ms to 298.5 ms (no script: 344.5 ms), style recalculation from 244.5 ms to 66.5 ms.
- **0.6.15** (shipped together with 0.6.16): fixes per-keystroke lag in conversations with interactive answers. The page republished a snapshot on every keystroke in which only function identities changed; the script neutralizes exactly that fake change at React's snapshot entry point, without replacing or covering the input box. Pinyin typing main-thread time −74% to −95%.

Full changelog: [CHANGELOG.md](CHANGELOG.md). Per-version notes are also listed on [Greasy Fork](https://greasyfork.org/zh-CN/scripts/601032/versions).

### What it fixes

- **Typing and deleting lag**: noticeable delays when typing (especially with an IME) or deleting text in a long thread.
- **Menu response delay**: attachment or model menus take a moment to respond.
- **Scroll jank**: frame drops when scrolling up from the bottom or revealing the “ChatGPT can make mistakes” footer.

This is caused by the browser repeatedly recalculating layout across thousands of DOM nodes, not by network latency or model speed. The script optimizes **interaction responsiveness**, not model generation speed.

### How it works

1. **Park older answers only when needed**: in heavy multi-answer threads, older assistant turns are hidden with an equal-height placeholder and restored near the viewport, so page height and scroll position stay stable.
2. **Use a static twin for the latest answer**: the newest completed turn is copied into a static node; the original is hidden and only visible blocks are rendered. If the answer contains inline citations, buttons, or input controls, the original node is kept instead, preserving React popovers and handlers.
3. **Calm observer storms**: document-level MutationObserver/ResizeObserver callbacks are coalesced, and same-value attribute writes are skipped.

It does not intercept React events, change the composer, alter model context, or send data anywhere.

### Before / after

Same machine, same long conversation with about 22k DOM nodes, same typing/menu/scroll actions. Managed Chromium sample; milliseconds, lower is better.

![ChatGPT long chat interaction latency before and after](assets/performance-en.svg)

| Metric | Before | After |
| --- | --- | --- |
| Input p95 | 376 ms | 160 ms (about -57%) |
| Menu click p95 | 696 ms | 176 ms (about -75%) |
| Near-bottom scroll long tasks | about 1900 ms | 136 ms (about -93%) |
| Input/menu long tasks | 7.4–8.0 s | 0.74–1.6 s |

Notes:

- The first automatic restore of an old answer can cost about 0.35 s of one-time layout; that is the cost of putting thousands of nodes back, not continuous jank.
- Real results vary with browser, extensions, CPU and the ChatGPT frontend version.
- These are interaction timings, not model response speed or official INP.

### Install

1. Install [Tampermonkey](https://www.tampermonkey.net/).
2. **[Install the userscript with one click](https://raw.githubusercontent.com/CJ-tpub/chatgpt-long-chat-smooth/main/chatgpt-long-chat-smooth.user.js)**, or copy chatgpt-long-chat-smooth.user.js into a new Tampermonkey script.
   You can also install from [Greasy Fork](https://greasyfork.org/zh-CN/scripts/601032). GitHub and Greasy Fork are two entry points for the same script; pick one. Feedback: [Greasy Fork](https://greasyfork.org/zh-CN/scripts/601032/feedback) or [GitHub Issues](https://github.com/CJ-tpub/chatgpt-long-chat-smooth/issues).
3. Refresh a long ChatGPT web conversation. The script runs silently: no panel, no configuration.
4. To stop, disable it in Tampermonkey and refresh the page.

### Limits

- No persistent panel, menu or close button; disable the script in Tampermonkey to stop it.
- Only activates on conversation pages on https://chatgpt.com/*; home and no-answer pages are untouched. Short chats still get a static twin for the latest answer, but older answers are not parked.
- The latest answer is a static snapshot. If an inline control depends on React state, the click bridge may fail; disable the script and refresh to recover.
- When the latest answer contains inputs, selects or editable regions, the script keeps the original answer and does not build a twin (those controls cannot work inside a copy). Answers that only contain citation chips (`span[role="button"]`) still use the twin; citation popovers work by restoring the original node before forwarding the click.
- Streaming or regenerating answers temporarily show the original node; this is expected.
- A ChatGPT frontend change may make the structure unrecognized; a temporary notice appears only after repeated real initialization failures and retries, and the page is left untouched.
- The 0.6.15 typing fix hooks in through React DevTools' standard entry point and stays compatible with the React DevTools extension. If the script is injected after the page initializes (usually right after installing, before a refresh), it is inactive until you refresh.
- Remaining jank while scrolling across turns comes from ChatGPT itself: interactive answers are destroyed and rebuilt (150–200 ms each) when they leave and re-enter the render window. Working around it would mean faking the page's internal protocol, which the script does not do.
- As of 0.6.18, full-page style recalculation when closing menus is resolved by isolating dynamic body-level overlays inside a trailing `display:contents` host, keeping menu positioning and stacking unchanged.

### Privacy

No network requests. No analytics or uploads. All parking/restoring and layout work stays in page memory. The script does not collect conversation text, key presses, message IDs or chat URLs.

### Keywords

ChatGPT long conversation interaction lag, ChatGPT long chat performance, smoother long conversations, ChatGPT input latency, ChatGPT click lag, ChatGPT scroll jank, Tampermonkey userscript, long conversation optimization, smooth interactions.

### License

PolyForm Noncommercial 1.0.0. See LICENSE for the full terms. Personal and noncommercial use, modification and distribution are allowed; commercial use is prohibited.

For commercial licensing, please contact the maintainer via [Issues](https://github.com/CJ-tpub/chatgpt-long-chat-smooth/issues).
