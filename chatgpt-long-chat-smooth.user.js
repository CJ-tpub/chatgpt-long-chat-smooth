// ==UserScript==
// @name         ChatGPT 网页长对话交互卡顿优化
// @name:en      ChatGPT Web Long Chat Interaction Optimizer
// @namespace    https://github.com/CJ-tpub/chatgpt-long-chat-smooth
// @version      0.6.19
// @description  优化 ChatGPT 网页长对话/长会话的输入、点击和滚动交互，减少卡顿，让操作更顺滑。
// @description:en Optimize typing, clicking and scrolling interactions in long ChatGPT web conversations by reducing lag.
// @homepageURL  https://github.com/CJ-tpub/chatgpt-long-chat-smooth
// @supportURL   https://github.com/CJ-tpub/chatgpt-long-chat-smooth/issues
// @downloadURL  https://raw.githubusercontent.com/CJ-tpub/chatgpt-long-chat-smooth/main/chatgpt-long-chat-smooth.user.js
// @updateURL    https://raw.githubusercontent.com/CJ-tpub/chatgpt-long-chat-smooth/main/chatgpt-long-chat-smooth.user.js
// @license      PolyForm-Noncommercial-1.0.0
// @match        https://chatgpt.com/*
// @run-at       document-start
// @noframes
// @grant        none
// ==/UserScript==

// @ts-check
'use strict';

{
    const topWindow = window.top === window.self;
    const instanceKey = '__cgptLongChatLiteInstance';
    if (topWindow && !Object.prototype.hasOwnProperty.call(window, instanceKey)) {
        // 防止重复加载时叠加多个全局观察器代理和状态集合。
        Object.defineProperty(window, instanceKey, {configurable: false, value: true});
        const version = '0.6.19';
        const panelId = 'cgpt-long-chat-lite-panel';
        const noticeId = 'cgpt-long-chat-lite-notice';
        const feedbackHostId = 'cgpt-long-chat-lite-feedback';
        const portalHostId = 'cgpt-lcl-portal-host';
        const peShieldId = 'cgpt-lcl-pe-shield';
        const hoistedSvgStyleId = 'cgpt-lcl-hoisted-svg-styles';
        const feedbackStorageKey = 'cgpt-lcl:v1:feedback';
        const feedbackLinks = {
            greasyfork: 'https://greasyfork.org/zh-CN/scripts/601032/feedback',
            github: 'https://github.com/CJ-tpub/chatgpt-long-chat-smooth/issues'
        };
        // 提示层规则：安装满 3 个自然日、累计可见使用 30 分钟、打开过 3 次页面；
        // 未勾选「不再弹出」时 30 天后才允许再提示一次。
        const feedbackRules = {
            minDays: 3,
            minActiveMs: 30 * 60 * 1000,
            minOpens: 3,
            cooldownMs: 30 * 24 * 60 * 60 * 1000,
            tickMs: 30000,
            persistMs: 5 * 60 * 1000,
            checkDelayMs: 8000,
            duplicateWindowMs: 10000
        };
        const testUiEnabled = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
        const testDisplayQuery = new URLSearchParams(location.search);
        const testDisplayDisabled = testUiEnabled && testDisplayQuery.has('cgpt-lcl-no-display');
        const testDisplayEnabled = testUiEnabled && testDisplayQuery.has('display-test');
        const feedbackTestEnabled = testUiEnabled && testDisplayQuery.has('feedback-test');
        const feedbackForceTest = feedbackTestEnabled && testDisplayQuery.has('feedback-force');
        const marker = 'cgpt-long-chat-lite-history';
        const heightProperty = '--cgpt-long-chat-lite-height';
        const messageSelector = '[data-chatgpt-search-unit-key], [data-chatgpt-search-message-ids],'
            + ' [data-message-author-role], [data-testid^="conversation-turn-"]';
        const recentCount = 4;
        const layerStorageKey = 'cgpt-lcl:v3:layers';

        /** @typedef {{damper: boolean, composer: boolean, contentVisibility: boolean, display: boolean, snapshot: boolean}} LayerState */
        /** @type {LayerState} */
        const layers = readLayerState();
        let totalEnabled = true;
        let recording = false;
        let reportText = '';
        let reportEnabled = false;
        let reportFocusEnabled = false;
        let reportLayers = {damper: false, composer: false, contentVisibility: false};

        // 在页面脚本初始化前捕获原生构造器；L1 关闭时恢复。
        const NativeMutationObserver = window.MutationObserver;
        const NativeResizeObserver = window.ResizeObserver;
        const NativeSetAttribute = Element.prototype.setAttribute;
        const NativeSetAttributeNS = Element.prototype.setAttributeNS;
        const NativeRemoveAttribute = Element.prototype.removeAttribute;
        const NativeGetAttribute = Element.prototype.getAttribute;
        const NativeHasAttribute = Element.prototype.hasAttribute;
        /** @type {Set<any>} */
        const observerStates = new Set();
        let damperInstalled = false;
        let attributeGuardInstalled = false;
        let attributeWritesSkipped = 0;
        let bodyModalLockInstalled = false;
        let bodyPeLocked = false;
        let virtualBodyPe = '';
        /** @type {string | null} */
        let virtualBodyScrollLock = null;
        let scrollLockListenersAttached = false;
        /** @type {() => void} */
        let syncScrollLockListeners = () => {};
        /** @type {() => void} */
        let syncModalPeShield = () => {};
        /** @param {string | null} nextValue */
        const setVirtualBodyScrollLock = (nextValue) => {
            virtualBodyScrollLock = nextValue;
            syncScrollLockListeners();
        };
        // 虚拟化普通 DIV 的 hidden="" 属性写入（2026-12 实测根因）：
        // ChatGPT 全站样式表含 :has(...:not([hidden] *)) 选择器，每次点输入框「+」切换一个空 <div hidden>
        // 都会迫使 Blink 扫描 3,500+ 节点重算样式（~130–210ms）。对不命中有语义 :not([hidden]) 规则的
        // 已连接普通 DIV 改用 inline display:none !important 并同步 get/hasAttribute 与 el.hidden，
        // 视觉和脚本读值完全等价，避免整树 :has() 失效扫描。
        /** @type {WeakMap<HTMLElement, {display: string, priority: string, hadStyle: boolean}>} */
        const virtualHiddenMap = new WeakMap();
        /** @type {Set<HTMLElement>} */
        const virtualHiddenSet = new Set();

        /** @param {Element} element @param {string} value @returns {element is HTMLDivElement} */
        const canVirtualizeHidden = (element, value) => {
            if (!bodyModalLockInstalled || !totalEnabled || value !== '') return false;
            if (!(element instanceof HTMLDivElement) || !element.isConnected) return false;
            const id = element.id;
            if (id && (id === panelId || id === noticeId || id === feedbackHostId || id === portalHostId || id === peShieldId)) {
                return false;
            }
            // 放行样式表中确实依赖 :not([hidden]) / :not([hidden] *) 语义的容器与子树。
            if (element.closest('.lJOwIEGP, [data-composer-trailing-controls]')) return false;
            if (element.firstElementChild !== null
                && element.querySelector('[data-dashboard-table-expanded], [data-composer-navigation-target="reasoning"]')) {
                return false;
            }
            return true;
        };

        /** @param {HTMLDivElement} element */
        const applyVirtualHidden = (element) => {
            if (virtualHiddenMap.has(element)) return;
            if (virtualHiddenSet.size >= 8) {
                for (const item of virtualHiddenSet) {
                    if (!item.isConnected) {
                        virtualHiddenSet.delete(item);
                        virtualHiddenMap.delete(item);
                    }
                }
            }
            const hadStyle = NativeHasAttribute.call(element, 'style');
            virtualHiddenMap.set(element, {
                display: element.style.getPropertyValue('display'),
                priority: element.style.getPropertyPriority('display'),
                hadStyle
            });
            virtualHiddenSet.add(element);
            element.style.setProperty('display', 'none', 'important');
        };

        /** @param {HTMLElement} element @param {boolean} restoreNativeHidden */
        const releaseVirtualHidden = (element, restoreNativeHidden) => {
            const prev = virtualHiddenMap.get(element);
            if (!prev) return false;
            virtualHiddenMap.delete(element);
            virtualHiddenSet.delete(element);
            if (prev.display) element.style.setProperty('display', prev.display, prev.priority);
            else {
                element.style.removeProperty('display');
                if (!prev.hadStyle && NativeGetAttribute.call(element, 'style') === '') {
                    NativeRemoveAttribute.call(element, 'style');
                }
            }
            if (restoreNativeHidden && element.isConnected) NativeSetAttribute.call(element, 'hidden', '');
            return true;
        };

        const restoreAllVirtualHidden = () => {
            if (!virtualHiddenSet.size) return;
            for (const element of Array.from(virtualHiddenSet)) {
                releaseVirtualHidden(element, true);
            }
        };

        // 清理并屏蔽 ChatGPT 实验性阅读锚点属性（2026-12 实测根因）：
        // 网页在某轮中间滚动或点击「三个点」时反复增删 data-thread-reading-passage / data-thread-reading，
        // 触发 .l_FOQD8M:has([data-thread-reading-passage])::after（1px 不可见占位伪元素）引发 305–422ms 全树重算。
        // 屏蔽后回退浏览器原生 overflow-anchor，零可见功能损失，某轮中间滚动卡顿由 ~1000ms 降至接近 0ms。
        /** @param {string} name @returns {boolean} */
        const isThreadReadingAttr = (name) => name === 'data-thread-reading-passage'
            || name === 'data-thread-reading'
            || name === 'data-thread-native-reading-passage';

        const stripExistingThreadReadingAttrs = () => {
            if (!totalEnabled) return;
            for (const el of document.querySelectorAll('[data-thread-native-reading-passage], [data-thread-reading-passage], [data-thread-reading]')) {
                NativeRemoveAttribute.call(el, 'data-thread-native-reading-passage');
                NativeRemoveAttribute.call(el, 'data-thread-reading-passage');
                NativeRemoveAttribute.call(el, 'data-thread-reading');
            }
        };

        // 统一属性写入入口：按属性名 O(1) 快速短路，避免常规写入读取 document.body。
        /** @this {Element} @param {string} name @param {string} value */
        const unifiedSetAttribute = function (name, value) {
            if (name === 'hidden') {
                if (bodyModalLockInstalled && totalEnabled) {
                    const strValue = String(value);
                    if (strValue === '') {
                        if (virtualHiddenSet.size > 0 && virtualHiddenMap.has(/** @type {HTMLElement} */ (this))) return;
                        if (NativeHasAttribute.call(this, name) && NativeGetAttribute.call(this, name) === '') return;
                        if (canVirtualizeHidden(this, strValue)) {
                            applyVirtualHidden(this);
                            return;
                        }
                    } else if (virtualHiddenSet.size > 0 && virtualHiddenMap.has(/** @type {HTMLElement} */ (this))) {
                        releaseVirtualHidden(/** @type {HTMLElement} */ (this), false);
                    }
                }
            } else if (name === 'data-scroll-locked') {
                if (bodyModalLockInstalled && totalEnabled && this === document.body) {
                    setVirtualBodyScrollLock(String(value));
                    return;
                }
            } else if (name === 'data-dil-message-id') {
                // 原生虚拟化页面停用 L1 观察器延迟合并后，仍保留同值属性跳过守卫。
                if ((attributeGuardInstalled || (bodyModalLockInstalled && totalEnabled))
                    && NativeGetAttribute.call(this, name) === String(value)) {
                    attributeWritesSkipped += 1;
                    return;
                }
            } else if (bodyModalLockInstalled && totalEnabled && isThreadReadingAttr(name)) {
                return;
            }
            return NativeSetAttribute.call(this, name, value);
        };

        // 只拦截已知会被页面重复写成同值的热属性；同值写入没有语义变化，却会触发整棵子树重算。
        function installAttributeGuard() {
            if (attributeGuardInstalled) return;
            attributeGuardInstalled = true;
            Element.prototype.setAttribute = unifiedSetAttribute;
            /** @this {Element} @param {string | null} namespace @param {string} name @param {string} value */
            Element.prototype.setAttributeNS = function (namespace, name, value) {
                if (name === 'data-dil-message-id' && NativeGetAttribute.call(this, name) === String(value)) {
                    attributeWritesSkipped += 1;
                    return;
                }
                return NativeSetAttributeNS.call(this, namespace, name, value);
            };
        }

        function restoreAttributeGuard() {
            if (!attributeGuardInstalled) return;
            // 若已安装模态锁隔离，保留统一的 setAttribute 入口，避免冲掉 body[data-scroll-locked] 虚拟化。
            if (!bodyModalLockInstalled) Element.prototype.setAttribute = NativeSetAttribute;
            Element.prototype.setAttributeNS = NativeSetAttributeNS;
            attributeGuardInstalled = false;
        }
        const damperStats = {
            moCalls: 0,
            moConstructs: 0,
            moBypassedConstructs: 0,
            moCoalesced: 0,
            moMaxPerSecond: 0,
            roCalls: 0,
            roConstructs: 0,
            roBypassedConstructs: 0,
            roCoalesced: 0,
            roMaxPerSecond: 0,
            moEditableBypass: 0,
            roEditableBypass: 0,
            /** @type {Map<string, number>} */
            targets: new Map()
        };

        /** @returns {LayerState} */
        function readLayerState() {
            // 0.4.0 极简版没有用户开关；忽略旧版 sessionStorage，避免升级后沿用“关闭”状态。
            return {damper: true, composer: false, contentVisibility: true, display: true, snapshot: true};
        }

        function saveLayerState() {
            try { sessionStorage.setItem(layerStorageKey, JSON.stringify(layers)); } catch { /* 存储不可用时忽略。 */ }
        }

        /** @param {Element | null | undefined} element */
        function describeTarget(element) {
            if (!(element instanceof Element)) return 'non-element';
            return element.tagName.toLowerCase();
        }

        /** @param {EventTarget | null} target @param {MutationObserverInit | undefined} options */
        function isDocumentWideTarget(target, options) {
            if (!(target instanceof Node)) return false;
            const element = target instanceof Element ? target : target.parentElement;
            if (!element) return false;
            const main = document.querySelector('main');
            if (element === document.documentElement || element === document.body || (main !== null && element === main)) {
                return true;
            }
            return options?.subtree === true
                && (element === document.documentElement || element === document.body);
        }

        // 观察可编辑区（ProseMirror 等输入框）的观察器一律直通：编辑器依赖及时的 DOM 变化与 takeRecords() 维持选区和组字状态。
        /** @param {any} target */
        function isEditableTarget(target) {
            if (!(target instanceof Node)) return false;
            const element = target instanceof Element ? target : target.parentElement;
            if (!element) return false;
            const host = element.closest('[contenteditable]');
            return host !== null && host.getAttribute('contenteditable') !== 'false';
        }

        /** @param {any} state @param {MutationRecord[]} records */
        function deliverMutation(state, records) {
            try {
                state.original(records, state.observer);
            } catch (error) {
                window.setTimeout(() => { throw error; }, 0);
            }
        }

        /** @param {any} state */
        function flushMutation(state) {
            if (state.timer) {
                window.clearTimeout(state.timer);
                state.timer = 0;
            }
            if (!state.pending.length) return;
            const pending = state.pending;
            state.pending = [];
            deliverMutation(state, pending);
        }

        function installDamper() {
            if (damperInstalled || typeof NativeMutationObserver !== 'function') return;
            damperInstalled = true;

            // 使用 Proxy 保留 instanceof 语义；被包装的观察器仍返回原生实例。
            window.MutationObserver = /** @type {any} */ (new Proxy(NativeMutationObserver, {
                construct(target, args) {
                    const original = args[0];
                    if (typeof original !== 'function' || !layers.damper) {
                        damperStats.moBypassedConstructs += 1;
                        return Reflect.construct(target, args);
                    }
                    damperStats.moConstructs += 1;
                    /** @type {any} */
                    const state = {
                        original,
                        observer: null,
                        wide: false,
                        windowStart: performance.now(),
                        calls: 0,
                        pending: [],
                        timer: 0,
                        passthrough: false,
                        editable: false
                    };
                    const observer = new target((records) => {
                        damperStats.moCalls += 1;
                        const now = performance.now();
                        if (now - state.windowStart >= 1000) {
                            state.windowStart = now;
                            state.calls = 0;
                        }
                        state.calls += 1;
                        damperStats.moMaxPerSecond = Math.max(damperStats.moMaxPerSecond, state.calls);
                        const storm = state.wide || state.calls > 20;
                        if (!layers.damper || state.passthrough || state.editable || !storm) {
                            deliverMutation(state, records);
                            return;
                        }
                        for (const record of records) state.pending.push(record);
                        const limit = 10000;
                        if (state.pending.length > limit) state.pending.splice(0, state.pending.length - limit);
                        if (state.timer) return;
                        state.timer = window.setTimeout(() => {
                            state.timer = 0;
                            if (!state.pending.length) return;
                            const pending = state.pending;
                            state.pending = [];
                            damperStats.moCoalesced += 1;
                            deliverMutation(state, pending);
                        }, 100);
                    });
                    state.observer = observer;
                    const nativeObserve = observer.observe.bind(observer);
                    observer.observe = (node, options) => {
                        state.wide = isDocumentWideTarget(node, options);
                        if (!state.editable && isEditableTarget(node)) {
                            state.editable = true;
                            damperStats.moEditableBypass += 1;
                            flushMutation(state);
                        }
                        const key = describeTarget(node instanceof Element ? node : null);
                        if (state.wide) damperStats.targets.set(key, (damperStats.targets.get(key) ?? 0) + 1);
                        const result = nativeObserve(node, options);
                        // 只有真正开始观察时才保留状态；同一个观察器重新 observe 时重新登记。
                        observerStates.add(state);
                        return result;
                    };
                    // 合并期间暂存的记录也必须能被 takeRecords() 取走（ProseMirror 等在 flush 时依赖它），否则会丢更新或重复投递。
                    const nativeTakeRecords = observer.takeRecords.bind(observer);
                    observer.takeRecords = () => {
                        const fresh = nativeTakeRecords();
                        if (!state.pending.length) return fresh;
                        if (state.timer) {
                            window.clearTimeout(state.timer);
                            state.timer = 0;
                        }
                        const pending = state.pending;
                        state.pending = [];
                        return fresh.length ? pending.concat(fresh) : pending;
                    };
                    const nativeDisconnect = observer.disconnect.bind(observer);
                    observer.disconnect = () => {
                        if (state.timer) {
                            window.clearTimeout(state.timer);
                            state.timer = 0;
                        }
                        state.pending.length = 0;
                        observerStates.delete(state);
                        return nativeDisconnect();
                    };
                    return observer;
                }
            }));

            if (typeof NativeResizeObserver === 'function') {
                window.ResizeObserver = /** @type {any} */ (new Proxy(NativeResizeObserver, {
                    construct(target, args) {
                        const original = args[0];
                        if (typeof original !== 'function' || !layers.damper) {
                            damperStats.roBypassedConstructs += 1;
                            return Reflect.construct(target, args);
                        }
                        damperStats.roConstructs += 1;
                        /** @type {any} */
                        const state = {
                            original,
                            observer: null,
                            windowStart: performance.now(),
                            calls: 0,
                            pending: new Map(),
                            observedTargets: new Set(),
                            timer: 0,
                            passthrough: false,
                            editable: false
                        };
                        const observer = new target((entries) => {
                            damperStats.roCalls += 1;
                            const now = performance.now();
                            if (now - state.windowStart >= 1000) {
                                state.windowStart = now;
                                state.calls = 0;
                            }
                            state.calls += 1;
                            damperStats.roMaxPerSecond = Math.max(damperStats.roMaxPerSecond, state.calls);
                            const storm = state.calls > 30;
                            if (!layers.damper || state.passthrough || state.editable || !storm) {
                                try { original(entries, observer); } catch (error) { window.setTimeout(() => { throw error; }, 0); }
                                return;
                            }
                            for (const entry of entries) state.pending.set(entry.target, entry);
                            if (state.timer) return;
                            state.timer = window.setTimeout(() => {
                                state.timer = 0;
                                if (!state.pending.size) return;
                                const pending = Array.from(state.pending.values());
                                state.pending.clear();
                                damperStats.roCoalesced += 1;
                                try { original(pending, observer); } catch (error) { window.setTimeout(() => { throw error; }, 0); }
                            }, 80);
                        });
                        state.observer = observer;
                        const nativeObserve = observer.observe.bind(observer);
                        observer.observe = (node, options) => {
                            if (!state.editable && isEditableTarget(node)) {
                                state.editable = true;
                                damperStats.roEditableBypass += 1;
                            }
                            const result = nativeObserve(node, options);
                            state.observedTargets.add(node);
                            observerStates.add(state);
                            return result;
                        };
                        const nativeUnobserve = observer.unobserve.bind(observer);
                        observer.unobserve = (node) => {
                            const result = nativeUnobserve(node);
                            state.observedTargets.delete(node);
                            if (!state.observedTargets.size) observerStates.delete(state);
                            return result;
                        };
                        const nativeDisconnect = observer.disconnect.bind(observer);
                        observer.disconnect = () => {
                            if (state.timer) {
                                window.clearTimeout(state.timer);
                                state.timer = 0;
                            }
                            state.pending.clear();
                            state.observedTargets.clear();
                            observerStates.delete(state);
                            return nativeDisconnect();
                        };
                        return observer;
                    }
                }));
            }
        }

        /** @param {boolean} enabled @param {boolean} persist */
        function setDamper(enabled, persist = true) {
            if (persist) {
                layers.damper = enabled;
                saveLayerState();
            }
            const active = enabled && totalEnabled;
            if (active) installAttributeGuard(); else restoreAttributeGuard();
            if (active) installDamper();
            for (const state of observerStates) {
                state.passthrough = !active;
                if (!active) {
                    if (state.pending instanceof Map) {
                        if (state.pending.size) {
                            const pending = Array.from(state.pending.values());
                            state.pending.clear();
                            try { state.original(pending, state.observer); } catch (error) { window.setTimeout(() => { throw error; }, 0); }
                        }
                    } else if (state.pending?.length) {
                        flushMutation(state);
                    }
                }
            }
            if (!active) {
                window.MutationObserver = NativeMutationObserver;
                if (typeof NativeResizeObserver === 'function') window.ResizeObserver = NativeResizeObserver;
                damperInstalled = false;
            } else {
                installDamper();
            }
            updateUi();
        }

        // 页面尚未初始化时先安装 L1；UI 在 body 可用后创建。
        if (layers.damper) {
            installDamper();
            installAttributeGuard();
        }

        // 动态弹层容器隔离（2026-12 实测根因）：
        // 新版 ChatGPT 在 document.body 直接子节点列表中非末尾处增删任意节点（如菜单 DIV.contents、
        // Radix focus-guard、recharts 测量 span、data-theme 容器）时，Chromium 会判定整棵 body 子树失效，
        // 触发 5,000–17,000 个元素全量重算样式（实测 6acc48b2 n=16957：原位 remove 742.5ms / insert 761.9ms）。
        // 把这类动态 overlay 重定向到 body 末尾单个固定的 display:contents 容器内增删，
        // 不改变 body.children 结构与兄弟索引，不生成盒模型/层叠上下文（fixed 与 z-index 完全一致），
        // 同操作降至 remove 0.5–0.7ms / insert 5.2–7.1ms。
        const isRealChatGptHost = location.hostname === 'chatgpt.com' || location.hostname.endsWith('.chatgpt.com');
        const NativeAppendChild = Node.prototype.appendChild;
        const NativeInsertBefore = Node.prototype.insertBefore;
        const NativeRemoveChild = Node.prototype.removeChild;
        const NativeReplaceChild = Node.prototype.replaceChild;
        const NativeElementAppend = Element.prototype.append;
        const NativeInsertAdjacentElement = Element.prototype.insertAdjacentElement;
        /** @type {HTMLDivElement | null} */
        let portalHost = null;
        /** @type {HTMLDivElement | null} */
        let peShield = null;
        let portalGuardInstalled = false;
        /** @type {HTMLStyleElement | null} */
        let hoistedSvgStyleEl = null;
        /** @type {Set<string>} */
        const hoistedSvgCssTexts = new Set();

        /** @returns {HTMLStyleElement | null} */
        const ensureHoistedSvgStyleEl = () => {
            const head = document.head || document.documentElement;
            if (!head) return null;
            if (!hoistedSvgStyleEl) {
                hoistedSvgStyleEl = document.createElement('style');
                hoistedSvgStyleEl.id = hoistedSvgStyleId;
            }
            if (!hoistedSvgStyleEl.isConnected) {
                NativeAppendChild.call(head, hoistedSvgStyleEl);
            }
            return hoistedSvgStyleEl;
        };

        // 弹层内嵌 SVG <style> 提升（2026-12 实测根因）：
        // 输入框「+」菜单内含 8 个经 dangerouslySetInnerHTML 渲染的 <svg data-icon-p3>，
        // 各自携带内联 <style>（非 React fiber 节点），每次开合都会让 document.styleSheets 增删 8 张表
        // 并触发 StyleSheetCollection 重建。在子树插入弹层容器前将其 CSS 去重提升至 <head> 常驻表并移除瞬态节点，
        // 样式作用域完全等价（原 SVG <style> 本就是全局生效），且实现零样式表震荡。
        /** @param {Node} node */
        const hoistPortalSvgStyles = (node) => {
            if (!(node instanceof Element) || !node.firstElementChild) return;
            const list = node.getElementsByTagNameNS('http://www.w3.org/2000/svg', 'style');
            if (!list.length) return;
            for (let i = list.length - 1; i >= 0; i -= 1) {
                const styleNode = list[i];
                const parentSvg = styleNode.parentElement;
                if (!parentSvg || !parentSvg.hasAttribute('data-icon-p3')) continue;
                // 仅剥离纯 dangerouslySetInnerHTML 注入的内联 <style>，绝不触碰 React 管理的 fiber 节点。
                let hasReactKey = false;
                for (const key of Object.keys(styleNode)) {
                    if (key.startsWith('__react')) {
                        hasReactKey = true;
                        break;
                    }
                }
                if (hasReactKey) continue;
                const css = (styleNode.textContent || '').trim();
                if (css && !hoistedSvgCssTexts.has(css)) {
                    const holder = ensureHoistedSvgStyleEl();
                    if (!holder) continue;
                    hoistedSvgCssTexts.add(css);
                    NativeAppendChild.call(holder, document.createTextNode(css + '\n'));
                }
                if (styleNode.parentNode) NativeRemoveChild.call(styleNode.parentNode, styleNode);
            }
        };

        /** @param {Node} target @returns {boolean} */
        const isNearPortalHost = (target) => {
            if (!portalHost) return false;
            if (target === portalHost) return true;
            const p1 = target.parentNode;
            if (p1 === portalHost) return true;
            if (!p1) return false;
            const p2 = p1.parentNode;
            if (p2 === portalHost) return true;
            if (!p2) return false;
            return p2.parentNode === portalHost;
        };

        /** @returns {HTMLDivElement | null} */
        const ensurePortalHost = () => {
            const body = document.body;
            if (!body) return null;
            if (!portalHost) {
                portalHost = document.createElement('div');
                portalHost.id = portalHostId;
                portalHost.setAttribute('data-lcl-portal-host', '1');
                portalHost.style.cssText = 'display:contents !important;';
            }
            if (portalHost.parentNode !== body) {
                NativeAppendChild.call(body, portalHost);
            }
            return portalHost;
        };

        /** @param {any} node @returns {boolean} */
        const shouldRedirectToPortal = (node) => {
            if (!(node instanceof Element)) return false;
            if (node === portalHost || node === peShield) return false;
            const tag = node.tagName;
            if (tag !== 'DIV' && tag !== 'SPAN' && tag !== 'ASIDE' && tag !== 'SECTION') return false;
            // 若节点已经是 body 的既有直系子元素且不在 portalHost 中，不主动迁移以免打乱页面状态。
            if (node.parentNode === document.body) return false;
            const id = node.id;
            if (id) {
                if (id === panelId || id === noticeId || id === feedbackHostId || id === portalHostId || id === peShieldId) return false;
                if (!/^(radix-|recharts_|headlessui-|floating-)/.test(id)) return false;
            }
            // 绝不拦截包含主应用或消息列表的容器。
            if (node.firstElementChild && (node.querySelector('#root, main, [data-virtualized-turn]'))) return false;
            return true;
        };

        const installPortalIsolation = () => {
            if (portalGuardInstalled || !isRealChatGptHost) return;
            portalGuardInstalled = true;
            /** @this {Node} @param {Node} child */
            Node.prototype.appendChild = function (child) {
                if (totalEnabled) {
                    if (this === document.body && shouldRedirectToPortal(child)) {
                        const host = ensurePortalHost();
                        if (host) {
                            hoistPortalSvgStyles(child);
                            return /** @type {any} */ (NativeAppendChild.call(host, child));
                        }
                    } else if (portalHost && child instanceof Element && child.firstElementChild && isNearPortalHost(this)) {
                        hoistPortalSvgStyles(child);
                    }
                }
                return /** @type {any} */ (NativeAppendChild.call(this, child));
            };
            /** @this {Node} @param {Node} child @param {Node | null} ref */
            Node.prototype.insertBefore = function (child, ref) {
                if (totalEnabled) {
                    if (this === document.body) {
                        if (portalHost && ref && ref.parentNode === portalHost) {
                            hoistPortalSvgStyles(child);
                            return /** @type {any} */ (NativeInsertBefore.call(portalHost, child, ref));
                        }
                        if (shouldRedirectToPortal(child) && (!ref || ref.parentNode === document.body)) {
                            const host = ensurePortalHost();
                            if (host) {
                                hoistPortalSvgStyles(child);
                                return /** @type {any} */ (NativeAppendChild.call(host, child));
                            }
                        }
                    } else if (portalHost && child instanceof Element && child.firstElementChild && isNearPortalHost(this)) {
                        hoistPortalSvgStyles(child);
                    }
                }
                return /** @type {any} */ (NativeInsertBefore.call(this, child, ref));
            };
            /** @this {Node} @param {Node} child */
            Node.prototype.removeChild = function (child) {
                if (this === document.body && portalHost && child && child.parentNode === portalHost) {
                    return /** @type {any} */ (NativeRemoveChild.call(portalHost, child));
                }
                return /** @type {any} */ (NativeRemoveChild.call(this, child));
            };
            /** @this {Node} @param {Node} next @param {Node} old */
            Node.prototype.replaceChild = function (next, old) {
                if (this === document.body && portalHost && old && old.parentNode === portalHost) {
                    if (totalEnabled) hoistPortalSvgStyles(next);
                    return /** @type {any} */ (NativeReplaceChild.call(portalHost, next, old));
                }
                return /** @type {any} */ (NativeReplaceChild.call(this, next, old));
            };
            if (typeof NativeInsertAdjacentElement === 'function') {
                /** @this {Element} @param {InsertPosition} pos @param {Element} el */
                Element.prototype.insertAdjacentElement = function (pos, el) {
                    if (totalEnabled) {
                        if (this === document.body && pos === 'beforeend' && shouldRedirectToPortal(el)) {
                            const host = ensurePortalHost();
                            if (host) {
                                hoistPortalSvgStyles(el);
                                return NativeInsertAdjacentElement.call(host, pos, el);
                            }
                        } else if (portalHost && el instanceof Element && el.firstElementChild && isNearPortalHost(this)) {
                            hoistPortalSvgStyles(el);
                        }
                    }
                    return NativeInsertAdjacentElement.call(this, pos, el);
                };
            }
            if (typeof NativeElementAppend === 'function') {
                /** @this {Element} @param {(Node | string)[]} nodes */
                Element.prototype.append = function (...nodes) {
                    if (totalEnabled) {
                        if (this === document.body && nodes.length === 1 && shouldRedirectToPortal(nodes[0])) {
                            const host = ensurePortalHost();
                            if (host) {
                                hoistPortalSvgStyles(/** @type {Node} */ (nodes[0]));
                                NativeElementAppend.call(host, nodes[0]);
                                return;
                            }
                        } else if (portalHost && isNearPortalHost(this)) {
                            for (const item of nodes) {
                                if (item instanceof Element && item.firstElementChild) hoistPortalSvgStyles(item);
                            }
                        }
                    }
                    return NativeElementAppend.apply(this, nodes);
                };
            }
        };

        // 模态弹层锁隔离（2026-12 实测根因）：
        // 左侧加号等 Radix 模态弹层在开合时会同时触发两个互为 OR 的全树重算源：
        // 1) document.body.style.pointerEvents = 'none' / ''（可继承属性，触发 1.7 万节点全量样式重算）
        // 2) document.body[data-scroll-locked] 增删（配合 react-remove-scroll 动态样式表）
        // 仅拦其一仍会卡 640–765ms（6acc48b2 n=16837）；两者一并虚拟化后降至 152–191ms，6adebbcb 降至 46–76ms。
        // 外点击关闭与背景滚轮锁定改由 portalHost 内单个透明 fixed 护盾层原生承担，零误触、零重算。
        const installBodyModalLockIsolation = () => {
            if (bodyModalLockInstalled || !isRealChatGptHost || !document.body) return;
            const styleDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'style');
            if (!styleDesc?.get) return;
            bodyModalLockInstalled = true;
            const rawStyle = styleDesc.get.call(document.body);
            const modalContentSelector = '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"], [data-radix-popper-content-wrapper], [data-radix-menu-content], [data-slot="popover-content"]';
            const hasVisibleModal = () => {
                for (const el of document.querySelectorAll(modalContentSelector)) {
                    if (el.classList.contains('app-shell-left-panel')) continue;
                    const rect = el.getBoundingClientRect();
                    if (rect.width > 0 && rect.height > 0 && getComputedStyle(el).pointerEvents !== 'none') return true;
                }
                return false;
            };
            const ensurePeShield = () => {
                const host = ensurePortalHost();
                if (!host) return null;
                if (!peShield) {
                    peShield = document.createElement('div');
                    peShield.id = peShieldId;
                    peShield.setAttribute('aria-hidden', 'true');
                    peShield.style.cssText = 'position:fixed;inset:0;z-index:49;background:transparent;pointer-events:auto;display:none;';
                    const stopScroll = (/** @type {Event} */ event) => {
                        if (virtualBodyScrollLock !== null || bodyPeLocked) event.preventDefault();
                    };
                    peShield.addEventListener('wheel', stopScroll, {passive: false});
                    peShield.addEventListener('touchmove', stopScroll, {passive: false});
                    // 兜底释放：若异常导致无可见弹层但仍残留锁状态，点击护盾时自动解锁，避免界面失灵。
                    peShield.addEventListener('click', () => {
                        window.setTimeout(() => {
                            if (bodyPeLocked && !hasVisibleModal()) {
                                bodyPeLocked = false;
                                virtualBodyPe = '';
                                setVirtualBodyScrollLock(null);
                                syncPeShield();
                            }
                        }, 60);
                    });
                }
                if (peShield.parentNode !== host) NativeAppendChild.call(host, peShield);
                return peShield;
            };
            let peShieldAlignRaf = 0;
            const syncPeShield = () => {
                const active = totalEnabled && bodyPeLocked;
                if (!active) {
                    if (peShieldAlignRaf) {
                        window.cancelAnimationFrame(peShieldAlignRaf);
                        peShieldAlignRaf = 0;
                    }
                    if (peShield) peShield.style.display = 'none';
                    return;
                }
                const shield = ensurePeShield();
                if (!shield) return;
                if (shield.style.zIndex !== '49') shield.style.zIndex = '49';
                shield.style.display = 'block';
                // 放到下一帧对齐到可见模态层正下方，避免在点击事件微任务内触发同步强制回流。
                if (peShieldAlignRaf) window.cancelAnimationFrame(peShieldAlignRaf);
                peShieldAlignRaf = window.requestAnimationFrame(() => {
                    peShieldAlignRaf = 0;
                    if (!totalEnabled || !bodyPeLocked || !peShield) return;
                    let minZ = 50;
                    for (const el of document.querySelectorAll(modalContentSelector)) {
                        if (el.classList.contains('app-shell-left-panel')) continue;
                        const rect = el.getBoundingClientRect();
                        if (rect.width <= 0 || rect.height <= 0) continue;
                        const cs = getComputedStyle(el);
                        if (cs.pointerEvents === 'none') continue;
                        const z = parseInt(cs.zIndex, 10);
                        if (Number.isFinite(z) && z > 0 && z < minZ) minZ = z;
                    }
                    const nextZ = String(Math.max(1, minZ - 1));
                    if (peShield.style.zIndex !== nextZ) peShield.style.zIndex = nextZ;
                });
            };
            syncModalPeShield = syncPeShield;
            const isInsideModal = (/** @type {EventTarget | null} */ target) => target instanceof Element && Boolean(target.closest(modalContentSelector));
            const onLockedScroll = (/** @type {Event} */ event) => {
                if (!totalEnabled || virtualBodyScrollLock === null || isInsideModal(event.target)) return;
                event.preventDefault();
            };
            const scrollLockListenerOptions = {capture: true, passive: false};
            // 按需挂卸非 passive 滚轮/触摸捕获监听：仅在模态锁生效期间挂载，避免无弹窗时阻塞合成器线程快速滚动。
            syncScrollLockListeners = () => {
                const shouldAttach = bodyModalLockInstalled && totalEnabled && virtualBodyScrollLock !== null;
                if (shouldAttach && !scrollLockListenersAttached) {
                    window.addEventListener('wheel', onLockedScroll, scrollLockListenerOptions);
                    window.addEventListener('touchmove', onLockedScroll, scrollLockListenerOptions);
                    scrollLockListenersAttached = true;
                } else if (!shouldAttach && scrollLockListenersAttached) {
                    window.removeEventListener('wheel', onLockedScroll, scrollLockListenerOptions);
                    window.removeEventListener('touchmove', onLockedScroll, scrollLockListenerOptions);
                    scrollLockListenersAttached = false;
                }
            };

            /** @param {any} value */
            const handleBodyPeWrite = (value) => {
                if (!totalEnabled) return false;
                const norm = String(value ?? '').trim();
                if (norm === 'none') {
                    virtualBodyPe = 'none';
                    bodyPeLocked = true;
                    syncPeShield();
                    return true;
                }
                if (bodyPeLocked && (norm === '' || norm === 'auto')) {
                    virtualBodyPe = norm;
                    bodyPeLocked = false;
                    syncPeShield();
                    return true;
                }
                return false;
            };

            const proxied = new Proxy(rawStyle, {
                get(target, prop) {
                    if (prop === 'pointerEvents' && bodyPeLocked) return virtualBodyPe;
                    if (prop === 'getPropertyValue') {
                        return (/** @type {string} */ name) => {
                            if (bodyPeLocked && String(name).toLowerCase() === 'pointer-events') return virtualBodyPe;
                            return target.getPropertyValue(name);
                        };
                    }
                    if (prop === 'setProperty') {
                        return (/** @type {string} */ name, /** @type {string | null} */ value, /** @type {string | undefined} */ priority) => {
                            if (String(name).toLowerCase() === 'pointer-events' && handleBodyPeWrite(value)) return;
                            return target.setProperty(name, value, priority);
                        };
                    }
                    if (prop === 'removeProperty') {
                        return (/** @type {string} */ name) => {
                            if (totalEnabled && String(name).toLowerCase() === 'pointer-events' && bodyPeLocked) {
                                const prev = virtualBodyPe;
                                virtualBodyPe = '';
                                bodyPeLocked = false;
                                syncPeShield();
                                return prev;
                            }
                            return target.removeProperty(name);
                        };
                    }
                    const value = Reflect.get(target, prop, target);
                    return typeof value === 'function' ? value.bind(target) : value;
                },
                set(target, prop, value) {
                    if (prop === 'pointerEvents' && handleBodyPeWrite(value)) return true;
                    return Reflect.set(target, prop, value, target);
                }
            });
            Object.defineProperty(document.body, 'style', {
                configurable: true,
                enumerable: styleDesc.enumerable,
                get() { return proxied; }
            });

            // 统一接管属性读写，既保留 L1 同值守卫，又同步 body[data-scroll-locked] 与普通 DIV[hidden] 虚拟化，
            // 并屏蔽无用阅读锚点属性；空闲态按局部标志 O(1) 快速短路，避免常规读写触碰 document.body 或查表。
            stripExistingThreadReadingAttrs();
            Element.prototype.setAttribute = unifiedSetAttribute;
            /** @this {Element} @param {string} name */
            Element.prototype.removeAttribute = function (name) {
                if (virtualHiddenSet.size > 0 && name === 'hidden' && virtualHiddenMap.has(/** @type {HTMLElement} */ (this))) {
                    releaseVirtualHidden(/** @type {HTMLElement} */ (this), false);
                    return;
                }
                if (virtualBodyScrollLock !== null && name === 'data-scroll-locked' && totalEnabled && this === document.body) {
                    setVirtualBodyScrollLock(null);
                    return;
                }
                if (totalEnabled && isThreadReadingAttr(name)) return;
                return NativeRemoveAttribute.call(this, name);
            };
            /** @this {Element} @param {string} name */
            Element.prototype.getAttribute = function (name) {
                if (virtualHiddenSet.size > 0 && name === 'hidden' && virtualHiddenMap.has(/** @type {HTMLElement} */ (this))) {
                    return '';
                }
                if (virtualBodyScrollLock !== null && name === 'data-scroll-locked' && this === document.body) {
                    return virtualBodyScrollLock;
                }
                return NativeGetAttribute.call(this, name);
            };
            /** @this {Element} @param {string} name */
            Element.prototype.hasAttribute = function (name) {
                if (virtualHiddenSet.size > 0 && name === 'hidden' && virtualHiddenMap.has(/** @type {HTMLElement} */ (this))) {
                    return true;
                }
                if (virtualBodyScrollLock !== null && name === 'data-scroll-locked' && this === document.body) {
                    return true;
                }
                return NativeHasAttribute.call(this, name);
            };
            // 同步 HTMLElement.prototype.hidden 属性读写，保证页面通过 el.hidden 读取或切换时状态一致。
            const hiddenDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'hidden');
            if (hiddenDesc?.get && hiddenDesc?.set && hiddenDesc.configurable) {
                const nativeHiddenGet = hiddenDesc.get;
                const nativeHiddenSet = hiddenDesc.set;
                Object.defineProperty(HTMLElement.prototype, 'hidden', {
                    configurable: true,
                    enumerable: hiddenDesc.enumerable,
                    get() {
                        if (virtualHiddenSet.size > 0 && virtualHiddenMap.has(this)) return true;
                        return nativeHiddenGet.call(this);
                    },
                    set(val) {
                        if (val === true) {
                            if (virtualHiddenSet.size > 0 && virtualHiddenMap.has(this)) return;
                            if (canVirtualizeHidden(this, '')) {
                                applyVirtualHidden(this);
                                return;
                            }
                        } else if (!val && virtualHiddenSet.size > 0 && virtualHiddenMap.has(this)) {
                            releaseVirtualHidden(this, false);
                            return;
                        }
                        nativeHiddenSet.call(this, val);
                    }
                });
            }
        };

        installPortalIsolation();
        if (document.body) installBodyModalLockIsolation();
        else document.addEventListener('DOMContentLoaded', installBodyModalLockIsolation, {once: true});

        // 重型 DIL 交互滑块高频 pointermove 合并（2026-12 实测根因）：
        // 含数千节点的交互回答（如 6b1d13fc 7.3k 节点）每次滑块更新都会触发 ~1s 主线程重算，
        // 连续高速拖拽会积压大量陈旧中间帧（松手后继续卡顿数秒甚至丢末帧）。
        // 仅在真实 chatgpt.com 的重型 DIL（后代节点 >= 800）滑块按下期间按需挂载临时捕获监听：
        // 慢速微调（>= 33ms）直接原样放行，高频移动合并到 33ms + rAF 仅派发最新坐标，
        // 松手/取消/失焦前同步 flush 最后一帧坐标并立即卸载监听（空闲态零常驻 pointermove 监听）。
        /** @type {() => void} */
        let resetDilSliderCoalescing = () => {};
        const installDilSliderCoalescing = () => {
            if (!isRealChatGptHost) return;
            const heavyDilThreshold = 800;
            const minIntervalMs = 33;
            /** @type {WeakMap<Element, {heavy: boolean, at: number}>} */
            const dilWeightCache = new WeakMap();
            /**
             * @typedef {{
             *   pointerId: number,
             *   lastTarget: EventTarget | null,
             *   lastInit: PointerEventInit | null,
             *   rafId: number,
             *   timerId: number,
             *   lastDoneAt: number
             * }} DilSliderDragState
             */
            /** @type {DilSliderDragState | null} */
            let activeDrag = null;
            let dragListenersAttached = false;

            /** @param {Element} dil */
            const isHeavyDil = (dil) => {
                const now = performance.now();
                const cached = dilWeightCache.get(dil);
                if (cached && now - cached.at < 5000) return cached.heavy;
                const heavy = dil.querySelectorAll('*').length >= heavyDilThreshold;
                dilWeightCache.set(dil, {heavy, at: now});
                return heavy;
            };

            /** @param {EventTarget | null} target */
            const isHeavyDilSliderTarget = (target) => {
                if (!(target instanceof Element)) return false;
                const dil = target.closest('[data-dil-source-message-id]');
                if (!dil) return false;
                const slider = target.closest('[role="slider"]');
                let isSlider = Boolean(slider && dil.contains(slider));
                if (!isSlider) {
                    // Radix Slider 的 Range / Track / Root 均带 data-orientation，需沿祖先向上检查最多 3 层，
                    // 既覆盖点击轨道（Track/Range）直接拖拽，又避免误匹配外层 Tabs/布局面板的 data-orientation。
                    let orient = target.closest('[data-orientation]');
                    for (let depth = 0; orient && depth < 3 && dil.contains(orient); depth += 1) {
                        if (!orient.querySelector('p, table, pre, article, button') && orient.querySelector('[role="slider"]')) {
                            isSlider = true;
                            break;
                        }
                        orient = orient.parentElement ? orient.parentElement.closest('[data-orientation]') : null;
                    }
                }
                return isSlider && isHeavyDil(dil);
            };

            /** @param {PointerEvent} ev @returns {PointerEventInit} */
            const copyPointerInit = (ev) => ({
                bubbles: ev.bubbles,
                cancelable: ev.cancelable,
                composed: ev.composed,
                clientX: ev.clientX,
                clientY: ev.clientY,
                screenX: ev.screenX,
                screenY: ev.screenY,
                button: ev.button,
                buttons: ev.buttons,
                ctrlKey: ev.ctrlKey,
                shiftKey: ev.shiftKey,
                altKey: ev.altKey,
                metaKey: ev.metaKey,
                pointerId: ev.pointerId,
                width: ev.width,
                height: ev.height,
                pressure: ev.pressure,
                tangentialPressure: ev.tangentialPressure,
                tiltX: ev.tiltX,
                tiltY: ev.tiltY,
                twist: ev.twist,
                pointerType: ev.pointerType,
                isPrimary: ev.isPrimary
            });

            /** @param {DilSliderDragState} state */
            const cancelPending = (state) => {
                if (state.rafId) {
                    window.cancelAnimationFrame(state.rafId);
                    state.rafId = 0;
                }
                if (state.timerId) {
                    window.clearTimeout(state.timerId);
                    state.timerId = 0;
                }
            };

            /** @param {DilSliderDragState} state */
            const flushPending = (state) => {
                cancelPending(state);
                if (!state.lastInit) return;
                const init = state.lastInit;
                const target = state.lastTarget;
                state.lastInit = null;
                state.lastTarget = null;
                if (target instanceof Node && target.isConnected) {
                    try {
                        target.dispatchEvent(new PointerEvent('pointermove', init));
                    } catch { /* 目标失效时静默忽略，不中断页面交互。 */ }
                }
                state.lastDoneAt = performance.now();
            };

            /** @param {DilSliderDragState} state */
            const scheduleFlush = (state) => {
                if (state.rafId || state.timerId) return;
                const wait = Math.max(0, minIntervalMs - (performance.now() - state.lastDoneAt));
                state.timerId = window.setTimeout(() => {
                    state.timerId = 0;
                    if (activeDrag !== state) return;
                    state.rafId = window.requestAnimationFrame(() => {
                        state.rafId = 0;
                        if (activeDrag === state) flushPending(state);
                    });
                }, wait);
            };

            /** @param {PointerEvent} ev */
            const onDragMove = (ev) => {
                if (!totalEnabled || !ev.isTrusted || !activeDrag || ev.pointerId !== activeDrag.pointerId) return;
                if (ev.pointerType === 'mouse' && ev.buttons === 0) {
                    finishActiveDrag(true);
                    return;
                }
                const now = performance.now();
                if (!activeDrag.rafId && !activeDrag.timerId && !activeDrag.lastInit && (now - activeDrag.lastDoneAt) >= minIntervalMs) {
                    activeDrag.lastDoneAt = now;
                    return;
                }
                ev.stopImmediatePropagation();
                activeDrag.lastTarget = ev.target;
                activeDrag.lastInit = copyPointerInit(ev);
                scheduleFlush(activeDrag);
            };

            /** @param {PointerEvent} ev */
            const onDragEnd = (ev) => {
                if (!ev.isTrusted || !activeDrag || ev.pointerId !== activeDrag.pointerId) return;
                finishActiveDrag(true);
            };

            /** @param {PointerEvent} ev */
            const onLostCapture = (ev) => {
                if (!activeDrag || ev.pointerId !== activeDrag.pointerId) return;
                finishActiveDrag(true);
            };

            const onWindowBlur = () => {
                finishActiveDrag(true);
            };

            const detachDragListeners = () => {
                if (!dragListenersAttached) return;
                window.removeEventListener('pointermove', onDragMove, true);
                window.removeEventListener('pointerup', onDragEnd, true);
                window.removeEventListener('pointercancel', onDragEnd, true);
                window.removeEventListener('lostpointercapture', onLostCapture, true);
                window.removeEventListener('blur', onWindowBlur);
                dragListenersAttached = false;
            };

            const attachDragListeners = () => {
                if (dragListenersAttached) return;
                window.addEventListener('pointermove', onDragMove, true);
                window.addEventListener('pointerup', onDragEnd, true);
                window.addEventListener('pointercancel', onDragEnd, true);
                window.addEventListener('lostpointercapture', onLostCapture, true);
                window.addEventListener('blur', onWindowBlur);
                dragListenersAttached = true;
            };

            /** @param {boolean} flush */
            const finishActiveDrag = (flush) => {
                const state = activeDrag;
                activeDrag = null;
                detachDragListeners();
                if (!state) return;
                if (flush) flushPending(state);
                else cancelPending(state);
            };

            resetDilSliderCoalescing = () => finishActiveDrag(false);

            window.addEventListener('pointerdown', (ev) => {
                if (!totalEnabled || !ev.isTrusted) return;
                if (ev.pointerType === 'mouse' && ev.button !== 0) return;
                if (!isHeavyDilSliderTarget(ev.target)) {
                    if (activeDrag) finishActiveDrag(false);
                    return;
                }
                if (activeDrag) finishActiveDrag(false);
                activeDrag = {
                    pointerId: ev.pointerId,
                    lastTarget: null,
                    lastInit: null,
                    rafId: 0,
                    timerId: 0,
                    lastDoneAt: performance.now()
                };
                attachDragListeners();
            }, {capture: true, passive: true});
        };
        installDilSliderCoalescing();

        // L0：外部存储快照稳定。
        // 实测根因（2026-12，含交互组件的长会话）：输入框每次按键都会重新发布一组「函数集合」快照
        // （如 {prefill_composer, navigate_to_feature, ...}），数据不变、只是函数换成了新闭包；
        // 每个交互组件宿主经 useSyncExternalStore 订阅了它，于是每个字都把整条长回答连同组件树重渲染一遍。
        // 这里在 React 取快照的入口做最小修正：仅当快照是「普通对象 + 只含原始值与函数 + 原始值全同 + 只有函数身份变化」时，
        // 继续返回上一份稳定对象；其中的函数是蹦床，永远调用最新闭包。任何数据变化都原样直通。
        const snapshotStats = {hooked: false, refs: 0, dispatchers: 0, restored: 0, wrapped: 0, stabilized: 0, rebuilt: 0, errors: 0};
        // 只标记交互回答本身的空快照订阅。其他组件可能用空对象的身份传递状态。
        /** @type {WeakMap<Function, object>} */
        const dilEmptySnapshots = new WeakMap();
        // 缓存已扫描并确认完成标记的 DIL 宿主节点，避免每次 refreshDisplay 都重复遍历 fiber 链。
        /** @type {WeakSet<Element>} */
        const dilScannedHosts = new WeakSet();
        const markDilSnapshots = () => {
            try {
                for (const host of document.querySelectorAll('main [data-dil-source-message-id] > div')) {
                    if (dilScannedHosts.has(host)) continue;
                    const key = Object.keys(host).find(name => name.startsWith('__reactFiber$'));
                    if (!key) continue;
                    // 只读宿主到回答组件的祖先链，不遍历整个 React 树。
                    let fiber = /** @type {Record<string, any>} */ (/** @type {unknown} */ (host))[key];
                    let found = false;
                    for (; fiber; fiber = fiber.return) {
                        const props = fiber.memoizedProps;
                        if (!props?.dilComponents || !props.assistantMessageId || !props.turn) continue;
                        found = true;
                        for (let hook = fiber.memoizedState; hook; hook = hook.next) {
                            const queue = hook.queue;
                            const value = queue?.value;
                            if (typeof queue?.getSnapshot === 'function' && value && typeof value === 'object'
                                && Object.getPrototypeOf(value) === Object.prototype && !Reflect.ownKeys(value).length) {
                                dilEmptySnapshots.set(queue.getSnapshot, value);
                            }
                        }
                        break;
                    }
                    if (found) dilScannedHosts.add(host);
                }
            } catch {
                // 网页内部结构变化时，保留原有输入和显示逻辑。
                snapshotStats.errors += 1;
            }
        };
        function installSnapshotStabilizer() {
            const maxKeys = 64;
            const notEligible = {};
            /** @type {WeakMap<object, any>} */
            const byRaw = new WeakMap();
            /** @type {WeakMap<Function, Function>} */
            const wrappers = new WeakMap();
            /** @type {WeakSet<object>} */
            const patchedDispatchers = new WeakSet();
            /** @type {WeakSet<object>} */
            const hookedRefs = new WeakSet();
            /** @param {any} value */
            const isPrimitive = (value) => value === null || (typeof value !== 'object' && typeof value !== 'function');
            /** @param {any} raw @returns {string[] | null} */
            const eligibleKeys = (raw) => {
                const names = Object.getOwnPropertyNames(raw);
                if (!names.length || names.length > maxKeys || Object.getOwnPropertySymbols(raw).length) return null;
                let hasFunction = false;
                for (const name of names) {
                    const descriptor = Object.getOwnPropertyDescriptor(raw, name);
                    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) return null;
                    if (typeof descriptor.value === 'function') hasFunction = true;
                    else if (!isPrimitive(descriptor.value)) return null;
                }
                return hasFunction ? names : null;
            };
            /** @param {any} previous @param {string[]} previousKeys @param {any} raw @param {string[]} keys */
            const onlyFunctionsChanged = (previous, previousKeys, raw, keys) => {
                if (keys.length !== previousKeys.length) return false;
                let functionChanged = false;
                for (let index = 0; index < keys.length; index += 1) {
                    const key = keys[index];
                    if (key !== previousKeys[index]) return false;
                    const before = previous[key];
                    const after = raw[key];
                    if (Object.is(before, after)) continue;
                    if (typeof before === 'function' && typeof after === 'function') {
                        functionChanged = true;
                        continue;
                    }
                    return false;
                }
                return functionChanged;
            };
            // 稳定对象是「最新原始对象」的活视图：键与顺序相同，读任何键都返回最新原始对象上的值
            // （函数就是最新闭包本身），所以函数自带的属性、instanceof、length 都与原对象一致。
            /** @param {any} lineage @param {any} raw @param {string[]} keys */
            const buildStable = (lineage, raw, keys) => {
                const stable = Object.create(Object.getPrototypeOf(raw));
                for (const key of keys) {
                    Object.defineProperty(stable, key, {
                        configurable: true,
                        enumerable: true,
                        get() { return lineage.latest[key]; },
                        /** @param {any} value */
                        set(value) { lineage.latest[key] = value; }
                    });
                }
                return stable;
            };
            /** @param {any} getSnapshot */
            const stabilizeGetSnapshot = (getSnapshot) => {
                if (typeof getSnapshot !== 'function') return getSnapshot;
                const cached = wrappers.get(getSnapshot);
                if (cached) return cached;
                // 连续性只跟随同一个 getSnapshot（React Compiler 记忆化后跨渲染稳定）；内联闭包每次新建，自然不做替换。
                /** @type {{previous: any, lineage: any}} */
                const cell = {previous: null, lineage: null};
                /** @param {object} raw */
                const stabilize = (raw) => {
                    const known = byRaw.get(raw);
                    if (known === notEligible) return raw;
                    if (known) {
                        known.lineage.latest = raw;
                        cell.previous = raw;
                        cell.lineage = known.lineage;
                        return known.stable;
                    }
                    const proto = Object.getPrototypeOf(raw);
                    const plain = proto === Object.prototype || proto === null;
                    const keys = plain ? eligibleKeys(raw) : null;
                    if (!keys) {
                        // 数组、类实例等判定本身很便宜，不缓存；普通对象缓存判定结果，避免反复扫描。
                        if (plain) byRaw.set(raw, notEligible);
                        cell.previous = null;
                        cell.lineage = null;
                        return raw;
                    }
                    const lineage = cell.lineage;
                    if (cell.previous && lineage && onlyFunctionsChanged(cell.previous, lineage.keys, raw, keys)) {
                        lineage.latest = raw;
                        byRaw.set(raw, {stable: lineage.stable, lineage});
                        cell.previous = raw;
                        snapshotStats.stabilized += 1;
                        return lineage.stable;
                    }
                    /** @type {any} */
                    const fresh = {keys, latest: raw, stable: null};
                    fresh.stable = buildStable(fresh, raw, keys);
                    byRaw.set(raw, {stable: fresh.stable, lineage: fresh});
                    cell.previous = raw;
                    cell.lineage = fresh;
                    snapshotStats.rebuilt += 1;
                    return fresh.stable;
                };
                /** @this {any} */
                const wrapped = function () {
                    const raw = getSnapshot.apply(this, arguments);
                    // 拼音组字会反复发布新的空对象。仅复用同一订阅连续的空值，数据变化立即放行。
                    const empty = dilEmptySnapshots.get(wrapped);
                    // 输入框临时注销时照常返回 undefined，重新注册后仍可复用空快照。
                    if (empty && raw !== undefined) {
                        try {
                            if (raw && typeof raw === 'object' && Object.getPrototypeOf(raw) === Object.prototype
                                && !Reflect.ownKeys(raw).length && !Reflect.ownKeys(empty).length) return empty;
                        } catch {
                            snapshotStats.errors += 1;
                        }
                        dilEmptySnapshots.delete(wrapped);
                    }
                    // 原始值直接返回且不打断连续性：输入框「先注销再注册」绑定时，快照会短暂变成 undefined。
                    if (raw === null || typeof raw !== 'object') return raw;
                    try {
                        return stabilize(raw);
                    } catch {
                        snapshotStats.errors += 1;
                        return raw;
                    }
                };
                wrappers.set(getSnapshot, wrapped);
                snapshotStats.wrapped += 1;
                return wrapped;
            };
            /** @param {any} dispatcher */
            const patchDispatcher = (dispatcher) => {
                if (!dispatcher || typeof dispatcher !== 'object' || patchedDispatchers.has(dispatcher)) return false;
                patchedDispatchers.add(dispatcher);
                const original = dispatcher.useSyncExternalStore;
                if (typeof original !== 'function') return false;
                /** @this {any} @param {any} subscribe @param {any} getSnapshot @param {any} getServerSnapshot */
                dispatcher.useSyncExternalStore = function (subscribe, getSnapshot, getServerSnapshot) {
                    const stableGet = stabilizeGetSnapshot(getSnapshot);
                    // 常见写法 useSyncExternalStore(sub, get, get)：服务端快照用同一个包装，水合前后结果一致。
                    return original.call(this, subscribe, stableGet, getServerSnapshot === getSnapshot ? stableGet : getServerSnapshot);
                };
                snapshotStats.dispatchers += 1;
                return true;
            };
            /** @param {any} internals */
            const hookRenderer = (internals) => {
                const ref = internals && internals.currentDispatcherRef;
                if (!ref || typeof ref !== 'object' || hookedRefs.has(ref)) return;
                // React 19 为 ReactSharedInternals.H；React 18 为 ReactCurrentDispatcher.current。
                const key = 'H' in ref ? 'H' : ('current' in ref ? 'current' : '');
                if (!key) return;
                const descriptor = Object.getOwnPropertyDescriptor(ref, key);
                if (!descriptor || !descriptor.configurable || !('value' in descriptor)) return;
                hookedRefs.add(ref);
                snapshotStats.refs += 1;
                let current = ref[key];
                // 生产版 React 共 4 个 dispatcher（ContextOnly / Mount / Update / Rerender）：只在启动期用访问器认出它们，
                // 认全后恢复成普通属性。不设超时恢复：Rerender 只在渲染期更新时才出现，提前恢复会让它漏包装。
                let seen = patchDispatcher(current) ? 1 : 0;
                let restored = false;
                const restore = () => {
                    if (restored) return;
                    restored = true;
                    snapshotStats.restored += 1;
                    Object.defineProperty(ref, key, {configurable: true, enumerable: descriptor.enumerable, writable: true, value: current});
                };
                Object.defineProperty(ref, key, {
                    configurable: true,
                    enumerable: descriptor.enumerable,
                    get() { return current; },
                    /** @param {any} value */
                    set(value) {
                        current = value;
                        if (!patchDispatcher(value)) return;
                        seen += 1;
                        if (seen >= 4) restore();
                    }
                });
                snapshotStats.hooked = true;
            };
            const hookName = '__REACT_DEVTOOLS_GLOBAL_HOOK__';
            /** @param {any} hook */
            const adoptHook = (hook) => {
                if (!hook || typeof hook !== 'object') return;
                try {
                    if (typeof hook.inject === 'function' && !hook.__cgptLclWrapped) {
                        const originalInject = hook.inject;
                        /** @this {any} @param {any} internals */
                        hook.inject = function (internals) {
                            try { hookRenderer(internals); } catch { snapshotStats.errors += 1; }
                            return originalInject.apply(this, arguments);
                        };
                        Object.defineProperty(hook, '__cgptLclWrapped', {value: true});
                    }
                    // 钩子先于本脚本拿到 React 时，已注入的渲染器也补上。
                    const renderers = hook.renderers;
                    if (renderers && typeof renderers.forEach === 'function') {
                        renderers.forEach((/** @type {any} */ internals) => {
                            try { hookRenderer(internals); } catch { snapshotStats.errors += 1; }
                        });
                    }
                } catch {
                    snapshotStats.errors += 1;
                }
            };
            try {
                const win = /** @type {any} */ (window);
                if (win[hookName]) {
                    // 已有 React DevTools 钩子：只包装 inject，不替换。
                    adoptHook(win[hookName]);
                } else {
                    let nextId = 0;
                    /** @type {any} */
                    const hook = {
                        supportsFiber: true,
                        renderers: new Map(),
                        /** @param {any} internals */
                        inject(internals) {
                            nextId += 1;
                            hook.renderers.set(nextId, internals);
                            return nextId;
                        },
                        onCommitFiberRoot() {},
                        onCommitFiberUnmount() {},
                        onPostCommitFiberRoot() {}
                    };
                    adoptHook(hook);
                    let currentHook = hook;
                    // 定义在 Window.prototype 上而不是 window 自身：真正的 React DevTools 安装前会检查
                    // window.hasOwnProperty，这样不会挡住它；React 读全局变量时照样能经原型链取到本钩子。
                    Object.defineProperty(Object.getPrototypeOf(window), hookName, {
                        configurable: true,
                        enumerable: false,
                        get() { return currentHook; },
                        /** @param {any} value */
                        set(value) {
                            currentHook = value;
                            adoptHook(value);
                        }
                    });
                }
                // DevTools 等扩展可能在本脚本之后才装上自己的钩子：页面解析期间再补包装一次。
                const catchUp = () => {
                    adoptHook(win[hookName]);
                    if (document.readyState === 'complete') document.removeEventListener('readystatechange', catchUp);
                };
                document.addEventListener('readystatechange', catchUp);
                window.setTimeout(catchUp, 0);
            } catch {
                snapshotStats.errors += 1;
            }
        }
        if (layers.snapshot) installSnapshotStabilizer();

        /** @type {Map<HTMLElement, {value: string, priority: string, hadStyle: boolean, hadClass: boolean}>} */
        const marked = new Map();
        let contentVisibilityEnabled = false;
        let syncTimer = 0;
        let messageCount = 0;
        let focusEnabled = false;
        let uiStarted = false;
        let faultNoticeShown = false;
        /** @type {MutationObserver | null} */
        let contentObserver = null;
        const dummyPanel = document.createElement('div');
        let panel = document.createElement('div');
        let shadow = dummyPanel.attachShadow({mode: 'open'});
        let status = document.createElement('p');
        let layerStatus = document.createElement('p');
        let summary = document.createElement('summary');
        let section = document.createElement('section');
        let toggleButton = document.createElement('button');
        let diagnoseButton = document.createElement('button');
        let downloadButton = document.createElement('button');
        let focusButton = document.createElement('button');
        let focusDescription = document.createElement('p');
        let damperButton = document.createElement('button');
        let contentButton = document.createElement('button');
        let copyButton = document.createElement('button');
        let displayButton = document.createElement('button');
        let diagnosticStatus = document.createElement('p');

        /** @returns {HTMLElement[]} */
        const findTurns = () => {
            const main = document.querySelector('main');
            if (!main) return [];
            return /** @type {HTMLElement[]} */ (Array.from(main.querySelectorAll(messageSelector))
                .filter((element) => element instanceof HTMLElement
                    && !element.parentElement?.closest(messageSelector)
                    && !element.closest('[data-lcl-twin]')
                    && element.dataset.lclParked !== '1'));
        };

        /** @param {Element} element @returns {Element | null} */
        const findScrollRoot = (element) => {
            let node = element.parentElement;
            while (node && node !== document.body && node !== document.documentElement) {
                const style = getComputedStyle(node);
                if (/(auto|scroll)/.test(style.overflowY)) return node;
                node = node.parentElement;
            }
            return document.scrollingElement;
        };

        /** @returns {{turnCount: number, elementCount: number | null, topTurnElementCounts: number[], scrollHeight: number | null, scrollTop: number | null}} */
        const getThreadStats = () => {
            const main = document.querySelector('main');
            const turns = findTurns();
            const scrollRoot = turns[0] ? findScrollRoot(turns[0]) : null;
            return {
                turnCount: turns.length,
                elementCount: main ? main.querySelectorAll('*').length : null,
                topTurnElementCounts: turns.map((turn) => turn.querySelectorAll('*').length)
                    .sort((a, b) => b - a).slice(0, 5),
                scrollHeight: scrollRoot && scrollRoot instanceof Element ? scrollRoot.scrollHeight : null,
                scrollTop: scrollRoot && scrollRoot instanceof Element ? scrollRoot.scrollTop : null
            };
        };

        /** @param {string} message */
        const showFaultNotice = (message) => {
            if (faultNoticeShown) return;
            faultNoticeShown = true;
            const host = document.createElement('div');
            host.id = noticeId;
            const shadow = host.attachShadow({mode: 'open'});
            const style = document.createElement('style');
            style.textContent = ':host { position:fixed; right:14px; bottom:14px; z-index:2147483000;'
                + ' color-scheme:light dark; font:12px/1.5 system-ui,sans-serif; }\n'
                + '.box { max-width:300px; display:flex; align-items:flex-start; gap:8px; padding:10px 12px;'
                + ' border:1px solid #f0a000; border-radius:8px; background:Canvas; color:CanvasText;'
                + ' box-shadow:0 2px 12px #0002; }\n'
                + 'span { flex:1; }\n'
                + 'button { font:inherit; padding:2px 6px; cursor:pointer; }\n'
                + '@media print { :host { display:none; } }';
            const box = document.createElement('div');
            box.className = 'box';
            const text = document.createElement('span');
            text.textContent = message;
            const close = document.createElement('button');
            close.type = 'button';
            close.textContent = '关闭';
            close.addEventListener('click', () => host.remove());
            box.append(text, close);
            shadow.append(style, box);
            (document.body || document.documentElement).append(host);
            window.setTimeout(() => host.remove(), 12000);
        };

        const getDamperSnapshot = () => ({
            installed: damperInstalled,
            damperEnabled: layers.damper,
            mutationObserverWrapped: window.MutationObserver !== NativeMutationObserver,
            resizeObserverWrapped: typeof NativeResizeObserver === 'function'
                && window.ResizeObserver !== NativeResizeObserver,
            moCalls: damperStats.moCalls,
            moConstructs: damperStats.moConstructs,
            moBypassedConstructs: damperStats.moBypassedConstructs,
            moCoalesced: damperStats.moCoalesced,
            moMaxPerSecond: damperStats.moMaxPerSecond,
            roCalls: damperStats.roCalls,
            roConstructs: damperStats.roConstructs,
            roBypassedConstructs: damperStats.roBypassedConstructs,
            roCoalesced: damperStats.roCoalesced,
            roMaxPerSecond: damperStats.roMaxPerSecond,
            attributeWritesSkipped,
            moEditableBypass: damperStats.moEditableBypass,
            roEditableBypass: damperStats.roEditableBypass,
            snapshotStabilizer: {...snapshotStats},
            activeObserverStates: observerStates.size,
            topTargets: Array.from(damperStats.targets.entries())
                .sort((a, b) => b[1] - a[1]).slice(0, 10)
                .map(([target, count]) => ({target, count}))
        });

        // 仅为本地回归提供只读快照；真实 ChatGPT 页面不暴露调试入口。
        if (testUiEnabled) {
            if (!Object.prototype.hasOwnProperty.call(window, '__cgptLongChatLiteTest')) {
                Object.defineProperty(window, '__cgptLongChatLiteTest', {
                    configurable: true,
                    value: {getDamperSnapshot, showFaultNotice,
                        getFeedbackSnapshot: () => ({
                            enabled: feedbackEnabled(),
                            state: feedbackState
                                ? {...feedbackState, days: [...feedbackState.days]}
                                : null,
                            host: Boolean(document.getElementById(feedbackHostId)),
                            forced: feedbackForceTest,
                            dismissed: feedbackDismissed
                        }),
                        showFeedback: () => showFeedbackDialog(),
                        dismissFeedback: () => dismissFeedback(),
                        getDisplaySnapshot: () => ({
                        enabled: displayEnabled,
                        attempts: displayActivationAttempts,
                        error: displayActivationError,
                        twin: Boolean(document.querySelector('[data-lcl-twin]')),
                        activeObserverStates: observerStates.size,
                        healthMisses: displayHealthMisses,
                        observedMainConnected: Boolean(displayObservedMain?.isConnected),
                        displayObserverAttached: Boolean(displayObserver),
                        counters: {...displayCounters}
                    }), maintainParking: () => maintainParking()}
                });
            }
        }

        const updateUi = () => {
            if (!testUiEnabled) return;
            if (!summary || !toggleButton || !damperButton || !contentButton || !layerStatus) return;
            summary.textContent = focusEnabled ? '输入优先：回答已收起'
                : '长对话优化：' + (totalEnabled ? '开' : '关');
            toggleButton.textContent = totalEnabled ? '关闭优化并恢复原状' : '启用优化';
            toggleButton.setAttribute('aria-pressed', String(totalEnabled));
            damperButton.textContent = '观察器抑制：' + (layers.damper ? '开' : '关');
            damperButton.setAttribute('aria-pressed', String(layers.damper));
            contentButton.textContent = '历史消息轻量：' + (layers.contentVisibility ? '开' : '关');
            contentButton.setAttribute('aria-pressed', String(layers.contentVisibility));
            displayButton.textContent = '轻量显示：' + (layers.display ? '开' : '关');
            displayButton.setAttribute('aria-pressed', String(layers.display));
            const displayPart = displayEnabled
                ? '已收起 ' + parkedTurns.size + ' 条，最新回答' + (shieldState ? '已孪生' : '原样')
                    + '（收起 ' + displayCounters.park + ' / 恢复 ' + displayCounters.unpark
                    + ' / 孪生 ' + displayCounters.shield + '）'
                : '轻量显示未启用';
            layerStatus.textContent = '消息 ' + messageCount + ' 个，轻量 ' + marked.size + ' 个；观察器回调 '
                + damperStats.moCalls + '，合并 ' + damperStats.moCoalesced + '，跳过同值属性 '
                + attributeWritesSkipped + ' 次；' + displayPart + '。';
        };

        const removeMarkers = () => {
            for (const [element, original] of marked) {
                element.classList.remove(marker);
                if (original.value) element.style.setProperty(heightProperty, original.value, original.priority);
                else element.style.removeProperty(heightProperty);
                if (!original.hadClass && element.getAttribute('class') === '') element.removeAttribute('class');
                if (!original.hadStyle && element.getAttribute('style') === '') element.removeAttribute('style');
            }
            marked.clear();
        };

        // 原生虚拟化容器：旧属性 data-virtualized-turn-content 已不再出现，新版页面每个回合包在 data-virtualized-turn 里。
        const nativeVirtualizedSelector = '[data-virtualized-turn-content], [data-virtualized-turn]';
        let virtualizedAdapted = false;

        const syncVirtualizedCvStyle = () => {
            const shouldMount = isRealChatGptHost && totalEnabled && virtualizedAdapted
                && CSS.supports('content-visibility', 'auto')
                && CSS.supports('contain-intrinsic-block-size', 'auto 600px');
            if (shouldMount) {
                if (!virtualizedCvStyle.isConnected && document.head) document.head.append(virtualizedCvStyle);
            } else if (virtualizedCvStyle.isConnected) {
                virtualizedCvStyle.remove();
            }
        };

        // 2026-11 起新版 ChatGPT 使用原生虚拟化列表，离屏回合由网页卸载，但视口外仍会保留 2–4 个巨大回合。
        // 实测（2026-12，6acc48b2 / 6b1d13fc）：L1 观察器延迟合并与 L2 动态加减 class 观察器在虚拟化页均无收益，
        // 改由 1 条零 JS 状态机的静态 CSS 给 [data-virtualized-turn] 施加 content-visibility:auto（利用页面原生已设高度），
        // 既避免 0.6.15 动态增删 class 的滚动抖动，又阻断离屏 9k–15k 节点在点击与输入时全树重算。
        const adaptLayersToVirtualized = () => {
            if (virtualizedAdapted || !hasVirtualizedTurns()) return;
            virtualizedAdapted = true;
            if (contentVisibilityEnabled || contentObserver || document.getElementById('cgpt-long-chat-lite-style')) {
                contentObserver?.disconnect();
                contentObserver = null;
                window.clearTimeout(syncTimer);
                syncTimer = 0;
                removeMarkers();
                renderStyle.remove();
                contentVisibilityEnabled = false;
            }
            if (damperInstalled || attributeGuardInstalled || observerStates.size) {
                setDamper(false, false);
            }
            if (isRealChatGptHost) {
                stripExistingThreadReadingAttrs();
                syncVirtualizedCvStyle();
            }
        };

        // 批量读取新容器的高度，再统一写样式，避免交错读写引起反复排版。
        const synchronize = () => {
            adaptLayersToVirtualized();
            syncTimer = 0;
            if (virtualizedAdapted || !totalEnabled || !layers.contentVisibility) return;
            const messages = findTurns();
            messageCount = messages.length;
            const historical = new Set(messages.slice(0, -recentCount));

            // 会话切换、消息删除、容器进入最近四条或落入原生虚拟化回合时，撤销此前的局部标记。
            for (const [element, original] of marked) {
                if (historical.has(element) && element.isConnected && !element.closest(nativeVirtualizedSelector)) continue;
                element.classList.remove(marker);
                if (original.value) element.style.setProperty(heightProperty, original.value, original.priority);
                else element.style.removeProperty(heightProperty);
                if (!original.hadClass && element.getAttribute('class') === '') element.removeAttribute('class');
                if (!original.hadStyle && element.getAttribute('style') === '') element.removeAttribute('style');
                marked.delete(element);
            }
            /** @type {Array<{element: HTMLElement, height: number}>} */
            const pending = [];
            for (const element of historical) {
                if (!(element instanceof HTMLElement) || marked.has(element)) continue;
                // 已有原生虚拟化或隐藏机制的容器交给网页处理，不强行展开或接管。
                // 新版页面（2026-11 起）屏幕外回合已被虚拟列表卸载；再给已挂载的回答打 content-visibility，
                // 滚动时窗口一移动就整棵子树重算样式（实测 6b1d13fc 样式重算 ×3.6、卡顿 +60%），没有收益。
                if (element.closest(nativeVirtualizedSelector)) continue;
                const computed = getComputedStyle(element);
                if (computed.contentVisibility === 'auto' || computed.contentVisibility === 'hidden') continue;
                const height = element.getBoundingClientRect().height
                    - (parseFloat(computed.paddingTop) || 0) - (parseFloat(computed.paddingBottom) || 0)
                    - (parseFloat(computed.borderTopWidth) || 0) - (parseFloat(computed.borderBottomWidth) || 0);
                if (height > 0) pending.push({element, height});
            }
            for (const {element, height} of pending) {
                marked.set(element, {value: element.style.getPropertyValue(heightProperty),
                    priority: element.style.getPropertyPriority(heightProperty),
                    hadStyle: element.hasAttribute('style'), hadClass: element.hasAttribute('class')});
                element.style.setProperty(heightProperty, height.toFixed(2) + 'px');
                element.classList.add(marker);
            }
            if (status) {
                status.textContent = messageCount === 0 ? '未识别消息结构，未修改消息。'
                    : '消息容器 ' + messageCount + ' 个，优化 ' + marked.size + ' 个；最近 ' + recentCount + ' 个保持原样。';
            }
            updateUi();
        };

        /** @param {boolean} nextEnabled @param {boolean} persist */
        const setContentVisibility = (nextEnabled, persist = true) => {
            if (recording) return;
            if (persist) {
                layers.contentVisibility = nextEnabled;
                saveLayerState();
            }
            const active = nextEnabled && totalEnabled;
            if (active) {
                if (!document.getElementById('cgpt-long-chat-lite-style')) document.head.append(renderStyle);
                if (!contentObserver) {
                    // 本项目自己的观察器使用原生构造器，避免被 L1 合并影响窗口移动。
                    contentObserver = new NativeMutationObserver((records) => {
                        if (!totalEnabled || !layers.contentVisibility || syncTimer) return;
                        const boundaryChanged = records.some((record) =>
                            [...record.addedNodes, ...record.removedNodes].some((node) => node instanceof Element
                                && (node.matches(messageSelector) || node.querySelector(messageSelector))));
                        if (boundaryChanged) syncTimer = window.setTimeout(synchronize, 120);
                    });
                    contentObserver.observe(document.body, {childList: true, subtree: true});
                }
                contentVisibilityEnabled = true;
                syncTimer = window.setTimeout(synchronize, 120);
            } else {
                contentObserver?.disconnect();
                contentObserver = null;
                window.clearTimeout(syncTimer);
                syncTimer = 0;
                removeMarkers();
                renderStyle.remove();
                contentVisibilityEnabled = false;
                if (status) status.textContent = '已恢复原状；消息观察器已停止。';
            }
            updateUi();
        };

        /** @param {boolean} on @param {boolean} force */
        const setFocusEnabled = (on, force = false) => {
            if (recording && !force) return;
            focusEnabled = on;
            if (focusEnabled) document.head.append(focusStyle);
            else focusStyle.remove();
            if (focusButton) {
                focusButton.textContent = focusEnabled ? '恢复完整回答' : '输入优先：临时收起回答';
                focusButton.setAttribute('aria-pressed', String(focusEnabled));
            }
            if (focusDescription) {
                focusDescription.textContent = focusEnabled ? '回答已暂时收起；Ctrl+F 会先恢复全文。'
                    : '默认关闭；只在输入或操作菜单时临时收起回答。';
            }
            updateUi();
        };

        /** @param {boolean} on */
        const setTotalEnabled = (on) => {
            if (recording) return;
            totalEnabled = on;
            if (!on) {
                if (focusEnabled) setFocusEnabled(false);
                // 停用总开关时一并释放模态护盾、虚拟 hidden、按需滚动锁与滑块拖拽合并监听，避免残留遮罩或捕获监听。
                bodyPeLocked = false;
                virtualBodyPe = '';
                restoreAllVirtualHidden();
                setVirtualBodyScrollLock(null);
                syncModalPeShield();
                resetDilSliderCoalescing();
                setContentVisibility(layers.contentVisibility, false);
                setDamper(layers.damper, false);
                setDisplayEnabled(layers.display, false);
                syncVirtualizedCvStyle();
            } else {
                setDamper(layers.damper, false);
                setContentVisibility(layers.contentVisibility, false);
                setDisplayEnabled(layers.display, false);
                syncVirtualizedCvStyle();
            }
            updateUi();
        };

        // 控件使用独立样式边界，不更改 ChatGPT 的输入框、按钮或消息内容。
        const panelStyle = ':host { position:fixed; right:12px; top:78px; z-index:2147483000;'
            + ' color-scheme:light dark; font:12px/1.5 system-ui,sans-serif; }\n'
            + 'details { max-width:260px; border:1px solid #8886; border-radius:10px;'
            + ' background:Canvas; color:CanvasText; box-shadow:0 2px 10px #0001; }\n'
            + 'summary { padding:7px 10px; cursor:pointer; user-select:none; }\n'
            + 'section { padding:0 10px 10px; display:grid; gap:7px; }\n'
            + 'button { font:inherit; padding:5px 8px; cursor:pointer; }\n'
            + 'p { margin:0; overflow-wrap:anywhere; }\n'
            + '@media print { :host { display:none; } }';
        const renderStyle = document.createElement('style');
        renderStyle.id = 'cgpt-long-chat-lite-style';
        renderStyle.textContent = 'main .' + marker + ' { content-visibility:auto !important;'
            + ' contain-intrinsic-block-size:auto var(' + heightProperty + ', 600px) !important; }\n'
            + 'main .' + marker + ':hover, main .' + marker + ':focus-within,\n'
            + 'main .' + marker + ':has([contenteditable="true"]:not(.ProseMirror[contenteditable="true"][role="textbox"])),\n'
            + 'main .' + marker + ':has([aria-expanded="true"]),\n'
            + 'main .' + marker + ':has([role="dialog"]), main .' + marker + ':has([role="menu"]) { content-visibility:visible !important; }\n'
            + '@media print { main .' + marker + ' { content-visibility:visible !important; } }';
        const focusStyle = document.createElement('style');
        focusStyle.id = 'cgpt-long-chat-lite-focus-style';
        focusStyle.textContent = 'main [data-chatgpt-search-unit-key$=":assistant"],'
            + ' main [data-message-author-role="assistant"] { display:none !important; }';
        // 原生虚拟化回合静态隔离样式（仅真实 chatgpt.com 挂载）：零 JS、零 :has()、打印时自动还原 visible。
        const virtualizedCvStyle = document.createElement('style');
        virtualizedCvStyle.id = 'cgpt-lcl-virtualized-cv-style';
        virtualizedCvStyle.textContent = '[data-virtualized-turn] { content-visibility:auto !important;'
            + ' contain-intrinsic-block-size:auto 1500px !important; }\n'
            + '@media print { [data-virtualized-turn] { content-visibility:visible !important; } }';

        // 轻量显示：旧回答泊车 + 最新回答静态孪生 + 块级延迟渲染。
        // 只在真实 ChatGPT 页面启用；本地普通夹具不会触发，显示层专项夹具会显式开启。
        /** @type {{turn: HTMLElement, clone: HTMLElement, signature: number, turnHeight: number, displayValue: string, displayPriority: string, messageId: string} | null} */
        let shieldState = null;
        /** @type {Map<HTMLElement, {placeholder: HTMLElement, observer: IntersectionObserver | null, displayValue: string, displayPriority: string}>} */
        const parkedTurns = new Map();
        /** @type {Element | null} */
        let displayScrollRoot = null;
        /** @type {MutationObserver | null} */
        let displayObserver = null;
        /** @type {Element | null} */
        let displayObservedMain = null;
        let displayInterval = 0;
        let displayScrollTimer = 0;
        let displayHealthTimer = 0;
        let displayHealthCheckTimer = 0;
        let displayHealthMisses = 0;
        let displayEnabled = false;
        let displayPausedUntil = 0;
        let displayActivationTimer = 0;
        let displayCandidateSize = 0;
        let displayStableChecks = 0;
        let displayActivationAttempts = 0;
        let displayActivationError = '';
        let displayNextAttemptAt = 0;
        let autoRestoreParked = true;
        let displayScrollingUntil = 0;
        // 内容增长检测：只在原回答真的比孪生更长时撤销孪生。
        // 页面在回答被隐藏后会做一次懒渲染收缩，长度会短暂变小；只比较「超过建孪生时的长度」可避免自激循环。
        let shieldContentLength = 0;
        let shieldAllowedAt = 0;
        let contentCheckTimer = 0;
        /** @type {MutationObserver | null} */
        let growthObserver = null;
        // 交互回答专注模式：在回答内的输入框里打字时，把其它回答临时收起（等高占位）并隐藏静态孪生，
        // 让页面每次按键的样式重算只覆盖正在编辑的这一条。
        /** @type {HTMLElement | null} */
        let focusModeTurn = null;
        /** @type {{turn: HTMLElement, placeholder: HTMLElement, displayValue: string, displayPriority: string}[]} */
        let focusParked = [];
        // 记录「被专注模式隐藏的那个副本元素」本身，而不是布尔标志：
        // 副本在退出瞬间可能已脱离 DOM，布尔标志会漏恢复，之后 repair 把它插回就带着
        // display:none，最新回答会整条空白。
        /** @type {HTMLElement | null} */
        let focusHiddenTwin = null;
        let focusRestoreTimer = 0;
        // 输入与点击期间让路：按键/合成输入后 300ms、真实页点击后 800ms 内跳过后台刷新与健康检查，避免抢主线程或触发同步回流。
        let inputBusyUntil = 0;
        for (const type of ['keydown', 'input', 'compositionstart', 'compositionupdate']) {
            document.addEventListener(type, () => {
                const until = performance.now() + 300;
                if (until > inputBusyUntil) inputBusyUntil = until;
            }, {capture: true, passive: true});
        }
        if (isRealChatGptHost) {
            for (const type of ['pointerdown', 'click']) {
                document.addEventListener(type, () => {
                    const until = performance.now() + 800;
                    if (until > inputBusyUntil) inputBusyUntil = until;
                }, {capture: true, passive: true});
            }
        }
        const displayCounters = {
            shield: 0, unshield: 0, park: 0, unpark: 0, refresh: 0, reattach: 0,
            contentUnshield: 0, focusEnter: 0, focusExit: 0,
            // 点击转发观测：主路径成功 / 兜底重试成功 / 最终丢弃（不点击）
            forwardFirst: 0, forwardRetry: 0, forwardDropped: 0, forwardRelease: 0
        };
        // 最近一次被「放出来」让用户操作的回答：期间用户在原节点上动手就持续续期，避免 10 秒后被打断。
        /** @type {HTMLElement | null} */
        let releasedTurn = null;

        const isChatGptHost = () => location.hostname === 'chatgpt.com' || location.hostname.endsWith('.chatgpt.com')
            || testDisplayEnabled;

        // 2026-11 新版页面把回合移进 [data-virtualized-turn] 虚拟化列表：离屏回合会被卸载，
        // data-chatgpt-search-unit-key 退化成 fallback-turn-N（重挂后 N 会变），
        // 稳定身份要看 data-chatgpt-search-message-ids / data-turn-key；
        // 角色也从 data-message-author-role 改成 h4[data-conversation-role] 或 key 后缀。
        /** @param {HTMLElement} turn @returns {'assistant' | 'user' | ''} */
        const turnRole = (turn) => {
            const key = turn.getAttribute('data-chatgpt-search-unit-key');
            if (key) {
                const suffix = key.slice(key.lastIndexOf(':') + 1);
                if (suffix === 'assistant' || suffix === 'user') return suffix;
            }
            const label = turn.querySelector('h4[data-conversation-role]');
            const role = label?.getAttribute('data-conversation-role')
                || turn.getAttribute('data-message-author-role')
                || turn.querySelector('[data-message-author-role]')?.getAttribute('data-message-author-role')
                || '';
            return role === 'assistant' || role === 'user' ? role : '';
        };

        /** @param {HTMLElement} turn @returns {string} */
        const turnId = (turn) => {
            const ids = turn.getAttribute('data-chatgpt-search-message-ids');
            if (ids) {
                const first = ids.trim().split(/\s+/)[0];
                if (first) return first;
            }
            const keyed = turn.closest('[data-turn-key]');
            if (keyed instanceof HTMLElement) return keyed.getAttribute('data-turn-key') || '';
            return turn.getAttribute('data-chatgpt-search-unit-key') || '';
        };

        /** @param {Element} element @returns {boolean} */
        const isVirtualizedTurn = (element) => Boolean(element.closest('[data-virtualized-turn]'));
        // 网页自己的虚拟化会卸载离屏内容；脚本再停车 / 打 content-visibility 只会和它抢高度。
        const hasVirtualizedTurns = () => Boolean(document.querySelector('[data-virtualized-turn]'));

        const getAssistantTurns = () => findTurns().filter((turn) => turnRole(turn) === 'assistant');

        const hasAssistantTurns = () => isChatGptHost() && getAssistantTurns().length > 0;

        // 写作块：新版 ChatGPT 把回答正文渲染在可编辑的 ProseMirror 里。克隆时把它降级为
        // 只读预览，用户点进去时再放出原节点，这样这类回答也能享受静态副本优化。
        const writingBlockSelector = '.ProseMirror[contenteditable="true"][role="textbox"]';
        const readOnlyBlockSelector = '[data-lcl-readonly]';

        // 2026-11 新版页面的身份属性：副本必须全部剥掉，否则同一 message id 在 DOM 里出现两次，
        // 复制/引用/选中浮层可能定位到副本上（data-selected-text-overlay-target 是 React 内部 id）。
        const cloneIdentityAttrs = [
            'data-chatgpt-search-unit-key', 'data-chatgpt-search-message-ids', 'data-content-search-unit-key',
            'data-message-author-role', 'data-dil-message-id', 'data-dil-source-message-id',
            'data-chatgpt-selection-message-id', 'data-chatgpt-selection-conversation-id',
            'data-selected-text-overlay-target', 'data-response-body', 'data-chatgpt-copy-reference',
            'data-chatgpt-agent-turn-start'
        ];
        const cloneIdentityAttrSelector = cloneIdentityAttrs.map((attribute) => '[' + attribute + ']').join(',');

        // 含「复制后必然失效」内容的回答不建静态副本：
        // - 输入控件：副本里打不了字；
        // - 拖曳型控件：副本没有 React 事件绑定，拖拽无法靠 click 转发；
        // - iframe/canvas/video：克隆会重新加载 / 变空白 / 点击失效。
        // 写作块是例外：降级成只读预览后可以安全克隆，点击时再放出原节点。
        // 引用角标 span[role=button] 不属于这一类：点击时语义定位后转发，弹层位置正确。
        // 并入同一入口（而非新增判断），刷新与健康检查会自动保持一致。
        // 记录因静态副本撑高虚拟化页面而离底的原节点，避免反复克隆/撤销。
        /** @type {WeakSet<HTMLElement>} */
        const cloneOffBottomTurns = new WeakSet();
        /** @param {HTMLElement} turn @returns {boolean} */
        const hasUncloneableContent = (turn) => cloneOffBottomTurns.has(turn) || Boolean(turn.querySelector(
            'input:not([type="hidden"]), textarea, select,'
            + ' [contenteditable]:not([contenteditable="false"]):not(.ProseMirror[contenteditable="true"][role="textbox"]),'
            + ' [role="slider"], [role="spinbutton"], [role="scrollbar"], [draggable="true"],'
            + ' [data-client-defined-widget], [role="tablist"], [role="combobox"],'
            + ' iframe, canvas, video, audio, embed, object'));

        // 停车阈值要判断整条会话的规模；全树计数是 16k 级数组，不能每次刷新或定时重算。
        // 只在「回答数量变化」时重算一次：新回答到达才可能改变会话规模。
        let threadSizeCache = 0;
        let threadSizeTurns = -1;
        const getThreadSize = () => {
            const assistants = getAssistantTurns();
            if (assistants.length === threadSizeTurns) return threadSizeCache;
            const main = document.querySelector('main');
            const twin = main?.querySelector('[data-lcl-twin]');
            const twinNodes = twin ? twin.querySelectorAll('*').length + 1 : 0;
            threadSizeCache = main ? main.querySelectorAll('*').length - twinNodes : 0;
            threadSizeTurns = assistants.length;
            return threadSizeCache;
        };

        // 最新回答始终使用静态副本；旧回答只在确实会拖慢页面的多回答会话里收起。
        const shouldParkOldAnswers = () => {
            // 原生虚拟化已经卸载离屏回合：再停车既不会触发，也会和 contain:size 抢高度。
            if (hasVirtualizedTurns()) return false;
            const assistants = getAssistantTurns();
            if (assistants.length < 2) return false;
            if (getThreadSize() >= 5000) return true;
            return assistants.slice(0, -1).some((turn) => turn.querySelectorAll('*').length >= 1500);
        };

        /** @param {HTMLElement} turn */
        const isStreamingTurn = (turn) => turn.getAttribute('aria-busy') === 'true'
            || Boolean(turn.querySelector('[data-result-streaming], [data-message-streaming], [data-streaming="true"], .result-streaming, .streaming'));

        // 新版页面在流式输出时不再给回答节点挂 aria-busy/data-streaming；唯一稳定信号是输入区的「停止」按钮。
        // 只认消息子树之外、且真实可见的按钮，避免克隆内容或回答内同名按钮造成误判。
        const isPageGenerating = () => {
            const buttons = document.querySelectorAll('button[aria-label="停止"], button[aria-label="Stop"],'
                + ' button[aria-label="Stop generating"], button[data-testid="stop-button"],'
                + ' button[data-testid="composer-stop-button"]');
            for (const button of buttons) {
                if (button.closest('[data-lcl-twin], [data-chatgpt-search-unit-key], [data-message-author-role],'
                    + ' [data-testid^="conversation-turn-"]')) continue;
                if (button.getClientRects().length) return true;
            }
            return false;
        };

        // 2026-11 新版页面给每个回合加了 data-talvt-turn-state；complete 表示已结束。
        // 只有已知的进行中取值才当成生成中，未知取值不改变原有判断。
        const generatingTurnStates = new Set(['streaming', 'generating', 'loading', 'pending', 'in_progress']);
        /** @param {HTMLElement} turn @returns {string} */
        const turnGenerationState = (turn) => {
            const host = turn.closest('[data-talvt-turn-state]');
            return host instanceof HTMLElement ? (host.getAttribute('data-talvt-turn-state') || '') : '';
        };

        // 第二重保险：即使所有标记都失效，只要最新回答的文字在最近 3 秒内增长过，就仍视为生成中。
        // 用历史最大值比较，避免页面隐藏回答后的懒渲染收缩被误判成「没有增长」。
        /** @type {HTMLElement | null} */
        let growthTurn = null;
        let growthMaxLength = 0;
        let growthAt = -Infinity;
        let stopButtonSeenAt = -Infinity;
        // 最后一次增长发生在「停止按钮最后出现 + 800ms」内，说明生成刚结束，用短窗口；
        // 之后仍有增长，说明可能是没有按钮的生成（或选择器失配），回到 3 秒兜底。
        const growthWindowMs = () => (growthAt <= stopButtonSeenAt + 800 ? 800 : 3000);
        /** @param {HTMLElement} latest */
        const isLatestGenerating = (latest) => {
            if (!latest) return false;
            // 即使停止按钮命中，也持续更新增长基线：按钮消失后窗口从最后一次真实增长算起，
            // 而不是从「按钮消失后的第一次采样」算起。
            const length = (latest.textContent ?? '').length;
            if (latest !== growthTurn) {
                // 切换回答/会话时只重置基线，不把两个不同回答的长度差算成「增长」。
                growthTurn = latest;
                growthMaxLength = length;
            } else if (length > growthMaxLength) {
                growthMaxLength = length;
                growthAt = performance.now();
            }
            if (isStreamingTurn(latest)) return true;
            if (generatingTurnStates.has(turnGenerationState(latest))) return true;
            if (isPageGenerating()) {
                stopButtonSeenAt = performance.now();
                return true;
            }
            return performance.now() - growthAt < growthWindowMs();
        };

        const ensureDisplayScrollRoot = () => {
            if (displayScrollRoot?.isConnected) return displayScrollRoot;
            const first = getAssistantTurns()[0];
            displayScrollRoot = first ? findScrollRoot(first) : document.querySelector('.thread-scroll-container');
            return displayScrollRoot;
        };

        /** @param {HTMLElement} clone */
        const remapCloneIds = (clone) => {
            /** @type {Map<string, string>} */
            const ids = new Map();
            let index = 0;
            for (const element of clone.querySelectorAll('[id]')) {
                const oldId = element.id;
                if (!oldId) continue;
                const newId = 'cgpt-lcl-twin-' + (index++);
                ids.set(oldId, newId);
                element.id = newId;
            }
            if (!ids.size) return;
            for (const element of clone.querySelectorAll('[for], [aria-labelledby], [aria-describedby], [aria-controls], [aria-owns], [headers]')) {
                for (const attribute of ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'headers']) {
                    const value = element.getAttribute(attribute);
                    if (!value) continue;
                    const mapped = value.split(/\s+/).map((part) => ids.get(part) ?? part).join(' ');
                    if (mapped !== value) element.setAttribute(attribute, mapped);
                }
            }
            for (const anchor of clone.querySelectorAll('a[href^="#"]')) {
                const href = anchor.getAttribute('href');
                const oldId = href?.slice(1);
                const newId = oldId ? ids.get(oldId) : null;
                if (newId) anchor.setAttribute('href', '#' + newId);
            }
        };

        /** @param {HTMLElement} clone */
        const applyCloneBlockVisibility = (clone) => {
            /** @param {HTMLElement} element @param {number} depth @returns {HTMLElement | null} */
            const walk = (element, depth) => {
                if (depth > 10) return null;
                /** @type {HTMLElement | null} */
                let best = null;
                const rect = element.getBoundingClientRect();
                if (rect.height > 3000 && element.children.length >= 20) best = element;
                for (const child of element.children) {
                    if (!(child instanceof HTMLElement)) continue;
                    const found = walk(child, depth + 1);
                    if (found && (!best || found.children.length > best.children.length)) best = found;
                }
                return best;
            };
            const container = walk(clone, 0);
            if (!container) return 0;
            let count = 0;
            for (const element of container.children) {
                if (!(element instanceof HTMLElement)) continue;
                const rect = element.getBoundingClientRect();
                if (rect.height < 16) continue;
                const display = getComputedStyle(element).display;
                if (display === 'inline' || display === 'contents') continue;
                element.style.setProperty('contain-intrinsic-block-size', 'auto ' + rect.height.toFixed(2) + 'px', 'important');
                element.style.setProperty('content-visibility', 'auto', 'important');
                count += 1;
            }
            return count;
        };

        // 页面在回答被隐藏后会做一次懒渲染收缩（节点数上下浮动百余），所以只在
        // 「原回答文本比建孪生时更长」时才撤销孪生，避免隐藏/恢复自激循环。
        const checkContentGrowth = () => {
            contentCheckTimer = 0;
            if (!shieldState) return;
            const length = (shieldState.turn.textContent ?? '').length;
            if (length <= shieldContentLength) return;
            unshieldTurn();
            shieldAllowedAt = performance.now() + 2000;
            displayCounters.contentUnshield += 1;
        };

        /** @param {HTMLElement} turn */
        const watchContentGrowth = (turn) => {
            unwatchContentGrowth();
            growthObserver = new NativeMutationObserver(() => {
                if (contentCheckTimer) return;
                contentCheckTimer = window.setTimeout(checkContentGrowth, 120);
            });
            // 只观察节点增删：流式追加与页面重渲染都会新增节点，不必额外监听字符数据。
            growthObserver.observe(turn, {childList: true, subtree: true});
        };

        const unwatchContentGrowth = () => {
            growthObserver?.disconnect();
            growthObserver = null;
            if (contentCheckTimer) {
                window.clearTimeout(contentCheckTimer);
                contentCheckTimer = 0;
            }
        };

        // 转发与校验共用的可交互元素选择器。补齐 role 系列与 label：
        // 0.6.1 只认 a/button/[role=button]/summary，会漏掉单选、标签、菜单项、Tabs。
        const interactiveSelector = 'a, button, summary, label, input, textarea, select,'
            + ' [role="button"], [role="link"], [role="radio"], [role="checkbox"], [role="switch"],'
            + ' [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"],'
            + ' [role="option"], [role="treeitem"], [role="combobox"]';

        /** @param {Element} element */
        const normalizeText = (element) => (element.textContent || '').replace(/\s+/g, ' ').trim();

        // 不上 id（副本已重映射）、不上 aria-checked/disabled（隐藏期可能过期）。
        /** @param {Element} element */
        const interactiveFingerprint = (element) => [
            element.tagName,
            element.getAttribute('role') || '',
            element.getAttribute('aria-label') || '',
            (element.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80)
        ].join('|');

        // 语义定位：**全文一致 + 全部可交互元素指纹序列一致** 才允许按序号反查。
        // 单看数量/单个指纹挡不住「题干已换、选项文本相同」的误选（判断题尤其危险）。
        /** @param {Element} clone @param {HTMLElement | null} turn @param {Element} target @returns {HTMLElement | null} */
        const resolveOriginalNode = (clone, turn, target) => {
            if (!turn || !turn.isConnected) return null;
            if (normalizeText(clone) !== normalizeText(turn)) return null;
            const from = clone.querySelectorAll(interactiveSelector);
            const to = turn.querySelectorAll(interactiveSelector);
            if (from.length === 0 || from.length !== to.length) return null;
            for (let index = 0; index < from.length; index += 1) {
                if (interactiveFingerprint(from[index]) !== interactiveFingerprint(to[index])) return null;
            }
            const position = Array.prototype.indexOf.call(from, target);
            if (position < 0) return null;
            const candidate = to[position];
            return candidate instanceof HTMLElement && candidate.isConnected ? candidate : null;
        };

        // 只有「控件带状态属性、普通 click 之后状态没变」才补发指针序列。
        // 补发里**不再发 click**，避免「提交答案」这类按钮被激活两次。
        /** @param {HTMLElement} element */
        const activateElement = (element) => {
            const stateAttr = element.hasAttribute('aria-expanded') ? 'aria-expanded'
                : element.getAttribute('role') === 'tab' ? 'aria-selected'
                    : null;
            if (!stateAttr) {
                element.focus({preventScroll: true});
                element.click();
                return;
            }
            const before = element.getAttribute(stateAttr);
            element.focus({preventScroll: true});
            element.click();
            // React 18 的离散事件在微任务里提交：click() 之后同步读属性拿到的还是旧值，
            // 直接判断会让「同时响应 click 与 pointerdown」的控件被切换两次（开了又关）。
            // 因此延迟一拍再判断，且只在状态确实没变时才补发指针序列。
            window.setTimeout(() => {
                if (!element.isConnected) return;
                if (element.getAttribute(stateAttr) !== before) return;
                const rect = element.getBoundingClientRect();
                const base = {
                    bubbles: true, cancelable: true, composed: true,
                    clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
                    button: 0
                };
                element.dispatchEvent(new PointerEvent('pointerdown', {...base, buttons: 1, pointerType: 'mouse', isPrimary: true}));
                element.dispatchEvent(new MouseEvent('mousedown', {...base, buttons: 1}));
                element.dispatchEvent(new PointerEvent('pointerup', {...base, buttons: 0, pointerType: 'mouse', isPrimary: true}));
                element.dispatchEvent(new MouseEvent('mouseup', {...base, buttons: 0}));
            }, 50);
        };

        // 副本重建前的安全闸。三件事都不能重建：
        // ① 弹层开着（锚点消失会让弹层跳位或关闭）；② 焦点在回答内（用户可能正在用键盘操作）；
        // ③ 用户正在原节点上操作（按下与抬起之间重建会让这次点击丢失）。
        /** @param {HTMLElement | null} turn */
        const hasOpenPopupOutside = (turn) => {
            if (!turn || !turn.isConnected) return false;
            for (const trigger of turn.querySelectorAll('[aria-expanded="true"][aria-controls]')) {
                const id = trigger.getAttribute('aria-controls');
                if (!id) continue;
                const popup = document.getElementById(id);
                if (popup && !turn.contains(popup)) return true;
            }
            return false;
        };

        // 是否处于「键盘操作」上下文：不依赖 :focus-visible 对脚本 focus() 的继承规则
        // （那是浏览器实现细节，实测不确定，可能让副本永远建不回来）。
        let keyboardIntentUntil = 0;
        document.addEventListener('pointerdown', () => { keyboardIntentUntil = 0; }, {capture: true, passive: true});
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Tab' || event.key === 'Enter' || event.key === ' '
                || event.key.startsWith('Arrow')) {
                keyboardIntentUntil = performance.now() + 1500;
            }
        }, {capture: true, passive: true});

        /** @param {HTMLElement | null} turn @returns {boolean} 焦点是否在该回答内的可编辑区。 */
        const isEditingInside = (turn) => {
            if (!turn) return false;
            const active = document.activeElement;
            return active instanceof HTMLElement && active !== turn && turn.contains(active)
                && Boolean(active.closest('input, textarea, select, [contenteditable="true"]'));
        };

        /**
         * 用户在原回答里有未折叠的选区（正在拖选、准备复制或引用）。
         * 此时建副本会把原节点隐藏，选区随之从屏幕上消失、浮层也会缺项；等选区清掉再建。
         * @param {HTMLElement | null} turn
         * @returns {boolean}
         */
        const hasSelectionInside = (turn) => {
            if (!turn || !turn.isConnected) return false;
            const selection = window.getSelection();
            if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
            const {anchorNode, focusNode} = selection;
            return Boolean((anchorNode && turn.contains(anchorNode)) || (focusNode && turn.contains(focusNode)));
        };

        /**
         * 把副本里的写作块降级为只读预览，并记录序号供释放时反查。
         * @param {HTMLElement} clone
         */
        const downgradeWritingBlocks = (clone) => {
            const blocks = clone.querySelectorAll(writingBlockSelector);
            let index = 0;
            for (const block of blocks) {
                block.removeAttribute('contenteditable');
                block.removeAttribute('aria-multiline');
                block.removeAttribute('aria-placeholder');
                block.removeAttribute('spellcheck');
                block.removeAttribute('autocorrect');
                block.removeAttribute('autocapitalize');
                block.removeAttribute('data-placeholder');
                // 去掉 ProseMirror 的编辑态类，避免副本看起来可编辑。
                block.classList.remove('ProseMirror-focused', 'ProseMirror-hideselection', 'ProseMirror-selectednode');
                block.setAttribute('data-lcl-readonly', '1');
                block.setAttribute('data-lcl-readonly-index', String(index++));
                block.setAttribute('role', 'group');
                block.setAttribute('aria-label', '写作块（只读预览，点击或按 Enter 进入编辑）');
                block.setAttribute('tabindex', '0');
            }
        };

        /**
         * 放出原节点并把焦点交给对应的原编辑器。
         * @param {HTMLElement} clone @param {Element} block @param {{x: number, y: number} | null} point
         */
        const releaseWritingBlock = (clone, block, point) => {
            const activeState = shieldState;
            if (!activeState || activeState.clone !== clone) return;
            const index = Number(block.getAttribute('data-lcl-readonly-index') || 0);
            const {turn} = activeState;
            shieldAllowedAt = Math.max(shieldAllowedAt, performance.now() + 10000);
            releasedTurn = turn;
            unshieldTurn();
            if (!turn.isConnected) return;
            const editors = turn.querySelectorAll(writingBlockSelector);
            /** @type {Element | undefined} */
            let editor = editors[index];
            if (!(editor instanceof HTMLElement)) {
                // 原节点可能已被 React 替换：退回当前最后一条回答里的同序号写作块。
                const liveTurn = getAssistantTurns().slice(-1)[0];
                const fallback = liveTurn && liveTurn !== turn
                    ? liveTurn.querySelectorAll(writingBlockSelector)[index]
                    : undefined;
                if (fallback instanceof HTMLElement) editor = fallback;
            }
            if (!(editor instanceof HTMLElement)) return;
            editor.focus({preventScroll: true});
            if (!point || typeof document.caretRangeFromPoint !== 'function') return;
            const range = document.caretRangeFromPoint(point.x, point.y);
            if (!range || !editor.contains(range.startContainer)) return;
            const selection = window.getSelection();
            if (!selection) return;
            selection.removeAllRanges();
            selection.addRange(range);
        };

        /** @param {HTMLElement | null} turn @returns {boolean} */
        const canShieldNow = (turn) => {
            if (performance.now() < shieldAllowedAt) return false;
            if (isEditingInside(turn)) return false;
            if (hasSelectionInside(turn)) return false;
            if (hasOpenPopupOutside(turn)) return false;
            if (performance.now() < keyboardIntentUntil
                && turn && turn.isConnected && turn.contains(document.activeElement)) return false;
            return true;
        };

        // 用户在「已放出的回答」上继续操作时，持续续期，避免到 10 秒被打断。
        document.addEventListener('pointerdown', (event) => {
            if (!(event.target instanceof Node)) return;
            if (releasedTurn && releasedTurn.isConnected && releasedTurn.contains(event.target)) {
                shieldAllowedAt = Math.max(shieldAllowedAt, performance.now() + 10000);
            }
        }, {capture: true, passive: true});
        // 键盘输入与焦点落在放出中的回答里也要续期：否则长文本写到一半，压制期一过就会被重新隐藏。
        for (const type of ['keydown', 'input', 'focusin']) {
            document.addEventListener(type, () => {
                const active = document.activeElement;
                if (releasedTurn && releasedTurn.isConnected && active instanceof Node
                    && releasedTurn.contains(active)) {
                    shieldAllowedAt = Math.max(shieldAllowedAt, performance.now() + 10000);
                }
            }, {capture: true, passive: true});
        }

        /** @param {HTMLElement} turn */
        const shieldTurn = (turn) => {
            if (!turn.isConnected) return;
            // 先判断再克隆：否则 iframe 会先被克隆触发重新加载，随后才被撤销。
            if (hasUncloneableContent(turn)) return;
            // 用户正在该回答里编写：保留原节点，避免把输入焦点和 IME 组字打断。
            if (isEditingInside(turn)) return;
            if (shieldState?.turn === turn && shieldState.clone.isConnected) return;
            unshieldTurn();
            const parent = turn.parentElement;
            if (!parent) return;
            // 若该回答正被专注模式收起，必须先放出来再克隆：
            // 否则 cloneNode 会把收起时加的 display:none !important 一起复制给副本，
            // 原节点与副本同时隐藏 → 这条回答永久空白。
            const focusEntryIndex = focusParked.findIndex((entry) => entry.turn === turn);
            if (focusEntryIndex >= 0) {
                const [focusEntry] = focusParked.splice(focusEntryIndex, 1);
                focusEntry.placeholder.remove();
                if (focusEntry.displayValue) turn.style.setProperty('display', focusEntry.displayValue, focusEntry.displayPriority);
                else turn.style.removeProperty('display');
            }
            const displayValue = turn.style.getPropertyValue('display');
            const displayPriority = turn.style.getPropertyPriority('display');
            const turnHeight = turn.getBoundingClientRect().height;
            const signature = turn.textContent?.length ?? 0;
            // 虚拟化页面在底部建副本：记录建副本前的底位，插入副本后若同步离底，说明是副本撑高了页面。
            const virtualizedBeforeShield = hasVirtualizedTurns();
            const atBottomBeforeShield = virtualizedBeforeShield && atScrollBottom();
            shieldContentLength = signature;
            watchContentGrowth(turn);
            const clone = /** @type {HTMLElement} */ (turn.cloneNode(true));
            clone.setAttribute('data-lcl-twin', '1');
            for (const element of [clone, ...clone.querySelectorAll(cloneIdentityAttrSelector)]) {
                for (const attribute of cloneIdentityAttrs) element.removeAttribute(attribute);
            }
            clone.removeAttribute('data-testid');
            for (const element of clone.querySelectorAll('[data-testid^="conversation-turn-"]')) {
                element.removeAttribute('data-testid');
            }
            remapCloneIds(clone);
            // 写作块在副本里只能当只读预览：保留文字与样式，去掉可编辑语义。
            downgradeWritingBlocks(clone);
            // 重建时若焦点在回答内，按子节点索引把焦点交给副本，避免焦点掉到 BODY
            // （键盘用户 Tab 后停顿、或鼠标转发后焦点留在原节点都会触发）。
            /** @type {number[] | null} */
            let focusPath = null;
            const focused = document.activeElement;
            if (focused instanceof HTMLElement && focused !== turn && turn.contains(focused)) {
                focusPath = [];
                for (let node = /** @type {HTMLElement | null} */ (focused); node && node !== turn; node = node.parentElement) {
                    focusPath.unshift(Array.prototype.indexOf.call(node.parentElement?.children ?? [], node));
                }
            }
            parent.insertBefore(clone, turn.nextSibling);
            turn.style.setProperty('display', 'none', 'important');
            if (focusPath) {
                /** @type {Element | undefined} */
                let mirror = clone;
                for (const index of focusPath) mirror = mirror?.children[index];
                if (mirror instanceof HTMLElement) mirror.focus({preventScroll: true});
            }
            turn.dataset.lclShielded = '1';
            const cvCount = applyCloneBlockVisibility(clone);
            clone.dataset.lclCvBlocks = String(cvCount);
            const adjustCloneHeight = () => {
                if (!shieldState || shieldState.clone !== clone || !clone.isConnected) return;
                // 虚拟化外层是固定高度 + contain:size + overflow:clip，负 margin 补偿会被裁掉。
                if (isVirtualizedTurn(clone)) return;
                const cloneHeight = clone.getBoundingClientRect().height;
                const delta = cloneHeight - turnHeight;
                if (Math.abs(delta) < 1) return;
                const marginBottom = parseFloat(getComputedStyle(clone).marginBottom) || 0;
                clone.style.setProperty('margin-bottom', (marginBottom - delta).toFixed(2) + 'px', 'important');
            };
            adjustCloneHeight();
            // 拖曳型控件无法用选择器穷举（例如纯 SVG/div 手柄）：副本收到 pointerdown 且目标呈
            // 可拖曳光标时，立刻放出原节点，由用户重新拖一次。与 cursor:pointer 的点击补救同一思路。
            clone.addEventListener('pointerdown', (event) => {
                if (!shieldState || shieldState.clone !== clone) return;
                if (event.button !== 0 || event.isPrimary === false) return;
                const target = event.target instanceof Element ? event.target : null;
                if (!target || !clone.contains(target)) return;
                const cursor = getComputedStyle(target).cursor;
                if (cursor !== 'grab' && cursor !== 'grabbing'
                    && cursor !== 'ew-resize' && cursor !== 'col-resize') return;
                event.preventDefault();
                event.stopPropagation();
                shieldAllowedAt = Math.max(shieldAllowedAt, performance.now() + 10000);
                releasedTurn = shieldState?.turn ?? null;
                unshieldTurn();
                displayCounters.forwardDropped += 1;
            });
            // 写作块是只读预览：点击（且不在选字中）或键盘进入时放出原节点，由用户就地编辑。
            clone.addEventListener('click', (event) => {
                if (!shieldState || shieldState.clone !== clone) return;
                const target = event.target instanceof Element ? event.target : null;
                if (!target) return;
                const block = target.closest(readOnlyBlockSelector);
                if (!(block instanceof Element) || !clone.contains(block)) return;
                // 双击/三击选字：第一击时选区还是折叠的，不能提前释放。
                if (event.detail > 1) return;
                // 块内的按钮/菜单项交给既有点击桥接，保持「点一次就生效」。
                if (target.closest('button, [role="button"], summary')) return;
                const selection = window.getSelection();
                // 正在块内选字复制时不释放，交给浏览器原生选区。
                if (selection && !selection.isCollapsed && selection.anchorNode instanceof Node
                    && block.contains(selection.anchorNode)) {
                    return;
                }
                event.preventDefault();
                event.stopPropagation();
                releaseWritingBlock(clone, block, {x: event.clientX, y: event.clientY});
            }, true);
            clone.addEventListener('keydown', (event) => {
                if (!shieldState || shieldState.clone !== clone) return;
                const block = event.target instanceof Element
                    ? event.target.closest(readOnlyBlockSelector)
                    : null;
                if (!(block instanceof Element) || !clone.contains(block)) return;
                // IME 组字、退格/删除、粘贴/剪切、Enter/空格、可打印字符都视为进入编辑。
                const editingKey = event.isComposing || event.keyCode === 229
                    || event.key === 'Enter' || event.key === ' '
                    || event.key === 'Backspace' || event.key === 'Delete'
                    || ((event.ctrlKey || event.metaKey) && (event.key === 'v' || event.key === 'x'))
                    || (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey);
                if (!editingKey) return;
                event.preventDefault();
                event.stopPropagation();
                releaseWritingBlock(clone, block, null);
            }, true);
            clone.addEventListener('click', (event) => {
                const target = event.target instanceof Element
                    ? event.target.closest(interactiveSelector)
                    : null;
                // closest 可能越出副本命中外层祖先：那样点普通文字也会释放副本，必须拦住。
                if (target instanceof HTMLElement && !clone.contains(target)) return;
                if (!(target instanceof HTMLElement)) {
                    // 无语义但看起来可点的元素（cursor:pointer）：至少把原节点放出来，由用户再点一次。
                    const pointed = event.target instanceof Element
                        && getComputedStyle(event.target).cursor === 'pointer';
                    if (pointed && shieldState) {
                        event.preventDefault();
                        event.stopPropagation();
                        shieldAllowedAt = Math.max(shieldAllowedAt, performance.now() + 10000);
                        releasedTurn = shieldState.turn;
                        unshieldTurn();
                        displayCounters.forwardDropped += 1;
                        return;
                    }
                    // 2026-11：回答的悬浮工具条与「选中文字」浮层走 React，副本没有 fiber。
                    // 单击正文（未选字、非双击）时放出原节点，下一次点击/选字就作用在原文上。
                    if (!shieldState || event.detail > 1) return;
                    const selection = window.getSelection();
                    if (selection && !selection.isCollapsed && selection.anchorNode instanceof Node
                        && clone.contains(selection.anchorNode)) {
                        return;
                    }
                    event.preventDefault();
                    event.stopPropagation();
                    shieldAllowedAt = Math.max(shieldAllowedAt, performance.now() + 10000);
                    releasedTurn = shieldState.turn;
                    unshieldTurn();
                    displayCounters.forwardRelease += 1;
                    return;
                }
                if (target.tagName === 'A') {
                    const href = target.getAttribute('href');
                    // 同源链接交给页面自身处理（原地导航），外链/带协议才放行。
                    if (href && !href.startsWith('#')) {
                        let sameOrigin = false;
                        try {
                            sameOrigin = new URL(href, location.href).origin === location.origin;
                        } catch { sameOrigin = false; }
                        if (!sameOrigin) return;
                    }
                }
                const activeState = shieldState;
                if (!activeState) return;
                // 顺序很重要：先拦事件、再压制重建、最后才取局部引用（unshieldTurn 会清空 shieldState）。
                event.preventDefault();
                event.stopPropagation();
                const {turn: originalTurn, clone: twinClone} = activeState;
                // 成功失败都压制重建：否则放出原节点后可能立刻又被隐藏，「再点一次」就不成立。
                shieldAllowedAt = Math.max(shieldAllowedAt, performance.now() + 10000);

                releasedTurn = originalTurn;
                const first = resolveOriginalNode(twinClone, originalTurn, target);
                unshieldTurn();
                if (first && first.isConnected) {
                    displayCounters.forwardFirst += 1;
                    activateElement(first);
                    return;
                }

                // 兜底：隐藏期懒渲染收缩会让内容暂时缺失，放出后再定位。
                // 三条硬约束：① 用户一动手就取消；② 标签页隐藏时暂停（rAF 在后台被节流，
                // 切回来会先于用户的 pointerdown 触发，可能替他点下去）；③ 最多等 400ms，
                // 超过就放弃，避免「很久之后突然点一下」。
                let cancelled = false;
                const cancelRetry = () => { cancelled = true; };
                const cleanupRetry = () => {
                    document.removeEventListener('pointerdown', cancelRetry, true);
                    document.removeEventListener('keydown', cancelRetry, true);
                };
                document.addEventListener('pointerdown', cancelRetry, {capture: true, once: true});
                document.addEventListener('keydown', cancelRetry, {capture: true, once: true});
                const retryDeadline = performance.now() + 400;
                const retryTick = () => {
                    if (cancelled || document.hidden || performance.now() > retryDeadline) {
                        cleanupRetry();
                        if (!cancelled) displayCounters.forwardDropped += 1;
                        return;
                    }
                    // 原节点可能已被 React 整棵替换：退回到当前最后一条回答再试。
                    const liveTurn = originalTurn.isConnected
                        ? originalTurn
                        : (getAssistantTurns().slice(-1)[0] ?? null);
                    const retry = resolveOriginalNode(twinClone, liveTurn, target);
                    if (retry) {
                        cleanupRetry();
                        displayCounters.forwardRetry += 1;
                        activateElement(retry);
                        return;
                    }
                    requestAnimationFrame(retryTick);
                };
                requestAnimationFrame(retryTick);
            }, true);
            shieldState = {turn, clone, signature, turnHeight, displayValue, displayPriority, messageId: turnId(turn)};
            if (virtualizedBeforeShield && atBottomBeforeShield && !atScrollBottom()) {
                cloneOffBottomTurns.add(turn);
                unshieldTurn();
                return;
            }
            // 专注模式期间副本被重建：新副本必须同样是隐藏的。
            // 必须放在 adjustCloneHeight() 之后——先隐藏会让高度量成 0，
            // margin-bottom 会被补偿一整个回答的高度，退出后留下大块空白。
            if (focusModeTurn?.isConnected && !turn.contains(focusModeTurn)) hideTwinForFocus();
            displayCounters.shield += 1;
            updateUi();
        };

        const unshieldTurn = () => {
            if (!shieldState) return;
            const {turn, clone, displayValue, displayPriority} = shieldState;
            shieldState = null;
            unwatchContentGrowth();
            displayCounters.unshield += 1;
            clone.remove();
            if (turn.isConnected) {
                if (displayValue) turn.style.setProperty('display', displayValue, displayPriority);
                else turn.style.removeProperty('display');
                delete turn.dataset.lclShielded;
            }
            updateUi();
        };

        /** @param {HTMLElement} turn */
        const parkTurn = (turn) => {
            if (isVirtualizedTurn(turn)) return;
            if (parkedTurns.has(turn) || !turn.isConnected || turn === shieldState?.turn || turn.dataset.lclManual === '1' || isStreamingTurn(turn)) return;
            // 正在写的回答不能收起；含未知编辑器的回答也保守跳过——只有写作块可以安全停车。
            if (isEditingInside(turn)) return;
            const editables = turn.querySelectorAll('[contenteditable]:not([contenteditable="false"])');
            for (const editable of editables) {
                if (!editable.matches(writingBlockSelector)) return;
            }
            // 刚被自动恢复的回答先保持可见，避免与恢复逻辑互相拉扯。
            if (Number(turn.dataset.lclUnparkedAt || 0) + 3000 > performance.now()) return;
            const rect = turn.getBoundingClientRect();
            if (rect.height < 40) return;
            const parent = turn.parentElement;
            if (!parent) return;
            const scrollRoot = ensureDisplayScrollRoot();
            const scrollTop = scrollRoot instanceof Element ? scrollRoot.scrollTop : null;
            const beforeHeight = scrollRoot instanceof Element ? scrollRoot.scrollHeight : null;
            const placeholder = document.createElement('div');
            placeholder.className = 'cgpt-lcl-parked';
            placeholder.setAttribute('role', 'group');
            placeholder.setAttribute('aria-label', '已收起的历史回答');
            placeholder.style.cssText = 'display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start;'
                + 'height:' + rect.height.toFixed(2) + 'px;box-sizing:border-box;padding:14px 16px;'
                + 'border:1px dashed rgba(127,127,127,.35);border-radius:8px;color:inherit;opacity:.72;'
                + 'font:12px/1.5 system-ui,sans-serif;cursor:pointer;user-select:none;';
            const placeholderLabel = document.createElement('span');
            placeholderLabel.textContent = '历史回答已收起；滚动到此处自动恢复';
            placeholderLabel.style.cssText = 'position:sticky;top:10px;padding:6px 10px;border-radius:999px;'
                + 'background:Canvas;color:CanvasText;border:1px solid #8884;';
            placeholder.append(placeholderLabel);
            const displayValue = turn.style.getPropertyValue('display');
            const displayPriority = turn.style.getPropertyPriority('display');
            placeholder.addEventListener('click', () => {
                turn.dataset.lclManual = '1';
                unparkTurn(turn);
            });
            parent.insertBefore(placeholder, turn);
            turn.dataset.lclParked = '1';
            turn.style.setProperty('display', 'none', 'important');
            const afterHeight = scrollRoot instanceof Element ? scrollRoot.scrollHeight : null;
            if (beforeHeight !== null && afterHeight !== null && afterHeight !== beforeHeight) {
                const adjusted = Math.max(0, rect.height + (beforeHeight - afterHeight));
                placeholder.style.height = adjusted.toFixed(2) + 'px';
            }
            if (scrollRoot instanceof Element && scrollTop !== null && Math.abs(scrollRoot.scrollTop - scrollTop) > 1) {
                scrollRoot.scrollTop = scrollTop;
            }
            /** @type {IntersectionObserver | null} */
            let observer = null;
            if (autoRestoreParked && typeof IntersectionObserver === 'function') {
                observer = new IntersectionObserver((entries) => {
                    if (entries.some((entry) => entry.isIntersecting)) unparkTurn(turn);
                }, {root: scrollRoot instanceof Element ? scrollRoot : null, rootMargin: '25% 0px'});
                observer.observe(placeholder);
            }
            parkedTurns.set(turn, {placeholder, observer, displayValue, displayPriority});
            displayCounters.park += 1;
            updateUi();
        };

        /** @param {HTMLElement} turn */
        const unparkTurn = (turn) => {
            const entry = parkedTurns.get(turn);
            if (!entry) return;
            turn.dataset.lclUnparkedAt = String(Math.round(performance.now()));
            parkedTurns.delete(turn);
            delete turn.dataset.lclParked;
            entry.observer?.disconnect();
            entry.placeholder.remove();
            if (turn.isConnected) {
                if (entry.displayValue) turn.style.setProperty('display', entry.displayValue, entry.displayPriority);
                else turn.style.removeProperty('display');
            }
            displayCounters.unpark += 1;
            updateUi();
        };

        // 副本只在底部建立：虚拟化页面里「最后挂载的一条」可能只是旧回答，滚到中部时把
        // 正在读的回答换成静态副本会丢交互，也会在滚动中反复克隆。
        const atScrollBottom = () => {
            const scrollRoot = ensureDisplayScrollRoot();
            if (!(scrollRoot instanceof Element)) return true;
            return scrollRoot.scrollTop + scrollRoot.clientHeight >= scrollRoot.scrollHeight - 80;
        };

        // 停车规则与 v0.3.3 一致：在底部时，完全离开视口上方的旧回答都停车；
        // 不在底部时留 1.5 个视口余量。恢复由观察器负责（只在占位接近视口时恢复），
        // 加上"恢复后 3 秒内不再停车"的守卫，避免停车/恢复互相拉扯。
        /** @param {HTMLElement[]} assistants @param {HTMLElement} latest */
        const parkFarAnswers = (assistants, latest) => {
            const scrollRoot = ensureDisplayScrollRoot();
            if (!(scrollRoot instanceof Element)) return;
            const rootTop = scrollRoot.getBoundingClientRect().top;
            const atBottom = scrollRoot.scrollTop + scrollRoot.clientHeight >= scrollRoot.scrollHeight - 80;
            const margin = atBottom ? 0 : Math.max(400, scrollRoot.clientHeight * 1.5);
            for (const turn of assistants) {
                if (turn === latest) continue;
                if (turn.getBoundingClientRect().bottom < rootTop - margin) parkTurn(turn);
            }
        };

        /** @param {Element | null} element @returns {boolean} */
        const isEditableElement = (element) => element instanceof HTMLElement
            && Boolean(element.closest('input, textarea, select, [contenteditable="true"]'));

        // 只有「位于某条助手回答内部」的可编辑元素才算正在编辑回答；主输入框不算。
        /** @param {Element | null} element @returns {HTMLElement | null} */
        const focusTurnOf = (element) => {
            if (!isEditableElement(element)) return null;
            const turn = /** @type {HTMLElement} */ (element).closest(messageSelector);
            return turn instanceof HTMLElement ? turn : null;
        };

        // 专注模式下隐藏最新回答的静态副本；若副本已被换掉，重新记一次。
        const hideTwinForFocus = () => {
            const clone = shieldState?.clone;
            if (!(clone instanceof HTMLElement)) return;
            if (focusHiddenTwin === clone && clone.style.getPropertyValue('display') === 'none') return;
            clone.style.setProperty('display', 'none', 'important');
            focusHiddenTwin = clone;
        };

        const exitFocusMode = () => {
            window.clearTimeout(focusRestoreTimer);
            focusRestoreTimer = 0;
            if (!focusModeTurn && !focusParked.length && !focusHiddenTwin) return;
            for (const entry of focusParked) {
                entry.placeholder.remove();
                if (entry.turn.isConnected) {
                    if (entry.displayValue) entry.turn.style.setProperty('display', entry.displayValue, entry.displayPriority);
                    else entry.turn.style.removeProperty('display');
                }
            }
            focusParked = [];
            // 不论副本此刻是否还在 DOM 上都要恢复：它可能马上被 repair 插回。
            if (focusHiddenTwin) focusHiddenTwin.style.removeProperty('display');
            focusHiddenTwin = null;
            focusModeTurn = null;
            displayCounters.focusExit += 1;
            updateUi();
        };

        /** @param {HTMLElement} turn */
        const enterFocusMode = (turn) => {
            if (!displayEnabled || !totalEnabled || !layers.display) return;
            if (focusModeTurn === turn) return;
            if (focusModeTurn) exitFocusMode();
            focusModeTurn = turn;
            displayCounters.focusEnter += 1;
            const scrollRoot = ensureDisplayScrollRoot();
            const scrollTop = scrollRoot instanceof Element ? scrollRoot.scrollTop : null;
            for (const other of getAssistantTurns()) {
                if (other === turn || other === shieldState?.turn || parkedTurns.has(other)) continue;
                // focusin 用 closest 取到的是最内层匹配，getAssistantTurns 返回最外层；
                // 两者存在包含关系时若继续处理，会把焦点所在回答的祖先也收起来，导致输入框消失。
                if (other.contains(turn) || turn.contains(other)) continue;
                if (!other.isConnected || other.dataset.lclManual === '1') continue;
                const rect = other.getBoundingClientRect();
                if (rect.height < 40) continue;
                const placeholder = document.createElement('div');
                placeholder.className = 'cgpt-lcl-focus-parked';
                placeholder.style.cssText = 'height:' + rect.height.toFixed(2) + 'px;';
                other.parentElement?.insertBefore(placeholder, other);
                focusParked.push({
                    turn: other,
                    placeholder,
                    displayValue: other.style.getPropertyValue('display'),
                    displayPriority: other.style.getPropertyPriority('display')
                });
                other.style.setProperty('display', 'none', 'important');
            }
            hideTwinForFocus();
            if (scrollRoot instanceof Element && scrollTop !== null) scrollRoot.scrollTop = scrollTop;
            updateUi();
        };

        const scheduleFocusExit = () => {
            if (!focusModeTurn) return;
            window.clearTimeout(focusRestoreTimer);
            focusRestoreTimer = window.setTimeout(() => {
                focusRestoreTimer = 0;
                if (focusTurnOf(document.activeElement)) return;
                exitFocusMode();
            }, 600);
        };

        const restoreAllParked = () => {
            for (const turn of Array.from(parkedTurns.keys())) unparkTurn(turn);
        };

        const restoreForSearch = () => {
            displayPausedUntil = performance.now() + 10000;
            unshieldTurn();
            restoreAllParked();
        };

        const repairDisplay = () => {
            if (shieldState) {
                if (!shieldState.clone.isConnected) {
                    if (shieldState.turn.isConnected) {
                        // React 重渲染可能移除克隆；先恢复原回答，滚动结束后再插回缓存的克隆，避免滚动中反复克隆。
                        if (shieldState.displayValue) shieldState.turn.style.setProperty('display', shieldState.displayValue, shieldState.displayPriority);
                        else shieldState.turn.style.removeProperty('display');
                        if (performance.now() >= displayScrollingUntil) {
                            const parent = shieldState.turn.parentElement;
                            if (parent) {
                                parent.insertBefore(shieldState.clone, shieldState.turn.nextSibling);
                                shieldState.turn.style.setProperty('display', 'none', 'important');
                                displayCounters.reattach += 1;
                            }
                        }
                    }
                } else if (shieldState.turn.isConnected) {
                    shieldState.turn.style.setProperty('display', 'none', 'important');
                }
            }
            for (const [turn, entry] of Array.from(parkedTurns.entries())) {
                if (!entry.placeholder.isConnected) {
                    parkedTurns.delete(turn);
                    delete turn.dataset.lclParked;
                    if (turn.isConnected) {
                        if (entry.displayValue) turn.style.setProperty('display', entry.displayValue, entry.displayPriority);
                        else turn.style.removeProperty('display');
                    }
                    continue;
                }
                if (!turn.isConnected) {
                    entry.observer?.disconnect();
                    entry.placeholder.remove();
                    parkedTurns.delete(turn);
                    continue;
                }
                turn.style.setProperty('display', 'none', 'important');
                if (entry.placeholder.nextSibling !== turn) turn.before(entry.placeholder);
            }
        };

        /** @param {HTMLElement} latest @returns {boolean} */
        const adoptShieldToLatest = (latest) => {
            if (!shieldState) return false;
            if (shieldState.turn === latest) return true;
            const sameMessage = Boolean(shieldState.messageId) && shieldState.messageId === turnId(latest);
            // 同一消息在虚拟化窗口里重挂：按稳定 ID 直接领养，避免文本长度抖动导致反复克隆。
            if (shieldState.turn.isConnected && !sameMessage) return false;
            const nextSignature = latest.textContent?.length ?? 0;
            if (!sameMessage && nextSignature !== shieldState.signature) return false;
            shieldState.turn = latest;
            shieldState.messageId = turnId(latest);
            shieldState.displayValue = latest.style.getPropertyValue('display');
            shieldState.displayPriority = latest.style.getPropertyPriority('display');
            shieldContentLength = nextSignature;
            watchContentGrowth(latest);
            latest.dataset.lclShielded = '1';
            latest.style.setProperty('display', 'none', 'important');
            latest.after(shieldState.clone);
            displayCounters.reattach += 1;
            return true;
        };

        const refreshDisplay = () => {
            if (!displayEnabled || !totalEnabled || !layers.display) return;
            if (performance.now() < displayPausedUntil) return;
            adaptLayersToVirtualized();
            // 虚拟化页面滚动期间跳过刷新，避免在滚动帧内扫描消息树或遍历 DIL fiber 链。
            if (hasVirtualizedTurns() && performance.now() < displayScrollingUntil) return;
            displayCounters.refresh += 1;
            if (layers.snapshot) markDilSnapshots();
            repairDisplay();
            const assistants = getAssistantTurns();
            if (!assistants.length) return;
            const latest = assistants[assistants.length - 1];
            const generating = isLatestGenerating(latest);
            if (generating) {
                unshieldTurn();
                if (shouldParkOldAnswers()) parkFarAnswers(assistants, latest);
                // 增长窗口结束后若没有新的 DOM 变动，也要补一次刷新，避免副本迟迟不建立。
                scheduleGrowthRecheck();
                return;
            }
            // 原生虚拟化页面才有「最后挂载的一条未必是真最新」的问题；旧页面保持原行为。
            if (hasVirtualizedTurns() && !atScrollBottom()) {
                // 延迟增高也可能把副本所在页面顶离底部：撤销前记住副本是否属于最新回答，
                // 撤销后若立即回到底部，说明离底由副本造成，标记该节点避免下一轮重建；正常上滚不标记。
                const activeState = shieldState;
                unshieldTurn();
                if (activeState && activeState.turn === latest && atScrollBottom()) {
                    cloneOffBottomTurns.add(latest);
                }
                if (shouldParkOldAnswers()) parkFarAnswers(assistants, latest);
                updateUi();
                return;
            }
            if (shieldState && shieldState.turn !== latest) {
                if (!adoptShieldToLatest(latest)) {
                    // React 替换了最新回答节点：立刻重建孪生，不要留下 1.5～3 秒的无优化窗口。
                    unshieldTurn();
                    if (canShieldNow(latest)) shieldTurn(latest);
                }
            }
            if (isEditingInside(latest)) {
                // 用户正在回答里编写：先放出原节点，失焦后再重建副本。
                unshieldTurn();
                if (shouldParkOldAnswers()) parkFarAnswers(assistants, latest);
                updateUi();
                return;
            }
            if (hasUncloneableContent(latest)) {
                // 回答内部有可输入/可拖曳的控件：保留原节点，不能克隆。
                unshieldTurn();
                if (shouldParkOldAnswers()) parkFarAnswers(assistants, latest);
                updateUi();
                return;
            }
            if (!shieldState && canShieldNow(latest)) shieldTurn(latest);
            if (shouldParkOldAnswers()) parkFarAnswers(assistants, latest);
            updateUi();
        };

        /** @param {number} delay */
        const scheduleDisplay = (delay) => {
            window.clearTimeout(displayScrollTimer);
            displayScrollTimer = window.setTimeout(() => { displayScrollTimer = 0; refreshDisplaySafely(); }, delay);
        };

        // 增长窗口内不建立副本；窗口结束前补一次刷新，避免页面没有新的 DOM 变动时副本迟迟不建立。
        let growthRecheckTimer = 0;
        const scheduleGrowthRecheck = () => {
            if (growthRecheckTimer) return;
            const remaining = growthWindowMs() - (performance.now() - growthAt);
            // 窗口已过仍判为生成中，说明靠停止按钮等显式信号维持：低频轮询即可，避免 150ms 级刷新风暴。
            const delay = remaining > 0 ? Math.min(3150, remaining + 150) : 1000;
            growthRecheckTimer = window.setTimeout(() => {
                growthRecheckTimer = 0;
                refreshDisplaySafely();
            }, delay);
        };

        const maintainParking = () => {
            if (!displayEnabled) return;
            repairDisplay();
            const scrollRoot = ensureDisplayScrollRoot();
            if (!(scrollRoot instanceof Element)) return;
            const assistants = getAssistantTurns();
            const latest = assistants[assistants.length - 1];
            const rootRect = scrollRoot.getBoundingClientRect();
            if (autoRestoreParked) {
                for (const [turn, entry] of Array.from(parkedTurns.entries())) {
                    const rect = entry.placeholder.getBoundingClientRect();
                    if (rect.bottom > rootRect.top - scrollRoot.clientHeight && rect.top < rootRect.bottom + scrollRoot.clientHeight) {
                        unparkTurn(turn);
                    }
                }
            }
            if (!shouldParkOldAnswers()) return;
            const atBottom = scrollRoot.scrollTop + scrollRoot.clientHeight >= scrollRoot.scrollHeight - 80;
            const margin = atBottom ? 0 : Math.max(400, scrollRoot.clientHeight * 1.5);
            for (const turn of assistants) {
                if (turn === latest || turn === shieldState?.turn || parkedTurns.has(turn)) continue;
                const rect = turn.getBoundingClientRect();
                if (rect.bottom < rootRect.top - margin || rect.top > rootRect.bottom + margin) parkTurn(turn);
            }
        };

        /** @param {MutationRecord[]} records */
        const onDisplayMutations = (records) => {
            // 真实 ChatGPT 页面上忽略输入区与菜单弹层内部的变更，避免点「+」/思考强度时触发 atScrollBottom() 同步回流。
            if (isRealChatGptHost && records.length > 0 && records.every((record) =>
                record.target instanceof Element
                && Boolean(record.target.closest('form, [data-thread-scroll-footer], [role="menu"], [role="dialog"]')))) {
                return;
            }
            scheduleDisplay(350);
        };

        /** @param {boolean} on @param {boolean} persist */
        const setDisplayEnabled = (on, persist = true) => {
            if (persist) {
                layers.display = on;
                saveLayerState();
            }
            const active = on && totalEnabled && isChatGptHost() && !testDisplayDisabled;
            if (!active) {
                displayEnabled = false;
                exitFocusMode();
                unshieldTurn();
                restoreAllParked();
                for (const turn of document.querySelectorAll('[data-lcl-manual]')) {
                    if (turn instanceof HTMLElement) delete turn.dataset.lclManual;
                }
                displayObserver?.disconnect();
                displayObserver = null;
                displayObservedMain = null;
                displayScrollRoot = null;
                displayHealthMisses = 0;
                window.clearInterval(displayInterval);
                displayInterval = 0;
                window.clearTimeout(growthRecheckTimer);
                growthRecheckTimer = 0;
                updateUi();
                return;
            }
            if (!hasAssistantTurns()) {
                displayEnabled = false;
                if (status) status.textContent = '当前对话还没有可优化的助手回答；不修改消息。';
                updateUi();
                return;
            }
            displayEnabled = true;
            ensureDisplayScrollRoot();
            if (!displayObserver) {
                const main = document.querySelector('main') ?? document.body;
                displayObserver = new NativeMutationObserver(onDisplayMutations);
                displayObserver.observe(main, {childList: true, subtree: true});
                displayObservedMain = main;
            }
            if (!displayInterval) displayInterval = window.setInterval(refreshDisplaySafely, 1500);
            refreshDisplay();
            updateUi();
        };

        // React 切换会话或替换回答时可能短暂移除脚本创建的节点；失败时先释放旧状态，避免后续重试叠加观察器。
        const resetDisplayRuntime = () => {
            window.clearTimeout(displayScrollTimer);
            displayScrollTimer = 0;
            window.clearTimeout(growthRecheckTimer);
            growthRecheckTimer = 0;
            window.clearTimeout(displayHealthCheckTimer);
            displayHealthCheckTimer = 0;
            window.clearInterval(displayInterval);
            displayInterval = 0;
            displayObserver?.disconnect();
            displayObserver = null;
            displayObservedMain = null;
            displayScrollRoot = null;
            displayHealthMisses = 0;
            exitFocusMode();
            unshieldTurn();
            restoreAllParked();
            displayEnabled = false;
        };

        const refreshDisplaySafely = () => {
            if (displayEnabled && performance.now() < inputBusyUntil) return;
            try {
                refreshDisplay();
            } catch (error) {
                displayActivationAttempts += 1;
                displayActivationError = error instanceof Error ? error.message : String(error);
                resetDisplayRuntime();
                displayNextAttemptAt = performance.now()
                    + Math.min(8000, 500 * (2 ** Math.min(displayActivationAttempts - 1, 4)));
                console.warn('[ChatGPT 长对话流畅] 轻量显示刷新失败，将稍后重试', {
                    attempt: displayActivationAttempts,
                    error: displayActivationError
                });
            }
        };

        const activateDisplay = () => {
            displayActivationAttempts += 1;
            try {
                setDisplayEnabled(layers.display, false);
                const assistants = getAssistantTurns();
                const latest = assistants[assistants.length - 1];
                if (!displayEnabled) throw new Error('轻量显示未进入启用状态');
                // 虚拟化页面滚在上方时刻意不建副本（最后挂载的未必是真最新），不能算初始化失败。
                const cloneExpected = !(hasVirtualizedTurns() && !atScrollBottom());
                if (cloneExpected && latest && !isLatestGenerating(latest) && !hasUncloneableContent(latest)
                    && !isEditingInside(latest) && !document.querySelector('[data-lcl-twin]')) {
                    throw new Error('最新助手回答静态副本未建立');
                }
                displayActivationAttempts = 0;
                displayActivationError = '';
                displayNextAttemptAt = 0;
                return true;
            } catch (error) {
                displayActivationError = error instanceof Error ? error.message : String(error);
                resetDisplayRuntime();
                displayNextAttemptAt = performance.now()
                    + Math.min(8000, 500 * (2 ** Math.min(displayActivationAttempts - 1, 4)));
                console.warn('[ChatGPT 长对话流畅] 轻量显示初始化失败，将稍后重试', {
                    attempt: displayActivationAttempts,
                    error: displayActivationError
                });
                if (testUiEnabled && diagnosticStatus) diagnosticStatus.textContent = '轻量显示初始化失败：'
                    + (error instanceof Error ? error.message : String(error));
                return false;
            }
        };

        // 统一处理启动和生命周期恢复，避免多个定时器各自判断并重复克隆回答。
        const checkDisplayActivation = () => {
            adaptLayersToVirtualized();
            if (displayEnabled || !totalEnabled || !layers.display || testDisplayDisabled) return;
            if (performance.now() < displayNextAttemptAt) return;
            const assistants = getAssistantTurns();
            if (!assistants.length) {
                displayCandidateSize = 0;
                displayStableChecks = 0;
                return;
            }
            const latest = assistants[assistants.length - 1];
            if (isLatestGenerating(latest)) {
                displayCandidateSize = 0;
                displayStableChecks = 0;
                return;
            }
            const size = latest.querySelectorAll('*').length + (latest.textContent?.length ?? 0);
            if (size === displayCandidateSize) displayStableChecks += 1;
            else {
                displayCandidateSize = size;
                displayStableChecks = 0;
            }
            if (displayStableChecks >= 1) activateDisplay();
        };

        // 页面从后台恢复、主区域被 React 替换或显示副本被移除时，低频校正显示层状态。
        const reconcileDisplayHealth = () => {
            if (testDisplayDisabled || !totalEnabled || !layers.display || !isChatGptHost()) return;
            if (isRealChatGptHost && performance.now() < inputBusyUntil) return;
            const assistants = getAssistantTurns();
            if (!assistants.length) {
                displayHealthMisses = 0;
                return;
            }
            const latest = assistants[assistants.length - 1];
            // 专注模式退出与观察器修复不依赖生成状态，先生效，避免生成期被整体跳过。
            if (focusModeTurn && (!focusModeTurn.isConnected || focusTurnOf(document.activeElement) !== focusModeTurn)) {
                exitFocusMode();
            }
            const observedRoot = document.querySelector('main') ?? document.body;
            const observedHealthy = Boolean(displayObserver && displayObservedMain === observedRoot
                && displayObservedMain?.isConnected);
            if (displayEnabled && !observedHealthy) {
                displayObserver?.disconnect();
                displayObserver = new NativeMutationObserver(onDisplayMutations);
                displayObserver.observe(observedRoot, {childList: true, subtree: true});
                displayObservedMain = observedRoot;
                displayScrollRoot = null;
                ensureDisplayScrollRoot();
            }
            if (isLatestGenerating(latest)) {
                displayHealthMisses = 0;
                return;
            }
            // 虚拟化页面滚在上方时不建副本是预期状态，不能按「副本丢失」去修复。
            if (hasVirtualizedTurns() && !atScrollBottom()) {
                displayHealthMisses = 0;
                return;
            }
            const stateful = hasUncloneableContent(latest) || isEditingInside(latest);
            const cloneVisible = Boolean(shieldState && shieldState.clone.style.getPropertyValue('display') !== 'none');
            const cloneHealthy = Boolean(displayEnabled && shieldState
                && shieldState.turn === latest && shieldState.turn.isConnected
                && shieldState.clone.isConnected && latest.dataset.lclShielded === '1'
                && (cloneVisible || focusHiddenTwin === shieldState.clone));
            const interactiveHealthy = Boolean(displayEnabled && stateful && !shieldState);
            if (cloneHealthy || interactiveHealthy) {
                displayHealthMisses = 0;
                return;
            }
            displayHealthMisses += 1;
            if (displayHealthMisses < 2) return;
            displayHealthMisses = 0;
            displayActivationAttempts = 0;
            displayActivationError = '';
            // 非破坏式修复：只补建最新回答的副本，
            // 不 restoreAllParked()——那会在任意 5 秒边界把上万个节点的回答整层恢复，造成可感知的卡顿。
            if (!stateful && canShieldNow(latest)) {
                unshieldTurn();
                shieldTurn(latest);
            }
            displayCandidateSize = 0;
            displayStableChecks = 0;
            if (!displayEnabled) checkDisplayActivation();
            else refreshDisplay();
        };

        const scheduleDisplayHealthCheck = () => {
            if (testDisplayDisabled || displayHealthCheckTimer) return;
            displayHealthCheckTimer = window.setTimeout(() => {
                displayHealthCheckTimer = 0;
                reconcileDisplayHealth();
            }, 400);
        };

        const onDisplayScroll = () => {
            if (!displayEnabled) return;
            displayScrollingUntil = performance.now() + 300;
            window.clearTimeout(displayScrollTimer);
            displayScrollTimer = window.setTimeout(() => { displayScrollTimer = 0; maintainParking(); }, 350);
        };
        document.addEventListener('focusin', (event) => {
            const target = event.target;
            if (!(target instanceof HTMLElement)) return;
            if (!isEditableElement(target)) return;
            const turn = target.closest(messageSelector);
            if (!(turn instanceof HTMLElement)) return;
            // 只对「助手回答」生效：用户消息里点「编辑」也会出现输入框，
            // 那时若把全部助手回答收起来会非常突兀。
            if (!getAssistantTurns().some((assistant) => assistant === turn
                || assistant.contains(turn) || turn.contains(assistant))) return;
            if (!displayEnabled || !totalEnabled || !layers.display || testDisplayDisabled) return;
            window.clearTimeout(focusRestoreTimer);
            focusRestoreTimer = 0;
            enterFocusMode(turn);
        }, true);
        document.addEventListener('focusout', () => {
            scheduleFocusExit();
        }, true);

        window.addEventListener('scroll', onDisplayScroll, {capture: true, passive: true});

        // ---- 0.6.6 使用反馈提示 -------------------------------------------------
        // 全部判断与计数都在本地完成，不发任何网络请求；存储不可用时整个提示层静默。

        /**
         * @typedef {{firstSeenAt: number, activeMs: number, opens: number, days: string[],
         *     shown: number, lastShownAt: number, optOut: boolean, lastVersion: string}} FeedbackState
         */

        /** @type {FeedbackState | null} */
        let feedbackState = null;
        let feedbackStorageWritable = false;
        let feedbackActiveSince = 0;
        let feedbackLastPersist = 0;
        let feedbackTimer = 0;
        let feedbackHostShown = false;
        let feedbackDismissed = false;

        /** @returns {FeedbackState} */
        const createFeedbackState = () => ({
            firstSeenAt: Date.now(),
            activeMs: 0,
            opens: 0,
            days: [],
            shown: 0,
            lastShownAt: 0,
            optOut: false,
            lastVersion: ''
        });

        /** @param {Date} date @returns {string} */
        const toFeedbackDayKey = (date) => {
            const month = String(date.getMonth() + 1).padStart(2, '0');
            const day = String(date.getDate()).padStart(2, '0');
            return date.getFullYear() + '-' + month + '-' + day;
        };

        /** @param {unknown} value @returns {value is Record<string, unknown>} */
        const isFeedbackRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

        /** 读取使用计数；存储不可用时返回 null（调用方据此关闭提示层）。 */
        const loadFeedbackState = () => {
            try {
                const raw = localStorage.getItem(feedbackStorageKey);
                feedbackStorageWritable = true;
                if (raw === null) return createFeedbackState();
                const parsed = JSON.parse(raw);
                if (!isFeedbackRecord(parsed)) return createFeedbackState();
                const state = createFeedbackState();
                if (typeof parsed.firstSeenAt === 'number' && Number.isFinite(parsed.firstSeenAt) && parsed.firstSeenAt > 0) {
                    state.firstSeenAt = parsed.firstSeenAt;
                }
                if (typeof parsed.activeMs === 'number' && Number.isFinite(parsed.activeMs) && parsed.activeMs >= 0) {
                    state.activeMs = parsed.activeMs;
                }
                if (typeof parsed.opens === 'number' && Number.isFinite(parsed.opens) && parsed.opens >= 0) {
                    state.opens = Math.floor(parsed.opens);
                }
                if (Array.isArray(parsed.days)) {
                    state.days = parsed.days
                        .filter((item) => typeof item === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item))
                        .slice(-60);
                }
                if (typeof parsed.shown === 'number' && Number.isFinite(parsed.shown) && parsed.shown >= 0) {
                    state.shown = Math.floor(parsed.shown);
                }
                if (typeof parsed.lastShownAt === 'number' && Number.isFinite(parsed.lastShownAt) && parsed.lastShownAt > 0) {
                    state.lastShownAt = parsed.lastShownAt;
                }
                state.optOut = parsed.optOut === true;
                if (typeof parsed.lastVersion === 'string') state.lastVersion = parsed.lastVersion.slice(0, 24);
                return state;
            } catch {
                feedbackStorageWritable = false;
                return null;
            }
        };

        /** @param {FeedbackState} state @returns {boolean} */
        const saveFeedbackState = (state) => {
            try {
                localStorage.setItem(feedbackStorageKey, JSON.stringify(state));
                feedbackStorageWritable = true;
                return true;
            } catch {
                feedbackStorageWritable = false;
                return false;
            }
        };

        /** 首次进入时登记：打开次数 +1、记录当天日期。重复调用幂等。 */
        const initFeedbackState = () => {
            if (feedbackState) return feedbackState;
            const loaded = loadFeedbackState();
            if (!loaded) return null;
            feedbackState = loaded;
            feedbackState.opens += 1;
            const dayKey = toFeedbackDayKey(new Date());
            if (!feedbackState.days.includes(dayKey)) {
                feedbackState.days.push(dayKey);
                if (feedbackState.days.length > 60) feedbackState.days = feedbackState.days.slice(-60);
            }
            saveFeedbackState(feedbackState);
            return feedbackState;
        };

        const isFeedbackPageVisible = () => document.visibilityState !== 'hidden';

        /**
         * 结算自上次记账以来的可见时长，并重新起算。
         * @param {number} now
         */
        const accumulateFeedbackTime = (now) => {
            if (!feedbackState) return;
            if (feedbackActiveSince > 0 && now > feedbackActiveSince) {
                feedbackState.activeMs += now - feedbackActiveSince;
            }
            feedbackActiveSince = isFeedbackPageVisible() ? now : 0;
        };

        /** @param {boolean} force */
        const persistFeedbackUsage = (force) => {
            if (!feedbackState) return;
            const now = performance.now();
            if (!force && now - feedbackLastPersist < feedbackRules.persistMs) return;
            feedbackLastPersist = now;
            saveFeedbackState(feedbackState);
        };

        /** 提示层是否在当前页面生效：真实 chatgpt.com，或本地回归参数。 */
        const feedbackEnabled = () => isChatGptHost() || feedbackTestEnabled;

        /** @returns {boolean} */
        const shouldShowFeedback = () => {
            if (!feedbackState || feedbackHostShown || feedbackDismissed) return false;
            if (!feedbackEnabled() || !feedbackStorageWritable) return false;
            if (feedbackState.optOut) return false;
            if (feedbackForceTest) return true;
            const now = Date.now();
            if (feedbackState.lastShownAt > 0 && now - feedbackState.lastShownAt < feedbackRules.cooldownMs) return false;
            if (feedbackState.opens < feedbackRules.minOpens) return false;
            const days = new Set(feedbackState.days);
            days.add(toFeedbackDayKey(new Date(now)));
            if (days.size < feedbackRules.minDays) return false;
            return feedbackState.activeMs >= feedbackRules.minActiveMs;
        };

        const dismissFeedback = () => {
            const host = document.getElementById(feedbackHostId);
            const checkbox = host?.shadowRoot?.querySelector('input[type="checkbox"]');
            if (feedbackState) {
                if (checkbox instanceof HTMLInputElement) feedbackState.optOut = checkbox.checked;
                feedbackState.lastShownAt = Date.now();
                feedbackState.lastVersion = version;
                saveFeedbackState(feedbackState);
            }
            feedbackDismissed = true;
            feedbackHostShown = false;
            if (host) host.remove();
        };

        const showFeedbackDialog = () => {
            const state = feedbackState;
            if (!state || feedbackHostShown) return;
            if (document.getElementById(feedbackHostId)) return;
            feedbackHostShown = true;
            state.shown += 1;
            state.lastShownAt = Date.now();
            state.lastVersion = version;
            // 先落盘再插 DOM：写入失败就放弃，避免存储异常时每次刷新都弹。
            if (!saveFeedbackState(state)) {
                feedbackHostShown = false;
                return;
            }
            const host = document.createElement('div');
            host.id = feedbackHostId;
            const shadow = host.attachShadow({mode: 'open'});
            const style = document.createElement('style');
            style.textContent = ':host { position:fixed; top:64px; right:14px; z-index:2147483000;'
                + ' width:min(320px, calc(100vw - 28px)); color-scheme:light dark;'
                + ' font:13px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif; }\n'
                + '.box { display:flex; flex-direction:column; gap:9px; padding:12px 13px;'
                + ' border:1px solid #7aa7ff; border-radius:10px; background:Canvas; color:CanvasText;'
                + ' box-shadow:0 4px 18px #0003; }\n'
                + '.head { display:flex; align-items:flex-start; gap:8px; }\n'
                + '.head strong { flex:1; font-size:13px; line-height:1.4; }\n'
                + '.close { flex:none; padding:0 4px; border:0; background:transparent; color:inherit;'
                + ' font:inherit; font-size:16px; line-height:1; cursor:pointer; opacity:.65; }\n'
                + '.close:hover { opacity:1; }\n'
                + '.body { margin:0; opacity:.85; }\n'
                + '.links { display:flex; flex-wrap:wrap; gap:6px; }\n'
                + '.link { flex:1 1 120px; padding:6px 8px; border:1px solid #7aa7ff; border-radius:6px;'
                + ' text-align:center; text-decoration:none; color:CanvasText; background:transparent; }\n'
                + '.link.primary { border-color:transparent; background:#3b82f6; color:#fff; }\n'
                + '.link:hover { filter:brightness(1.06); }\n'
                + '.opt { display:flex; align-items:flex-start; gap:6px; opacity:.85; cursor:pointer; }\n'
                + '.opt input { margin:2px 0 0; }\n'
                + '.foot { opacity:.5; font-size:11px; }\n'
                + '@media (max-width:480px) { :host { left:8px; right:8px; width:auto; top:56px; } }\n'
                + '@media print { :host { display:none; } }';

            const box = document.createElement('div');
            box.className = 'box';
            box.setAttribute('role', 'dialog');
            box.setAttribute('aria-label', '使用反馈');

            const head = document.createElement('div');
            head.className = 'head';
            const title = document.createElement('strong');
            title.textContent = '用了一段时间，给点反馈？';
            const close = document.createElement('button');
            close.type = 'button';
            close.className = 'close';
            close.setAttribute('aria-label', '关闭反馈窗口');
            close.textContent = '×';
            head.append(title, close);

            const body = document.createElement('p');
            body.className = 'body';
            body.textContent = '如果它让长对话顺了一点，或者你还卡在什么地方，欢迎留一句反馈。';

            const links = document.createElement('div');
            links.className = 'links';
            const greasyforkLink = document.createElement('a');
            greasyforkLink.className = 'link primary';
            greasyforkLink.href = feedbackLinks.greasyfork;
            greasyforkLink.target = '_blank';
            greasyforkLink.rel = 'noopener noreferrer';
            greasyforkLink.textContent = 'Greasy Fork 反馈';
            const githubLink = document.createElement('a');
            githubLink.className = 'link';
            githubLink.href = feedbackLinks.github;
            githubLink.target = '_blank';
            githubLink.rel = 'noopener noreferrer';
            githubLink.textContent = 'GitHub 提 Issue';
            links.append(greasyforkLink, githubLink);

            const option = document.createElement('label');
            option.className = 'opt';
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.checked = state.optOut;
            const optionText = document.createElement('span');
            optionText.textContent = '不再弹出（脚本更新后也不再提示）';
            option.append(checkbox, optionText);

            const foot = document.createElement('div');
            foot.className = 'foot';
            foot.textContent = 'v' + version;

            // 勾选即落盘：避免用户勾完直接关标签页，导致「不再弹出」没被记住。
            checkbox.addEventListener('change', () => {
                if (!feedbackState) return;
                feedbackState.optOut = checkbox.checked;
                saveFeedbackState(feedbackState);
            });
            close.addEventListener('click', dismissFeedback);
            box.addEventListener('keydown', (event) => {
                if (event.key !== 'Escape') return;
                event.preventDefault();
                event.stopPropagation();
                dismissFeedback();
            });

            box.append(head, body, links, option, foot);
            shadow.append(style, box);
            (document.body || document.documentElement).append(host);
        };

        const maybeShowFeedback = () => {
            if (!feedbackState || !feedbackEnabled()) return;
            accumulateFeedbackTime(performance.now());
            if (!shouldShowFeedback()) return;
            // 多个标签可能同时到达阈值：展示前重读一次，10 秒内已展示过就放弃。
            const latest = loadFeedbackState();
            if (latest && latest.lastShownAt > 0
                && Date.now() - latest.lastShownAt < feedbackRules.duplicateWindowMs) {
                return;
            }
            showFeedbackDialog();
        };

        const feedbackTick = () => {
            if (!feedbackState) return;
            accumulateFeedbackTime(performance.now());
            persistFeedbackUsage(false);
            maybeShowFeedback();
        };

        const handleFeedbackVisibility = () => {
            if (!feedbackState) return;
            accumulateFeedbackTime(performance.now());
            if (isFeedbackPageVisible()) maybeShowFeedback();
            else persistFeedbackUsage(true);
        };

        const handleFeedbackPageHide = () => {
            if (!feedbackState) return;
            accumulateFeedbackTime(performance.now());
            persistFeedbackUsage(true);
        };

        const startUi = () => {
            if (uiStarted || document.getElementById(panelId)) return;
            uiStarted = true;
            if (testUiEnabled) {
            panel = document.createElement('div');
            panel.id = panelId;
            shadow = panel.attachShadow({mode: 'open'});
            const uiStyle = document.createElement('style');
            uiStyle.textContent = panelStyle;
            const details = document.createElement('details');
            summary = document.createElement('summary');
            summary.textContent = '长对话优化';
            section = document.createElement('section');
            toggleButton = document.createElement('button');
            toggleButton.type = 'button';
            status = document.createElement('p');
            status.setAttribute('role', 'status');
            diagnoseButton = document.createElement('button');
            diagnoseButton.type = 'button';
            diagnoseButton.textContent = '记录 20 秒性能';
            downloadButton = document.createElement('button');
            downloadButton.type = 'button';
            downloadButton.textContent = '下载诊断结果';
            downloadButton.disabled = true;
            focusButton = document.createElement('button');
            focusButton.type = 'button';
            focusButton.textContent = '输入优先：临时收起回答';
            focusDescription = document.createElement('p');
            focusDescription.textContent = '默认关闭；只在输入或操作菜单时临时收起回答。';
            damperButton = document.createElement('button');
            damperButton.type = 'button';
            contentButton = document.createElement('button');
            contentButton.type = 'button';
            copyButton = document.createElement('button');
            copyButton.type = 'button';
            copyButton.textContent = '复制诊断摘要';
            copyButton.disabled = true;
            displayButton = document.createElement('button');
            displayButton.type = 'button';
            displayButton.textContent = '轻量显示：开';
            layerStatus = document.createElement('p');
            diagnosticStatus = document.createElement('p');
            diagnosticStatus.textContent = '仅记录耗时和数量，不记录输入文字。';
            section.append(toggleButton, status, diagnoseButton, downloadButton, focusButton, focusDescription,
                damperButton, contentButton, copyButton, displayButton, layerStatus, diagnosticStatus);
            details.append(summary, section);
            shadow.append(uiStyle, details);
            document.body.append(panel);

            toggleButton.addEventListener('click', () => setTotalEnabled(!totalEnabled));
            damperButton.addEventListener('click', () => setDamper(!layers.damper));
            contentButton.addEventListener('click', () => setContentVisibility(!layers.contentVisibility));
            focusButton.addEventListener('click', () => setFocusEnabled(!focusEnabled));
            displayButton.addEventListener('click', () => setDisplayEnabled(!layers.display));
            }

            // 不拦截浏览器查找快捷键；先恢复回答，再让原来的 Ctrl+F 或打印操作继续。
            document.addEventListener('keydown', (event) => {
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
                    if (focusEnabled) setFocusEnabled(false, true);
                    if (displayEnabled) restoreForSearch();
                }
            }, true);
            window.addEventListener('beforeprint', () => {
                // 打印期间即使正在诊断也恢复全文；该轮诊断将标记模式变化。
                if (focusEnabled) setFocusEnabled(false, true);
                if (displayEnabled) restoreForSearch();
            });

            if (testUiEnabled) {
            // 诊断仅按需运行 20 秒，数据不含正文、按键内容、消息标识或网址。
            diagnoseButton.addEventListener('click', () => {
                if (recording || typeof PerformanceObserver === 'undefined') return;
                recording = true;
                const disableButtons = [toggleButton, diagnoseButton, downloadButton, focusButton, damperButton, contentButton, copyButton, displayButton];
                for (const button of disableButtons) button.disabled = true;
                diagnosticStatus.textContent = '记录中：请正常输入、删除或点击，不必发送消息。';
                const started = performance.now();
                const startFocusEnabled = focusEnabled;
                const startLayerSnapshot = JSON.stringify({totalEnabled, layers: {...layers}, focusEnabled});
                const startNodes = document.querySelectorAll('*').length;
                const memory = /** @type {Performance & {memory?: {usedJSHeapSize: number}}} */ (performance);
                const startHeap = memory.memory?.usedJSHeapSize ?? null;
                /** @type {number|null} */
                let heapMinimum = startHeap;
                /** @type {number|null} */
                let heapPeak = startHeap;
                let heapSampleCount = 0;
                const sampleHeap = () => {
                    const value = memory.memory?.usedJSHeapSize ?? null;
                    if (value === null) return;
                    heapSampleCount += 1;
                    if (heapMinimum === null || value < heapMinimum) heapMinimum = value;
                    if (heapPeak === null || value > heapPeak) heapPeak = value;
                };
                sampleHeap();
                const heapSampleTimer = window.setInterval(sampleHeap, 500);
                let backgrounded = document.hidden;
                /** @type {Array<{type: string, durationMs: number, inputDelayMs: number, processingMs: number}>} */
                const slowEvents = [];
                /** @type {number[]} */
                const longTasks = [];
                /** @type {Array<{type: string, ms: number}>} */
                const nextFrameSamples = [];
                /** @type {Array<any>} */
                const longAnimationFrames = [];
                /** @type {PerformanceObserver[]} */
                const diagnosticObservers = [];
                /** @type {Record<string, number>} */
                const eventCounts = {};
                /** @param {Event} event */
                const countEvent = (event) => { eventCounts[event.type] = (eventCounts[event.type] ?? 0) + 1; };
                const watchVisibility = () => { backgrounded ||= document.hidden; };
                /** @param {Event} event */
                const sampleNextFrame = (event) => {
                    if (event.target instanceof Element && event.target.closest('#' + panelId)) return;
                    const type = event.type;
                    const startedAt = performance.now();
                    window.requestAnimationFrame(() => {
                        if (!recording) return;
                        if (nextFrameSamples.length < 3000) {
                            nextFrameSamples.push({type, ms: Math.round((performance.now() - startedAt) * 10) / 10});
                        }
                    });
                };
                const countedTypes = ['keydown', 'input', 'click', 'pointerover', 'compositionend'];
                for (const type of countedTypes) document.addEventListener(type, countEvent, {capture: true, passive: true});
                for (const type of ['keydown', 'input', 'click', 'pointerdown']) {
                    document.addEventListener(type, sampleNextFrame, {capture: true, passive: true});
                }
                document.addEventListener('visibilitychange', watchVisibility);
                /** @param {PerformanceEntry[]} entries */
                const collectEntries = (entries) => {
                    for (const entry of entries) {
                        if (entry.startTime < started) continue;
                        if (entry.entryType === 'longtask' && longTasks.length < 500) longTasks.push(entry.duration);
                        if (entry.entryType === 'event' && slowEvents.length < 2000) {
                            const timing = /** @type {PerformanceEntry & {processingStart: number, processingEnd: number}} */ (entry);
                            slowEvents.push({type: entry.name, durationMs: entry.duration,
                                inputDelayMs: Math.max(0, timing.processingStart - entry.startTime),
                                processingMs: Math.max(0, timing.processingEnd - timing.processingStart)});
                        }
                    }
                };
                for (const type of ['event', 'longtask']) {
                    if (!PerformanceObserver.supportedEntryTypes.includes(type)) continue;
                    const diagnosticObserver = new PerformanceObserver((list) => collectEntries(list.getEntries()));
                    diagnosticObserver.observe({type, buffered: false, ...(type === 'event' ? {durationThreshold: 16} : {})});
                    diagnosticObservers.push(diagnosticObserver);
                }
                if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
                    const loafObserver = new PerformanceObserver((list) => {
                        for (const entry of list.getEntries()) {
                            if (entry.startTime < started || longAnimationFrames.length >= 500) continue;
                            const loaf = /** @type {any} */ (entry);
                            longAnimationFrames.push({
                                durationMs: loaf.duration,
                                blockingDurationMs: loaf.blockingDuration,
                                styleAndLayoutDurationMs: loaf.styleAndLayoutDuration,
                                renderStartMs: loaf.renderStart,
                                scripts: Array.isArray(loaf.scripts)
                                    ? loaf.scripts.slice(0, 5).map(/** @param {any} script */ (script) => ({
                                        source: typeof script.sourceURL === 'string' ? script.sourceURL.split('/').pop() : null,
                                        durationMs: script.duration,
                                        invoker: script.invoker
                                    }))
                                    : []
                            });
                        }
                    });
                    loafObserver.observe({type: 'long-animation-frame', buffered: false});
                    diagnosticObservers.push(loafObserver);
                }
                const finishRecording = () => {
                    window.clearInterval(heapSampleTimer);
                    sampleHeap();
                    for (const diagnosticObserver of diagnosticObservers) {
                        collectEntries(diagnosticObserver.takeRecords());
                        diagnosticObserver.disconnect();
                    }
                    for (const type of countedTypes) document.removeEventListener(type, countEvent, true);
                    for (const type of ['keydown', 'input', 'click', 'pointerdown']) {
                        document.removeEventListener(type, sampleNextFrame, true);
                    }
                    document.removeEventListener('visibilitychange', watchVisibility);
                    const durations = slowEvents.map((event) => event.durationMs).sort((a, b) => a - b);
                    const nextFrameValues = nextFrameSamples.map((sample) => sample.ms).sort((a, b) => a - b);
                    /** @param {number[]} values @returns {number | null} */
                    const p95 = (values) => values.length ? values[Math.ceil(values.length * 0.95) - 1] : null;
                    const report = {
                        version,
                        optimizationEnabled: totalEnabled,
                        focusModeEnabled: startFocusEnabled,
                        modeChangedDuringRecording: startLayerSnapshot !== JSON.stringify({totalEnabled, layers: {...layers}, focusEnabled}),
                        layers: {damper: layers.damper, composer: layers.composer, contentVisibility: layers.contentVisibility,
                            display: layers.display, total: totalEnabled, focus: focusEnabled},
                        display: {enabled: displayEnabled, parked: parkedTurns.size, shielded: Boolean(shieldState)},
                        elapsedMs: Math.round(performance.now() - started),
                        backgrounded,
                        messageContainers: messageCount,
                        optimizedContainers: marked.size,
                        thread: getThreadStats(),
                        observerStats: getDamperSnapshot(),
                        domElementsAtStart: startNodes,
                        domElementsAtEnd: document.querySelectorAll('*').length,
                        jsHeapBytesAtStart: startHeap,
                        jsHeapBytesAtEnd: memory.memory?.usedJSHeapSize ?? null,
                        jsHeapBytesMinimum: heapMinimum,
                        jsHeapBytesPeak: heapPeak,
                        jsHeapSampleCount: heapSampleCount,
                        jsHeapGrowthBytes: startHeap !== null && heapPeak !== null ? heapPeak - startHeap : null,
                        supportedEntryTypes: PerformanceObserver.supportedEntryTypes,
                        eventCounts,
                        slowEventThresholdMs: 16,
                        recordedSlowEventP95Ms: p95(durations),
                        slowEvents,
                        longTaskCount: longTasks.length,
                        longTaskTotalMs: longTasks.reduce((a, b) => a + b, 0),
                        longTaskMaxMs: longTasks.length ? Math.max(...longTasks) : null,
                        longTasks,
                        longAnimationFrames,
                        nextFrameSamples,
                        nextFrameCount: nextFrameSamples.length,
                        nextFrameP50Ms: nextFrameValues.length ? nextFrameValues[Math.ceil(nextFrameValues.length * 0.5) - 1] : null,
                        nextFrameP95Ms: p95(nextFrameValues),
                        nextFrameMaxMs: nextFrameValues.length ? nextFrameValues[nextFrameValues.length - 1] : null,
                        note: 'slowEvents 的 P95 仅针对浏览器上报的慢事件；nextFrame 是事件到下一帧的代理，不是正式 INP。'
                    };
                    reportText = JSON.stringify(report, null, 2);
                    reportEnabled = totalEnabled;
                    reportFocusEnabled = startFocusEnabled;
                    reportLayers = {...layers};
                    recording = false;
                    for (const button of disableButtons) button.disabled = false;
                    downloadButton.disabled = false;
                    copyButton.disabled = false;
                    diagnosticStatus.textContent = '记录完成：' + slowEvents.length + ' 个慢事件，'
                        + longTasks.length + ' 个长任务。可下载结果。';
                };
                window.setTimeout(finishRecording, 20000);
            });

            // 结果只在用户点击时下载到本机，不发起网络请求。
            downloadButton.addEventListener('click', () => {
                if (!reportText) return;
                const objectUrl = URL.createObjectURL(new Blob([reportText], {type: 'application/json;charset=utf-8'}));
                const anchor = document.createElement('a');
                anchor.href = objectUrl;
                anchor.download = 'ChatGPT长对话诊断-'
                    + (reportFocusEnabled ? '专注' : reportEnabled ? '开启' : '关闭') + '-' + Date.now() + '.json';
                anchor.click();
                window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
            });

            copyButton.addEventListener('click', async () => {
                if (!reportText) return;
                try {
                    await navigator.clipboard.writeText(reportText);
                    diagnosticStatus.textContent = '诊断摘要已复制到剪贴板。';
                } catch {
                    const helper = document.createElement('textarea');
                    helper.value = reportText;
                    helper.style.position = 'fixed';
                    helper.style.opacity = '0';
                    document.body.append(helper);
                    helper.select();
                    document.execCommand('copy');
                    helper.remove();
                    diagnosticStatus.textContent = '诊断摘要已复制到剪贴板。';
                }
            });
            }

            const supportsContentVisibility = CSS.supports('content-visibility', 'auto')
                && CSS.supports('contain-intrinsic-block-size', 'auto 600px');
            if (!supportsContentVisibility) {
                layers.contentVisibility = false;
                if (testUiEnabled) {
                    contentButton.disabled = true;
                    contentButton.textContent = '历史消息轻量：浏览器不支持';
                }
            } else {
                setContentVisibility(layers.contentVisibility, false);
            }
            setDamper(layers.damper, false);
            adaptLayersToVirtualized();
            // 默认启用：不再要求长对话规模；等最新回答稳定后自动建立静态副本。
            if (!displayActivationTimer) {
                displayActivationTimer = window.setInterval(checkDisplayActivation, 1500);
            }
            if (!displayHealthTimer) {
                displayHealthTimer = window.setInterval(reconcileDisplayHealth, 5000);
                window.addEventListener('pageshow', scheduleDisplayHealthCheck);
                window.addEventListener('focus', scheduleDisplayHealthCheck);
                window.addEventListener('resume', scheduleDisplayHealthCheck);
                document.addEventListener('visibilitychange', scheduleDisplayHealthCheck);
            }
            // 正常页面不出现成功提示；只有多次捕获初始化异常且仍未启用时才提示。
            window.setTimeout(() => {
                if (testDisplayDisabled || !totalEnabled || !layers.display || displayEnabled) return;
                // 只有实际执行过多次初始化且捕获到异常时才提示；避免把 React 延迟渲染误报为页面结构失配。
                if (displayActivationAttempts < 3 || !displayActivationError) return;
                const assistants = getAssistantTurns();
                if (!assistants.length) return;
                const latest = assistants[assistants.length - 1];
                if (!isLatestGenerating(latest)) {
                    showFaultNotice('长对话优化连续初始化失败：页面结构可能已更新。可在篡改猴中停用本脚本。');
                }
            }, 12000);
            updateUi();
            // 0.6.6：使用一段时间后给一次反馈提示；只做本地计数，不发网络请求。
            if (!feedbackTimer) {
                initFeedbackState();
                if (feedbackState) {
                    feedbackActiveSince = isFeedbackPageVisible() ? performance.now() : 0;
                    feedbackTimer = window.setInterval(feedbackTick, feedbackRules.tickMs);
                    document.addEventListener('visibilitychange', handleFeedbackVisibility);
                    window.addEventListener('pagehide', handleFeedbackPageHide);
                    window.setTimeout(maybeShowFeedback, feedbackRules.checkDelayMs);
                }
            }
        };

        const boot = () => {
            try {
                startUi();
            } catch (error) {
                console.warn('[ChatGPT 长对话轻量] 初始化失败', error);
                showFaultNotice('长对话优化初始化失败，页面结构可能已更新。可在篡改猴中停用本脚本。');
            }
        };

        if (document.body) boot();
        else document.addEventListener('DOMContentLoaded', boot, {once: true});

    }
}
