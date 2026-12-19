import type editingToolbarPlugin from "src/plugin/main";
import { EditorView } from "@codemirror/view";
import { App, Notice, requireApiVersion, ItemView, ButtonComponent, WorkspaceParent, WorkspaceWindow, WorkspaceParentExt, Menu, setIcon, Platform } from "obsidian";
import { backcolorpicker, colorpicker, safeSetInnerHTML } from "src/util/util";
import { t } from "src/translations/helper";
import {
  editingToolbarSettings,
  ToolbarStyleKey,
} from "src/settings/settingsData";
import { ViewUtils } from 'src/util/viewUtils';
import { setBottomValue, setHorizontalValue } from "src/util/statusBarConstants";
import { Editor } from "obsidian";
import { setFontcolor, setBackgroundcolor } from "src/util/util";
import { AI_TOOLBAR_COMMAND_ID } from "src/ai/toolbarCommand";
import { AI_TOOLBOX_ACTIONS } from "src/ai/toolboxActions";
import { DEFAULT_REWRITE_ACTIONS, type RewriteInstruction } from "src/ai/types";

let activeDocument: Document;

// 定义视图类型到目标DOM选择器的映射
const viewTypeToSelectorMap: { [key: string]: string } = {
  markdown: ".markdown-source-view",
  thino_view: ".markdown-source-view",
  canvas: ".canvas-wrapper",
  excalidraw: ".view-header",
  image: ".image-container",
  pdf: ".view-content",
  meld_encrypted_view: ".markdown-source-view",
};

export function getRootSplits(): WorkspaceParentExt[] {

  const rootSplits: WorkspaceParentExt[] = [];

  // push the main window's root split to the list
  rootSplits.push(window.app.workspace.rootSplit as WorkspaceParent as WorkspaceParentExt)

  // @ts-expect-error floatingSplit is undocumented
  const floatingSplit = window.app.workspace.floatingSplit as WorkspaceParentExt;
  floatingSplit?.children.forEach((child: WorkspaceParentExt) => {
    // if this is a window, push it to the list
    if (child instanceof WorkspaceWindow) {
      rootSplits.push(child);
    }
  });

  return rootSplits;
}

// 收集所有承载工具栏的窗口文档（主窗口 + 所有弹出窗口）。
// 注意不能只依赖 activeWindow.document：Obsidian 1.13+ 的设置是独立 OS 窗口，
// 设置窗口获得焦点时 activeWindow 指向设置窗口的空文档，
// 按 activeWindow 清理会漏掉工作区里的旧工具栏，导致重建时重复堆叠。
export function collectToolbarDocuments(): Document[] {
  const docs = new Set<Document>();
  const add = (src?: HTMLElement | Document | null) => {
    const doc = src instanceof Document ? src : src?.ownerDocument;
    if (doc) docs.add(doc);
  };

  add(window.document);
  if (typeof activeWindow !== "undefined") {
    add(activeWindow.document);
  }

  try {
    add((window.app.workspace.rootSplit as WorkspaceParent as WorkspaceParentExt)?.containerEl);
    // @ts-expect-error floatingSplit is undocumented
    const floatingSplit = window.app.workspace.floatingSplit as WorkspaceParentExt;
    floatingSplit?.children.forEach((child: WorkspaceParentExt) => {
      add(child?.containerEl);
    });
  } catch {
    // workspace 尚未就绪时忽略，至少已覆盖 window/activeWindow 文档
  }

  return Array.from(docs);
}

function clearToolbarsInDocument(root: ParentNode) {
  const toolbars = root.querySelectorAll(".editingToolbarModalBar");
  const popovers = root.querySelectorAll(".editingToolbarPopoverBar");

  toolbars.forEach((element) => {
    if (element.firstChild) {
      element.removeChild(element.firstChild);
    }
    element.remove();
  });

  popovers.forEach((element) => {
    if (element.firstChild) {
      element.removeChild(element.firstChild);
    }
    element.remove();
  });
}

// 幂等守卫：同一容器内只允许存在一个同样式工具栏，插入前先移除旧实例。
// 防止任何调用路径（如 resize 重建）在旧实例未清理时再次插入，造成工具栏堆叠。
function removeExistingToolbarBars(container: ParentNode, style: ToolbarStyleKey) {
  container
    .querySelectorAll(`.editingToolbarModalBar[data-toolbar-style="${style}"]`)
    .forEach((element) => element.remove());
}

export function resetToolbar(plugin?: editingToolbarPlugin) {
  requireApiVersion("0.15.0")
    ? (activeDocument = activeWindow.document)
    : (activeDocument = window.document);

  collectToolbarDocuments().forEach((currentDoc) => {
    clearToolbarsInDocument(currentDoc);
  });

  // 性能优化：清理缓存
  if (plugin) {
    plugin.clearToolbarCache();
  }
}

/**
 * 退出/失焦时隐藏所有工具栏（不销毁）：Obsidian 1.15.x 会把当前 DOM 序列化为
 * 启动快照，下次启动以冻结 iframe 先行展示。序列化器（gle）只保留有布局盒的
 * 元素，且 iframe 的解析会把工具栏按钮重新挂载到各工作区容器、脱离 bar 的
 * visibility 继承，造成按钮散落错位（issue #376）。
 * 因此必须用 display:none（无布局盒，序列化器跳过整棵子树），而不是 visibility。
 */
export function hideToolbarsForSnapshot() {
  collectToolbarDocuments().forEach((doc) => {
    doc
      .querySelectorAll<HTMLElement>(".editingToolbarModalBar, .editingToolbarPopoverBar")
      .forEach((el) => el.setCssStyles({ display: "none" }));
  });
}

/** 窗口重新聚焦后恢复工具栏的布局盒，可见性由 handleeditingToolbar 决定。 */
export function restoreToolbarsAfterSnapshot() {
  collectToolbarDocuments().forEach((doc) => {
    doc
      .querySelectorAll<HTMLElement>(".editingToolbarModalBar, .editingToolbarPopoverBar")
      .forEach((el) => el.setCssStyles({ display: "" }));
  });
}


export function selfDestruct(plugin?: editingToolbarPlugin) {
  requireApiVersion("0.15.0")
    ? (activeDocument = activeWindow.document)
    : (activeDocument = window.document);

  collectToolbarDocuments().forEach((doc) => {
    clearToolbarsInDocument(doc);
  });

  // 性能优化：清理缓存
  if (plugin) {
    plugin.clearToolbarCache();
  }
}

export function isExistoolbar(
  app: App,
  plugin: editingToolbarPlugin,
  style?: ToolbarStyleKey,
  hostDocument?: Document
): HTMLElement {
  const targetDocument =
    hostDocument ||
    app.workspace.getActiveViewOfType(ItemView)?.containerEl?.ownerDocument ||
    (requireApiVersion("0.15.0") ? activeWindow.document : window.document);

  activeDocument = targetDocument;

  // 决定要查找的样式；未显式传入时，保持原有行为
  const targetStyle: ToolbarStyleKey =
    (style ||
      (plugin.positionStyle as ToolbarStyleKey) ||
      (plugin.settings.positionStyle as ToolbarStyleKey) ||
      "top");

  // 性能优化：先检查缓存
  // 注意：Top 工具栏不使用缓存，因为每个 leaf 都有独立的工具栏
  if (targetStyle !== "top") {
    const cached = plugin.getCachedToolbar(targetStyle);
    if (cached && cached.ownerDocument === targetDocument) {
      return cached;
    }
  }

  // 缓存未命中，执行 DOM 查询
  const selector = `.editingToolbarModalBar[data-toolbar-style="${targetStyle}"]`;

  let container: HTMLElement | null;

  if (targetStyle === "top") {
    // top 样式的工具栏挂在当前活动 leaf 容器下
    container =
      (app.workspace.getActiveViewOfType(ItemView)?.containerEl?.querySelector(
        selector
      )) || null;
  } else {
    // 其它样式的工具栏在整个文档范围查找
    container = targetDocument.querySelector(selector);
  }

  // 如果找到，缓存起来（但 top 工具栏不缓存）
  if (container && targetStyle !== "top") {
    plugin.setCachedToolbar(targetStyle, container);
  }

  return container ? (container) : null;
}

interface ToolbarEditorCoords {
  top: number;
  left: number;
  bottom?: number;
  right?: number;
}

interface ToolbarEditorLike {
  getCursor(mode?: 'from' | 'to' | 'head' | 'anchor'): { ch: number; line: number };
  cursorCoords?(at: boolean, unit?: string): ToolbarEditorCoords | undefined;
  coordsAtPos?(pos: unknown): ToolbarEditorCoords | null | undefined;
  posToOffset?(pos: { ch: number; line: number }): number;
  cm?: unknown;
}

interface MenuItemLike {
  setIcon(icon: string): unknown;
  iconEl?: HTMLElement;
}

const getNestedObject = (nestedObj: unknown, pathArr: Array<string | number>) => {
  return pathArr.reduce<unknown>((obj, key) =>
    (obj !== null && typeof obj === "object" && (obj as Record<string, unknown>)[key] !== 'undefined')
      ? (obj as Record<string, unknown>)[key]
      : undefined, nestedObj);
}

function setHilite(keys: unknown, how: string) {
  // need to check if existing key combo is overridden by undefining it
  if (Array.isArray(keys) && Array.isArray(keys[1]) && keys[1][0] !== undefined) {
    return how + keys.flat(2).join('+').replace('Mod', 'Ctrl') + how;
  } else {
    return how + '–' + how;
  }
}

function getHotkey(app: App, cmdid: string, highlight = false) {
  // @ts-expect-error - Obsidian API type mismatch
  const arr = app.commands.findCommand(cmdid)
  const hi = highlight ? '*' : '';
  if (arr) {
    const defkeys = arr.hotkeys ? [[getNestedObject(arr.hotkeys, [0, 'modifiers'])],
    [getNestedObject(arr.hotkeys, [0, 'key'])]] : undefined;
    // @ts-expect-error - Obsidian API type mismatch
    const ck = app.hotkeyManager.customKeys[arr.id];
    const hotkeys = ck ? [[getNestedObject(ck, [0, 'modifiers'])], [getNestedObject(ck, [0, 'key'])]] : undefined;
    return hotkeys ? setHilite(hotkeys, hi) : setHilite(defkeys, '');
  } else
    return "–"
}



export const getCoords = (editor: ToolbarEditorLike) => {
  const cursorFrom = editor.getCursor("head");
  if (editor.getCursor("head").ch !== editor.getCursor("from").ch) cursorFrom.ch = Math.max(0, cursorFrom.ch - 1);

  let coords;
  if (editor.cursorCoords) coords = editor.cursorCoords(true, "window");
  else if (editor.coordsAtPos) {
    const offset = editor.posToOffset(cursorFrom);
    // 运行时 editor.cm 是 CodeMirror 6 EditorView（类型包里声明的是 CM5 旧类型），此处按实际形状收窄
    const cmRaw: unknown = editor.cm;
    const cmCoords = (cmRaw as { coordsAtPos?: (offset: number) => ToolbarEditorCoords | null | undefined })?.coordsAtPos?.(offset);
    coords = cmCoords ?? editor.coordsAtPos(offset);
  } else return;

  return coords;
};




export function checkHtml(htmlStr: string) {
  const reg = /<[^>]+>/g;
  return reg.test(htmlStr);
}

function applyMenuItemIcon(menuItem: MenuItemLike, icon: string) {
  if (!icon) {
    menuItem.setIcon("");
    if (menuItem.iconEl) {
      menuItem.iconEl.empty();
    }
    return;
  }

  if (checkHtml(icon)) {
    menuItem.setIcon("lucide-square");
    if (menuItem.iconEl) {
      menuItem.iconEl.empty();
      safeSetInnerHTML(menuItem.iconEl, icon);
    }
    return;
  }

  menuItem.setIcon(icon);

  if (menuItem.iconEl && menuItem.iconEl.childElementCount === 0) {
    setIcon(menuItem.iconEl, icon);
  }
}

function syncToolbarVisibilityAfterAction(
  editingToolbar: HTMLElement,
  settings: editingToolbarSettings,
  effectiveStyle: ToolbarStyleKey,
  plugin: editingToolbarPlugin
) {
  const editor = plugin.commandsManager.getActiveEditor();
  const hasSelection = editor && editor.somethingSelected();

  if (settings.cMenuVisibility == false) {
    editingToolbar.setCssStyles({ visibility: "hidden" });
  } else if (effectiveStyle === "following") {
    if (!hasSelection) {
      editingToolbar.setCssStyles({ visibility: "hidden" });
    }
  } else {
    editingToolbar.setCssStyles({ visibility: "visible" });
  }
}

const AI_REWRITE_ICON_MAP: Record<RewriteInstruction, string> = {
  improve: "lucide-wand-2",
  "fix-grammar": "lucide-spell-check-2",
  "make-shorter": "lucide-minimize-2",
  "make-longer": "lucide-maximize-2",
  simplify: "lucide-align-left",
  professional: "lucide-briefcase",
  casual: "lucide-message-circle-more",
  "translate-en": "lucide-languages",
  "translate-zh": "lucide-languages",
  "translate-ja": "lucide-languages",
  "translate-de": "lucide-languages",
  "translate-fr": "lucide-languages",
  "translate-es": "lucide-languages",
  explain: "lucide-info",
  summarize: "lucide-file-text",
  continue: "lucide-pencil-line",
  custom: "lucide-message-square",
};

const AI_BUTTON_LABEL_KEYS: Record<string, string> = {
  "editing-toolbar:ai-inline-completion": "AI Complete",
  "editing-toolbar:ai-canvas-expand": "AI Canvas Expand",
  "editing-toolbar:ai-canvas-global-prompt": "AI Canvas Prompt",
  "editing-toolbar:ai-rewrite-improve": "AI Rewrite",
  "editing-toolbar:ai-rewrite-continue": "AI Continue",
  "editing-toolbar:ai-rewrite-custom": "AI Custom",
  "editing-toolbar:ai-tools:improve": "AI Rewrite",
  "editing-toolbar:ai-tools:fix-grammar": "AI Fix",
  "editing-toolbar:ai-tools:make-shorter": "AI Shorten",
  "editing-toolbar:ai-tools:make-longer": "AI Expand",
  "editing-toolbar:ai-tools:simplify": "AI Simplify",
  "editing-toolbar:ai-tools:professional": "AI Professional",
  "editing-toolbar:ai-tools:casual": "AI Casual",
  "editing-toolbar:ai-tools:translate-en": "AI Translate",
  "editing-toolbar:ai-tools:translate-zh": "AI Translate",
  "editing-toolbar:ai-tools:translate-ja": "AI Translate",
  "editing-toolbar:ai-tools:translate-de": "AI Translate",
  "editing-toolbar:ai-tools:translate-fr": "AI Translate",
  "editing-toolbar:ai-tools:translate-es": "AI Translate",
  "editing-toolbar:ai-tools:explain": "AI Explain",
  "editing-toolbar:ai-tools:summarize": "AI Summarize",
  "editing-toolbar:ai-tools:continue": "AI Continue",
  "editing-toolbar:ai-tools:custom": "AI Custom",
  "editing-toolbar:ai-toolbox:list": "AI List",
  "editing-toolbar:ai-toolbox:table": "AI Table",
  "editing-toolbar:ai-toolbox:frontmatter": "AI Frontmatter",
  "editing-toolbar:ai-toolbox:canvas": "AI Canvas",
};

const CANVAS_ONLY_AI_ACTION_IDS = new Set<string>([
  "editing-toolbar:ai-canvas-expand",
  "editing-toolbar:ai-canvas-global-prompt",
]);

function setLastAIAction(plugin: editingToolbarPlugin, commandId: string) {
  plugin.lastExecutedCommand = commandId;
  plugin.lastExecutedCommandName = AI_BUTTON_LABEL_KEYS[commandId]
    ? t(AI_BUTTON_LABEL_KEYS[commandId])
    : t("AI");
}

function isCanvasOnlyAIAction(commandId?: string | null): boolean {
  return !!commandId && CANVAS_ONLY_AI_ACTION_IDS.has(commandId);
}

function getAIToolbarButtonLabel(plugin: editingToolbarPlugin): string {
  const commandId = plugin.lastExecutedCommand;
  const isCanvasScene = plugin.app.workspace.getActiveViewOfType(ItemView)?.getViewType() === "canvas";
  const activeEditor = plugin.commandsManager?.getActiveEditor?.();

  if ((!commandId || isCanvasOnlyAIAction(commandId)) && isCanvasScene && !activeEditor) {
    return t("AI Canvas Prompt");
  }

  if (commandId && AI_BUTTON_LABEL_KEYS[commandId] && (!isCanvasOnlyAIAction(commandId) || isCanvasScene)) {
    return t(AI_BUTTON_LABEL_KEYS[commandId]);
  }

  if (commandId?.startsWith("editing-toolbar:ai") && plugin.lastExecutedCommandName && (!isCanvasOnlyAIAction(commandId) || isCanvasScene)) {
    return plugin.lastExecutedCommandName;
  }

  return t("AI");
}

function estimateAIToolbarButtonWidth(
  plugin: editingToolbarPlugin,
  effectiveStyle: ToolbarStyleKey,
  buttonWidth: number,
): number {
  if (effectiveStyle === "fixed") {
    return buttonWidth + 6;
  }

  const label = getAIToolbarButtonLabel(plugin);
  const estimatedLabelWidth = Math.min(Math.max(label.length * 6.2, 12), 32);
  return Math.max(buttonWidth + estimatedLabelWidth + 18, 57);
}

function shouldMoveButtonToMoreMenu(
  currentWidth: number,
  nextWidth: number,
  leafwidth: number,
  buttonWidth: number,
  toolbarStyle?: ToolbarStyleKey,
  widthsIncludeMargins?: boolean,
): boolean {
  // 宽度未知（布局尚未测量完成）时按溢出处理：宁可把按钮先收进 more 菜单，
  // 也不要把全部按钮塞进流内工具栏、撑大宿主的最小内容宽度（issue #376）。
  if (!Number.isFinite(leafwidth) || leafwidth <= 0) {
    return true;
  }

  if (leafwidth <= 100) {
    return false;
  }

  // widthsIncludeMargins：宽度来自真实渲染（offsetWidth + 外边距），按钮间距已
  // 包含在内，不再叠加 gap 估算；估算路径（generateMenu 首次分割）保持原口径。
  const estimatedGapWidth = widthsIncludeMargins
    ? 0
    : Math.max(1, Math.round(currentWidth / Math.max(buttonWidth, 1))) * 6;
  const reservedMoreButtonWidth = buttonWidth + 12;
  const reservedFollowingBufferWidth = toolbarStyle === "following" ? buttonWidth + 10 : 0;
  const shouldReserveExtraTouchSpace = Platform.isMobileApp || toolbarStyle === "mobile";
  const reservedTouchBufferWidth = shouldReserveExtraTouchSpace ? 14 : 0;
  const availableWidth = Math.max(leafwidth - 16, buttonWidth * 2);

  return currentWidth + nextWidth + estimatedGapWidth + reservedMoreButtonWidth + reservedFollowingBufferWidth + reservedTouchBufferWidth >= availableWidth;
}

// 解析 top 样式工具栏的插入目标元素（generateMenu 与重排逻辑共用）
function resolveTopTargetDom(
  currentleaf: HTMLElement | null | undefined,
  viewType?: string,
): HTMLElement | null {
  const selector = viewTypeToSelectorMap[viewType];
  let targetDom: HTMLElement | null =
    selector ? currentleaf?.querySelector<HTMLElement>(selector) ?? null : null;

  if (!targetDom) {
    const viewContent = currentleaf?.querySelector<HTMLElement>(".view-content");
    if (viewContent) {
      const childDivs = viewContent.querySelectorAll<HTMLElement>(":scope > div");
      targetDom = childDivs.length > 0 ? childDivs[0] : viewContent;
    }
  }
  return targetDom ?? null;
}

// 计算溢出判断所用的可用宽度（generateMenu 与重排逻辑共用，口径必须一致）
function computeToolbarLeafWidth(
  plugin: editingToolbarPlugin,
  style: ToolbarStyleKey,
  targetDocument: Document,
  targetDom?: HTMLElement | null,
  currentleaf?: HTMLElement | null,
): number {
  if (style === "top") {
    const targetWidth = targetDom?.clientWidth || targetDom?.offsetWidth || 0;
    const leafWidth = currentleaf?.clientWidth || currentleaf?.getBoundingClientRect().width || 0;
    const viewportWidth = targetDocument.defaultView?.innerWidth || 0;
    const widthCandidates = [targetWidth, leafWidth, viewportWidth].filter((width) => width > 0);
    return widthCandidates.length > 0 ? Math.min(...widthCandidates) : 0;
  }

  if (plugin.settings.appendMethod === "workspace") {
    const workspaceWidth = targetDocument.body?.clientWidth || 0;
    const viewportWidth = targetDocument.defaultView?.innerWidth || 0;
    const widthCandidates = [workspaceWidth, viewportWidth].filter((width) => width > 0);
    return widthCandidates.length > 0 ? Math.min(...widthCandidates) : 0;
  }

  return targetDocument.defaultView?.innerWidth || targetDocument.body?.clientWidth || 0;
}

// 计算溢出分割所用的按钮宽度：优先取真实渲染宽度（offsetWidth + 水平外边距，
// 即按钮实际占位），尚未布局完成（offsetWidth 为 0）时退回与 generateMenu
// 一致的类名估算。类名估算与真实渲染存在偏差（AI 标签、特殊按钮），会让个别
// 本应进入溢出面板的按钮在启动首帧挤在主栏尾部（issue #376）。
function getToolbarButtonLogicalWidth(
  buttonEl: Element,
  buttonWidth: number,
  plugin: editingToolbarPlugin,
  style: ToolbarStyleKey,
): { width: number; actual: boolean } {
  const offsetWidth = (buttonEl as HTMLElement).offsetWidth || 0;
  if (offsetWidth > 0) {
    const view = buttonEl.ownerDocument?.defaultView;
    const computed = view?.getComputedStyle(buttonEl);
    const margin =
      (parseFloat(computed?.marginLeft || "0") || 0) +
      (parseFloat(computed?.marginRight || "0") || 0);
    return { width: offsetWidth + margin, actual: true };
  }
  const cls = buttonEl.className || "";
  if (cls.includes("editingToolbarCommandsubItem-ai")) {
    return { width: estimateAIToolbarButtonWidth(plugin, style, buttonWidth), actual: false };
  }
  if (cls.includes("editingToolbarCommandItem")) {
    return { width: buttonWidth, actual: false };
  }
  if (cls.includes("editingToolbarCommandsubItem")) {
    return {
      width: cls.includes("editingToolbarCommandsubItem-font-color")
        ? buttonWidth
        : buttonWidth + 2,
      actual: false,
    };
  }
  return { width: buttonWidth, actual: false };
}

// 轻量重排：宽度变化后只调整按钮在主栏与溢出面板之间的分布，
// 不销毁重建工具栏（避免闪烁，也杜绝重建路径带来的重复创建风险）。
// 按钮在命令顺序上是前缀（主栏）/后缀（溢出面板）的分布，重排即移动分割点。
// 返回 false 表示结构不完整、无法重排，调用方应回退到完整重建。
export function relayoutToolbarOverflow(
  app: App,
  plugin: editingToolbarPlugin,
  style: ToolbarStyleKey,
  hostDocument?: Document,
): boolean {
  const targetDocument =
    hostDocument ||
    app.workspace.getActiveViewOfType(ItemView)?.containerEl?.ownerDocument ||
    (requireApiVersion("0.15.0") ? activeWindow.document : window.document);

  let bar: HTMLElement | null;
  let popover: HTMLElement | null;

  if (style === "top") {
    const containerEl = app.workspace.getActiveViewOfType(ItemView)?.containerEl;
    bar = containerEl?.querySelector<HTMLElement>('.editingToolbarModalBar[data-toolbar-style="top"]') ?? null;
    popover = containerEl?.querySelector<HTMLElement>("#editingToolbarPopoverBar") ?? null;
  } else {
    bar = targetDocument.querySelector<HTMLElement>(`.editingToolbarModalBar[data-toolbar-style="${style}"]`);
    popover = targetDocument.querySelector<HTMLElement>(`.editingToolbarPopoverBar[data-toolbar-style="${style}"]`);
  }

  if (!bar || !popover) {
    return false;
  }

  const isToolbarButton = (el: Element) =>
    el.tagName === "BUTTON" &&
    /editingToolbarCommand(Item|subItem)/.test(el.className || "");

  const barButtons = Array.from(bar.children).filter(isToolbarButton);
  const popoverButtons = Array.from(popover.children).filter(isToolbarButton);
  const allButtons = [...barButtons, ...popoverButtons];
  if (allButtons.length === 0) {
    return false;
  }

  const appearanceStore = (plugin.settings.appearanceByStyle || {});
  const appearanceForStyle = (appearanceStore[style] || {});
  const resolvedIconSize = appearanceForStyle.toolbarIconSize ?? plugin.toolbarIconSize ?? 18;
  const buttonWidth = resolvedIconSize + 8;

  let leafwidth = 0;
  if (style === "top") {
    const view = app.workspace.getActiveViewOfType(ItemView);
    const currentleaf = view?.containerEl;
    const targetDom = resolveTopTargetDom(currentleaf, view?.getViewType());
    leafwidth = computeToolbarLeafWidth(plugin, style, targetDocument, targetDom, currentleaf);
  } else {
    leafwidth = computeToolbarLeafWidth(plugin, style, targetDocument);
  }
  if (leafwidth <= 0) {
    return false;
  }

  // 复算溢出分割点
  let btnwidth = 0;
  let newSplit = 0;
  let measuredAnyActual = false;
  allButtons.forEach((buttonEl) => {
    const { width, actual } = getToolbarButtonLogicalWidth(buttonEl, buttonWidth, plugin, style);
    if (actual) measuredAnyActual = true;
    if (!shouldMoveButtonToMoreMenu(btnwidth, width, leafwidth, buttonWidth, style, measuredAnyActual)) {
      newSplit++;
    }
    btnwidth += width;
  });

  const oldSplit = barButtons.length;
  const moreMenu = bar.querySelector<HTMLElement>(":scope > .more-menu");

  if (newSplit < oldSplit) {
    // 收窄：把主栏尾部的按钮按命令顺序移到溢出面板最前面
    for (let i = oldSplit - 1; i >= newSplit; i--) {
      popover.insertBefore(barButtons[i], popover.firstChild);
    }
  } else if (newSplit > oldSplit) {
    // 加宽：把溢出面板头部的按钮按命令顺序移回主栏末尾（more-menu 之前）
    for (let i = 0; i < newSplit - oldSplit; i++) {
      const buttonEl = popoverButtons[i];
      if (moreMenu) {
        bar.insertBefore(buttonEl, moreMenu);
      } else {
        bar.appendChild(buttonEl);
      }
    }
  }

  // 同步 more-menu 按钮的存在性
  const needsMore = newSplit < allButtons.length;
  if (needsMore && !moreMenu) {
    plugin.setIS_MORE_Button(true);
    createMoremenu(app, plugin, bar as HTMLDivElement);
  } else if (!needsMore && moreMenu) {
    moreMenu.remove();
    popover.setCssStyles({ visibility: "hidden", height: "0" });
    plugin.setIS_MORE_Button(false);
  }

  // 与 generateMenu 相同的 cMenuWidth 同步逻辑：
  // 忽略空命令列表（btnwidth === 0），并避免非 top 工具栏覆盖 top 宽度缓存
  const measuredWidth = Number(btnwidth);
  if (
    measuredWidth > 0 &&
    (style === "top" || !plugin.isTopToolbarActive()) &&
    Math.abs(plugin.settings.cMenuWidth - measuredWidth) > 4
  ) {
    plugin.settings.cMenuWidth = measuredWidth;
    window.setTimeout(() => {
      void plugin.saveSettings();
    }, 100);
  }

  return true;
}

async function executeAIToolbarAction(
  plugin: editingToolbarPlugin,
  actionId: string,
  editor?: Editor | null,
): Promise<boolean> {
  // 面板类操作（自定义改写 / Canvas 提示）不依赖 provider，直接打开；
  // provider 检查只用于真正发起 AI 请求的操作。
  if (actionId === "editing-toolbar:ai-canvas-expand") {
    return plugin.aiManager.openCanvasNodeExpansionModal();
  }

  if (actionId === "editing-toolbar:ai-canvas-global-prompt") {
    return plugin.aiManager.openCanvasGlobalPromptModal();
  }

  if (actionId === "editing-toolbar:ai-tools:custom" || actionId === "editing-toolbar:ai-rewrite-custom") {
    if (plugin.app.workspace.getActiveViewOfType(ItemView)?.getViewType() === "canvas" && !editor) {
      return plugin.aiManager.openCanvasGlobalPromptModal();
    }
    return plugin.aiManager.openCustomRewrite(editor);
  }

  if ((await plugin.aiManager.getToolbarRouteState()) === "unavailable") {
    new Notice(await plugin.aiManager.getProviderRouteStatusText());
    return false;
  }

  if (actionId === "editing-toolbar:ai-inline-completion") {
    return plugin.aiManager.triggerInlineCompletion(editor);
  }

  if (actionId.startsWith("editing-toolbar:ai-toolbox:")) {
    return plugin.aiManager.runToolboxAction(editor, actionId.replace("editing-toolbar:ai-toolbox:", ""));
  }

  const rewriteInstruction = actionId.startsWith("editing-toolbar:ai-tools:")
    ? actionId.replace("editing-toolbar:ai-tools:", "")
    : actionId === "editing-toolbar:ai-rewrite-improve"
      ? "improve"
      : actionId === "editing-toolbar:ai-rewrite-continue"
        ? "continue"
        : null;

  if (rewriteInstruction) {
    return plugin.aiManager.startRewrite(editor, rewriteInstruction as RewriteInstruction);
  }

  return plugin.aiManager.triggerInlineCompletion(editor);
}

const hideToolbarSyncedDocuments = new WeakSet<Document>();

/**
 * 同步编辑器 hide-toolbar 状态到工具栏（替代 CSS :has，官方性能建议）。
 * hide-toolbar 类出现在编辑器上时（如 Hover Editor 的隐藏选项），隐藏工具栏。
 */
function syncHideToolbarState(doc: Document) {
  const hidden = !!doc.querySelector(".hide-toolbar");
  doc.querySelectorAll<HTMLElement>("#editingToolbarModalBar, #editingToolbarPopoverBar").forEach((bar) => {
    bar.classList.toggle("editing-toolbar-force-hidden", hidden);
  });
}

function ensureHideToolbarSync(doc: Document) {
  if (hideToolbarSyncedDocuments.has(doc)) {
    syncHideToolbarState(doc);
    return;
  }
  hideToolbarSyncedDocuments.add(doc);
  syncHideToolbarState(doc);
  const scope = doc.querySelector(".workspace") ?? doc.body;
  if (!scope) return;
  // setTimeout 防抖（后台窗口的 requestAnimationFrame 会被暂停，导致状态同步被吞）
  let syncTimer: number | null = null;
  const observer = new MutationObserver(() => {
    if (syncTimer !== null) return;
    syncTimer = window.setTimeout(() => {
      syncTimer = null;
      syncHideToolbarState(doc);
    }, 100);
  });
  observer.observe(scope, { subtree: true, attributes: true, attributeFilter: ["class"] });
}

/** 给工具栏宿主容器加标记类（供 CSS 替代 :has 的父级条件样式） */
function markToolbarHostContainers(targetDom: HTMLElement) {
  targetDom.closest(".view-content")?.addClass("has-editing-toolbar");
  targetDom.closest(".workspace-leaf-content")?.addClass("has-editing-toolbar");
  targetDom.closest(".memo-editor-wrapper")?.addClass("has-editing-toolbar");
  targetDom.closest(".common-editor-inputer")?.addClass("has-editing-toolbar");
}

export function createDiv(selector: string) {
  const div = window.createDiv();
  div.addClass(selector);
  return div;
}


export function createTablecell(app: App, plugin: editingToolbarPlugin, el: string, root?: ParentNode) {
  requireApiVersion("0.15.0") ? activeDocument = activeWindow.document : activeDocument = window.document;

  const container = root || (isExistoolbar(app, plugin));
  const tab = container?.querySelector('#' + el);
  if (tab) {
    // 加固调色板色块颜色：把 style 属性里的 background-color 提升为内联 !important，
    // 防止主题/插件样式表用 !important 把色块覆盖成纯色（issue #88）
    tab.querySelectorAll<HTMLElement>("td[style*=background-color]").forEach((td) => {
      const m = td.getAttribute("style")?.match(/background-color:s*([^;]+)/);
      if (m) td.style.setProperty("background-color", m[1].trim(), "important");
    });
    // @ts-expect-error - Obsidian API type mismatch
    const rows = tab.rows;
    const rlen = rows.length;
    for (let i = 1; i < rlen; i++) {
      //遍历所有行
      const cells = rows[i].cells; //得到这一行的所有单元格
      for (let j = 0; j < cells.length; j++) {
        //给每一个单元格添加click事件
        cells[j].onclick = function (event: MouseEvent) {
          event.preventDefault();
          event.stopPropagation();
          const editor = plugin.commandsManager.getActiveEditor();
          let backcolor = (event.currentTarget as HTMLElement).style.backgroundColor;
          if (backcolor != "") {
            backcolor = setcolorHex(backcolor);
            if (el == "x-color-picker-table") {
              plugin.settings.cMenuFontColor = backcolor;
              setFontcolor(backcolor, editor, plugin);
              const font_colour_dom = activeDocument.querySelectorAll("#change-font-color-icon")
              font_colour_dom.forEach(element => {
                const ele = element as HTMLElement
                ele.style.fill = backcolor;
              });

            } else if (el == "x-backgroundcolor-picker-table") {
              plugin.settings.cMenuBackgroundColor = backcolor;
              setBackgroundcolor(backcolor, editor);
              const background_colour_dom = activeDocument.querySelectorAll("#change-background-color-icon")
              background_colour_dom.forEach(element => {
                const ele = element as HTMLElement
                ele.style.fill = backcolor;
              });


              //  background_colour_dom.style.fill = plugin.settings.cMenuBackgroundColor;
            }
            void plugin.saveSettings();
          }
        };

      }
    }
  }
}


export const setcolorHex = function (color: string) {
  const that = color;

  const reg = /^#([0-9a-fA-f]{3}|[0-9a-fA-f]{6})$/;
  if (/^(rgb|RGB)/.test(that)) {
    const aColor = that.replace(/(?:\(|\)|rgb|RGB)*/g, "").split(",");
    let strHex = "#";
    for (let i = 0; i < aColor.length; i++) {
      let hex = Number(aColor[i]).toString(16);
      if (hex === "0") {
        hex += hex;
      }
      if (hex.length == 1) {
        hex = '0' + hex;
      }
      strHex += hex;
    }
    if (strHex.length !== 7) {
      strHex = that;
    }
    return strHex;
  } else if (reg.test(that)) {
    const aNum = that.replace(/#/, "").split("");
    if (aNum.length === 6) {
      return that;
    } else if (aNum.length === 3) {
      let numHex = "#";
      for (let i = 0; i < aNum.length; i += 1) {
        numHex += aNum[i] + aNum[i];
      }
      return numHex;
    }
  } else {
    return that;
  }
};

export function createMoremenu(app: App, plugin: editingToolbarPlugin, selector: HTMLDivElement) {
  const view = app.workspace.getActiveViewOfType(ItemView);
  if (!ViewUtils.isAllowedViewType(view)) return;

  if (!plugin.IS_MORE_Button) return;

  const toolbarStyle = selector.getAttribute("data-toolbar-style");
  const Morecontainer = (toolbarStyle
    ? selector.ownerDocument?.querySelector<HTMLElement>(`.editingToolbarPopoverBar[data-toolbar-style="${toolbarStyle}"]`)
    : view.containerEl.querySelector<HTMLElement>("#editingToolbarPopoverBar"));

  if (!Morecontainer) {
    plugin.setIS_MORE_Button(false);
    return;
  }

  const resetMorePopoverPosition = (popoverEl: HTMLElement) => {
    popoverEl.style.removeProperty("left");
    popoverEl.style.removeProperty("top");
    popoverEl.style.removeProperty("right");
    popoverEl.style.removeProperty("bottom");
    popoverEl.style.removeProperty("transform");
    popoverEl.style.removeProperty("margin");
    popoverEl.style.removeProperty("position");
  };

  const positionMorePopover = (anchorEl: HTMLElement, popoverEl: HTMLElement, currentToolbarStyle?: string | null) => {
    if (currentToolbarStyle !== "following") {
      resetMorePopoverPosition(popoverEl);
      return;
    }

    const ownerWindow = popoverEl.ownerDocument.defaultView ?? window;
    const anchorRect = anchorEl.getBoundingClientRect();
    const popoverWidth = Math.max(popoverEl.offsetWidth, popoverEl.scrollWidth);
    const popoverHeight = Math.max(popoverEl.offsetHeight, popoverEl.scrollHeight);
    const horizontalPadding = 12;
    const verticalGap = 8;
    const maxLeft = Math.max(horizontalPadding, ownerWindow.innerWidth - popoverWidth - horizontalPadding);

    let left = anchorRect.right - popoverWidth;
    if (popoverWidth <= 0) {
      left = anchorRect.left;
    }
    left = Math.min(Math.max(left, horizontalPadding), maxLeft);

    let top = anchorRect.bottom + verticalGap;
    if (popoverHeight > 0 && top + popoverHeight > ownerWindow.innerHeight - horizontalPadding) {
      top = Math.max(horizontalPadding, anchorRect.top - popoverHeight - verticalGap);
    }

    popoverEl.setCssStyles({ position: "fixed" });
    popoverEl.style.left = `${left}px`;
    popoverEl.style.top = `${top}px`;
    popoverEl.setCssStyles({ right: "auto" });
    popoverEl.setCssStyles({ bottom: "auto" });
    popoverEl.setCssStyles({ transform: "none" });
    popoverEl.setCssStyles({ margin: "0" });
  };

  const cMoreMenu = selector.createSpan();
  cMoreMenu.addClass("more-menu");
  const morebutton = new ButtonComponent(cMoreMenu);
  morebutton
    .setClass("editingToolbarCommandItem")
    .setTooltip(t("More"))
    .onClick(() => {
      if (Morecontainer.style.visibility == "hidden") {
        Morecontainer.setCssStyles({ visibility: "visible" });
        Morecontainer.setCssStyles({ height: "32px" });
        positionMorePopover(morebutton.buttonEl, Morecontainer, toolbarStyle);
      } else {
        Morecontainer.setCssStyles({ visibility: "hidden" });
        Morecontainer.setCssStyles({ height: "0" });
      }
    });
  safeSetInnerHTML(morebutton.buttonEl, `<svg  width="14" height="14"  version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" enable-background="new 0 0 1024 1024" xml:space="preserve"><path fill="#666" d="M510.29 14.13 q17.09 -15.07 40.2 -14.07 q23.12 1 39.2 18.08 l334.66 385.92 q25.12 30.15 34.16 66.83 q9.04 36.68 0.5 73.87 q-8.54 37.19 -32.66 67.34 l-335.67 390.94 q-15.07 18.09 -38.69 20.1 q-23.62 2.01 -41.71 -13.07 q-18.08 -15.08 -20.09 -38.19 q-2.01 -23.12 13.06 -41.21 l334.66 -390.94 q11.06 -13.06 11.56 -29.65 q0.5 -16.58 -10.55 -29.64 l-334.67 -386.92 q-15.07 -17.09 -13.56 -40.7 q1.51 -23.62 19.59 -38.7 ZM81.17 14.13 q17.08 -15.07 40.19 -14.07 q23.11 1 39.2 18.08 l334.66 385.92 q25.12 30.15 34.16 66.83 q9.04 36.68 0.5 73.87 q-8.54 37.19 -32.66 67.34 l-335.67 390.94 q-15.07 18.09 -38.69 20.6 q-23.61 2.51 -41.7 -12.57 q-18.09 -15.08 -20.1 -38.69 q-2.01 -23.62 13.06 -41.71 l334.66 -390.94 q11.06 -13.06 11.56 -29.65 q0.5 -16.58 -10.55 -29.64 l-334.66 -386.92 q-15.08 -17.09 -13.57 -40.7 q1.51 -23.62 19.6 -38.7 Z"/></svg>`);
  plugin.setIS_MORE_Button(false);
  return cMoreMenu;
}

export function quiteFormatbrushes(plugin: editingToolbarPlugin) {
  plugin.quiteAllFormatBrushes();
}


export function setFormateraser(plugin: editingToolbarPlugin, editor: Editor) {
  // const editor = app.workspace.activeLeaf.view?.editor;

  let selectText = editor.getSelection();
  if (!selectText || selectText.trim() === "") {
    return;
  }
  //const cursor = editor.getCursor();
  // if (selectText == null || selectText == "") {
  //   quiteFormatbrushes(plugin);
  //   plugin.setEN_Text_Format_Brush(true);
  //   plugin.Temp_Notice = new Notice(t("Clear formatting brush ON!\nClick the  mouse middle or right key to close the formatting-brush"), 0);

  // } else {
  // 处理 callout 格式
  // 处理最外层的 callout 格式，每次只脱一层壳
  // 检查是否是 callout 格式
  if (selectText.match(/^>\s*\[![\w\s]*\]/m)) {
    // 处理 callout 格式
    const lines = selectText.split('\n');
    const result = [];
    let inCallout = false;
    let calloutLevel = 0;
    let foundFirstCallout = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // 检测 callout 开始
      const calloutMatch = line.match(/^(>+)\s*\[!([\w\s]*)\]\s*(.*?)$/);
      if (calloutMatch && !foundFirstCallout) {
        // 找到第一个 callout，记录其级别
        calloutLevel = calloutMatch[1].length;
        foundFirstCallout = true;

        // 如果有标题，保留标题
        if (calloutMatch[3].trim()) {
          result.push(calloutMatch[3].trim());
        }

        inCallout = true;
        continue;
      }

      // 处理 callout 内容
      if (inCallout) {
        const linePrefix = line.match(/^(>+)\s*/);
        if (linePrefix && linePrefix[1].length >= calloutLevel) {
          // 这行是当前 callout 的一部分
          // 去除与当前 callout 级别相同的前缀
          const newLine = line.replace(new RegExp(`^>{${calloutLevel}}\\s*`), '');

          // 如果有更深层次的 >，保留它们
          result.push(newLine);
        } else {
          // 这行不是当前 callout 的一部分
          inCallout = false;
          result.push(line);
        }
      } else {
        result.push(line);
      }
    }

    editor.replaceSelection(result.join('\n'));
    return;
  }
  const mdText = /(^#+\s|^#(?=\s)|^>|- \[( |x)\]|^\+ |<[^<>]+?>|^1\. |^\s*- |^-+$|^\*+$)/mg;
  selectText = selectText.replace(mdText, "");
  selectText = selectText.replace(/^[ ]+|[ ]+$/mg, "");
  selectText = selectText.replace(/!?\[\[([^[\]|]*\|)*([^()[\]]+)\]\]/g, "$2");
  selectText = selectText.replace(/!?\[+([^[\]()]+)\]+\(([^()]+)\)/g, "$1");
  selectText = selectText.replace(/`([^`]+)`/g, "$1");
  selectText = selectText.replace(/_([^_]+)_/g, "$1");
  // Obsidian 1.14 彩色高亮会把颜色 emoji 写在 == 之后（如 ==🟠文字==），
  // 它属于高亮格式的一部分，清除高亮时一并去掉
  selectText = selectText.replace(/==(?:🔴|🟠|🟡|🟢|🔵|🟣)?([^=]+)==/g, "$1");
  selectText = selectText.replace(/\*\*\*([^*]+)\*\*\*/g, "$1");
  selectText = selectText.replace(/\*\*?([^*]+)\*\*?/g, "$1");
  selectText = selectText.replace(/~~([^~]+)~~/g, "$1");

  // selectText = selectText.replace(/(\r*\n)+/mg, "\r\n");
  editor.replaceSelection(selectText);

  //editor.setSelection(cursor);



  //app.commands.executeCommandById("editor:clear-formatting");
}

export function createFollowingbar(
  app: App,
  iconSize: number,
  plugin: editingToolbarPlugin,
  editor: Editor,
  forceShow: boolean = false,
  hostDocument?: Document
) {
  const targetDocument =
    hostDocument ||
    (editor as Editor & { cm?: { dom?: { ownerDocument?: Document }; contentDOM?: { ownerDocument?: Document } } })?.cm?.dom?.ownerDocument ||
    (editor as Editor & { cm?: { dom?: { ownerDocument?: Document }; contentDOM?: { ownerDocument?: Document } } })?.cm?.contentDOM?.ownerDocument ||
    app.workspace.getActiveViewOfType(ItemView)?.containerEl?.ownerDocument ||
    (requireApiVersion("0.15.0") ? activeWindow.document : window.document);

  // 获取或创建“following”样式的工具栏
  let editingToolbarModalBar = isExistoolbar(app, plugin, "following", targetDocument);

  // 检查视图类型
  const view = app.workspace.getActiveViewOfType(ItemView);
  if (!ViewUtils.isAllowedViewType(view)) {
    if (editingToolbarModalBar) {
      editingToolbarModalBar.setCssStyles({ visibility: "hidden" });
    }
    return;
  }

  // 仅处理 following 样式（支持新开关 & 向后兼容）
  const followingEnabled =
    // New multi-toolbar toggle
    plugin.settings.enableFollowingToolbar ||
    // Legacy single-style behaviour: no other style is explicitly enabled
    (!plugin.settings.enableTopToolbar &&
      !plugin.settings.enableFixedToolbar &&
      plugin.positionStyle === "following");

  if (!followingEnabled) return;

  if (!editingToolbarModalBar) {
    editingToolbarPopover(app, plugin, "following", targetDocument);
    editingToolbarModalBar = isExistoolbar(app, plugin, "following", targetDocument);
  }

  const viewType = view?.getViewType();
  const isMarkdownView = viewType === "markdown";

  let height: number;
  if (plugin.settings.aestheticStyle === "tiny") {
    height = 30;
  } else {
    height = iconSize + 14;
  }

  if (isMarkdownView) {
    // 处理 Markdown 视图
    if (ViewUtils.isSourceMode(view)) {
      // 源码模式
      if (editingToolbarModalBar) {
        // 当 forceShow 为 true 或有文本选中时显示工具栏
        const shouldShow = forceShow || editor.somethingSelected();
        editingToolbarModalBar.style.visibility = shouldShow ? "visible" : "hidden";

        // 仅在工具栏可见时执行后续操作
        if (editingToolbarModalBar.style.visibility === "visible") {
          // 设置工具栏样式
          editingToolbarModalBar.style.height = height + "px";
          editingToolbarModalBar.addClass("editingToolbarFlex");
          editingToolbarModalBar.removeClass("editingToolbarGrid");

          // 计算工具栏位置
          positionToolbar(editingToolbarModalBar, editor);
        }
      }
    } else {
      // 阅读模式隐藏工具栏
      if (editingToolbarModalBar) {
        editingToolbarModalBar.setCssStyles({ visibility: "hidden" });
      }
    }
  } else {
    // 处理其他视图类型（canvas等）
    if (editingToolbarModalBar) {
      editingToolbarModalBar.setCssStyles({ visibility: "visible" });
      editingToolbarModalBar.style.height = height + "px";
      editingToolbarModalBar.addClass("editingToolbarFlex");
      editingToolbarModalBar.removeClass("editingToolbarGrid");
    }
  }
}


function positionToolbarForTableCell(
  toolbar: HTMLElement,
  editorRect: DOMRect,
  toolbarWidth: number,
  toolbarHeight: number,
): boolean {
  const doc = toolbar.ownerDocument;
  const cellEditor = doc.activeElement?.closest<HTMLElement>(".cm-table-widget .cm-editor");
  const viewport = doc.defaultView;
  if (!cellEditor || !viewport) return false;

  // The main editor reports the table widget bounds for a selection inside a cell.
  const cellView = EditorView.findFromDOM(cellEditor);
  if (!cellView) return false;
  const { from, to, empty } = cellView.state.selection.main;
  if (empty) return false;

  const start = cellView.coordsAtPos(from, 1);
  const end = cellView.coordsAtPos(to, -1);
  if (!start || !end) return false;

  const leftMargin = Math.max(0, editorRect.left);
  const rightMargin = 12;
  const paneMaxLeft = Math.min(editorRect.right, viewport.innerWidth) - toolbarWidth - rightMargin;
  const windowMaxLeft = Math.max(0, viewport.innerWidth - toolbarWidth - rightMargin);
  const fitsInPane = paneMaxLeft >= leftMargin;
  const left = Math.max(
    fitsInPane ? leftMargin : 0,
    Math.min(start.left - 28, fitsInPane ? paneMaxLeft : windowMaxLeft),
  );

  const above = start.top - toolbarHeight - 10;
  const below = end.bottom + 10;
  const viewportMaxTop = Math.max(0, viewport.innerHeight - toolbarHeight);
  const top = Math.max(0, Math.min(above >= editorRect.top ? above : below, viewportMaxTop));

  const parent = toolbar.offsetParent;
  const parentRect = parent?.getBoundingClientRect();
  const originX = parentRect ? parentRect.left + parent.clientLeft - parent.scrollLeft : 0;
  const originY = parentRect ? parentRect.top + parent.clientTop - parent.scrollTop : 0;
  toolbar.style.left = `${left - originX}px`;
  toolbar.style.top = `${top - originY}px`;
  return true;
}

// 新增：计算并设置工具栏位置的辅助函数
function positionToolbar(toolbar: HTMLElement, editor: Editor) {
  const editorRect = editor.containerEl.getBoundingClientRect();
  const toolbarWidth = toolbar.offsetWidth;
  const toolbarHeight = toolbar.offsetHeight;

  if (positionToolbarForTableCell(toolbar, editorRect, toolbarWidth, toolbarHeight)) return;

  const rightMargin = 12;
  const windowWidth = toolbar.ownerDocument.defaultView?.innerWidth ?? window.innerWidth;

  // 获取选择的起点和终点位置
  const from = editor.getCursor("from");
  //@ts-expect-error - Obsidian API type mismatch
  const coords = editor.coordsAtPos(from); //选择开始位置

  // 计算左侧位置
  const sideDockWidth = activeDocument.getElementsByClassName("mod-left-split")[0]?.clientWidth ?? 0;
  const sideDockRibbonWidth = activeDocument.getElementsByClassName("side-dock-ribbon mod-left")[0]?.clientWidth ?? 0;
  const leftSideDockWidth = sideDockWidth + sideDockRibbonWidth;

  // 计算水平位置，确保不超出屏幕右侧
  let leftPosition = coords.left - leftSideDockWidth - 28;

  // 检查是否超出屏幕右侧
  const rightEdge = leftPosition + toolbarWidth;
  if (rightEdge > windowWidth - leftSideDockWidth) {

    leftPosition = windowWidth - leftSideDockWidth - toolbarWidth - rightMargin;

  }

  // 确保不会超出左侧
  leftPosition = Math.max(0, leftPosition);

  // 计算顶部位置（保持原有逻辑）
  let topPosition = calculateTopPosition(editor, coords, editorRect, toolbarHeight);

  // 确保不会超出左上角
  topPosition = Math.max(0, topPosition);


  // 设置位置
  toolbar.style.left = `${leftPosition}px`;
  toolbar.style.top = `${topPosition}px`;
}

// 单独提取垂直位置计算逻辑
function calculateTopPosition(
  editor: Editor,
  coords: { top: number; left: number; bottom: number; },
  editorRect: { top: number; left: number; bottom: number; },
  toolbarHeight: number
) {
  const from = editor.getCursor("from");
  const to = editor.getCursor("to");
  //@ts-expect-error - Obsidian API type mismatch
  const coordsTO = editor.coordsAtPos(to); //选择结束位置

  const isSingleLineSelection = from.line === to.line;
  let topPosition = coords.top - toolbarHeight - 10;
  if (isSingleLineSelection) {
    if (topPosition <= editorRect.top) {
      topPosition = coordsTO.bottom + 10;
    }
  } else {
    // 多行选择：使用原来的逻辑
    const isSelectionFromBottomToTop = editor.getCursor("head").ch == editor.getCursor("from").ch;

    if (isSelectionFromBottomToTop) {
      topPosition = coords.top - toolbarHeight - 10;
      if (topPosition <= editorRect.top) topPosition = editorRect.top + 2 * toolbarHeight;
    } else {
      const cursorCoords = getCoords(editor);
      topPosition = cursorCoords.bottom + 10; //光标位置
      if (topPosition >= editorRect.bottom - toolbarHeight) topPosition = editorRect.bottom - 2 * toolbarHeight;
    }
  }
  return topPosition;
}


export function editingToolbarPopover(
  app: App,
  plugin: editingToolbarPlugin,
  style?: ToolbarStyleKey,
  hostDocument?: Document
): void {
  const settings = plugin.settings;
  const targetDocument =
    hostDocument ||
    app.workspace.getActiveViewOfType(ItemView)?.containerEl?.ownerDocument ||
    (requireApiVersion("0.15.0") ? activeWindow.document : window.document);

  activeDocument = targetDocument;

  // NEW: if no explicit style is provided, render toolbars for all enabled styles.
  if (!style) {
    const stylesToRender: ToolbarStyleKey[] = [];

    if (settings.enableTopToolbar) stylesToRender.push("top");
    if (settings.enableFollowingToolbar) stylesToRender.push("following");
    if (settings.enableFixedToolbar) stylesToRender.push("fixed");

    // Fallback to legacy single-style behaviour if nothing is explicitly enabled
    if (stylesToRender.length === 0) {
      const legacyStyle =
        (plugin.positionStyle as ToolbarStyleKey) ||
        (plugin.settings.positionStyle as ToolbarStyleKey) ||
        "top";
      stylesToRender.push(legacyStyle);
    }

    stylesToRender.forEach((styleKey) => {
      // Each call below runs the rest of this function with an explicit style.
      editingToolbarPopover(app, plugin, styleKey, targetDocument);
    });

    return;
  }

  // From here on, we are rendering a single toolbar instance for a specific style
  const effectiveStyle: ToolbarStyleKey = style;

  // If toolbar visibility is disabled globally, hide any existing toolbars and return early
  // This prevents toolbars from being created when they should be hidden
  if (!settings.cMenuVisibility) {
    const existingToolbar = isExistoolbar(app, plugin, effectiveStyle, targetDocument);
    if (existingToolbar) {
      existingToolbar.setCssStyles({ display: "none" });
    }
    return; // Don't create new toolbars when visibility is disabled
  }

  // Per-style appearance for this toolbar instance
  const appearanceStore = (settings.appearanceByStyle || {});
  const appearanceForStyle =
    (appearanceStore[effectiveStyle] || {});

  const resolvedIconSize =
    appearanceForStyle.toolbarIconSize ?? plugin.toolbarIconSize ?? 18;

  const resolvedAestheticStyle: string =
    (appearanceForStyle.aestheticStyle) ??
    settings.aestheticStyle ??
    "default";

  // Only use explicit colours when the style is "custom".
  // For "default", "tiny" and "glass", let the CSS classes define colours.
  const resolvedBgColor =
    resolvedAestheticStyle === "custom"
      ? appearanceForStyle.toolbarBackgroundColor ?? settings.toolbarBackgroundColor
      : undefined;

  const resolvedIconColor =
    resolvedAestheticStyle === "custom"
      ? appearanceForStyle.toolbarIconColor ?? settings.toolbarIconColor
      : undefined;

  const aestheticStyleMap: { [key: string]: string } = {
    default: "editingToolbarDefaultAesthetic",
    tiny: "editingToolbarTinyAesthetic",
    glass: "editingToolbarGlassAesthetic",
    custom: "editingToolbarCustomAesthetic",
  };

  function createMenu() {
    function applyAestheticStyle(element: HTMLElement, style: string) {
      // 移除所有美观风格类
      Object.values(aestheticStyleMap).forEach(className => {
        element.removeClass(className);
      });

      // 添加当前选择的风格类
      const selectedClass = aestheticStyleMap[style] || aestheticStyleMap.default;
      element.addClass(selectedClass);
    }

    const generateMenu = () => {
      let btnwidth = 0;
      let leafwidth = 0;
      const buttonWidth = resolvedIconSize + 8;
    
      // 主工具栏容器
      const editingToolbar = window.createDiv();
      if (editingToolbar) {
        // 标记为编辑工具栏，并带上样式信息
        editingToolbar.addClass("editingToolbarModalBar");
        editingToolbar.setAttribute("data-toolbar-style", effectiveStyle);
    
        // Note: cMenuVisibility is already checked at function start, so we don't need to check here
        // Toolbars should only be created when cMenuVisibility is true
        
        if (effectiveStyle === "top") {
          editingToolbar.className += " top";
          if (settings.autohide) {
            editingToolbar.className += " autohide";
          }
          if (settings.Iscentered) {
            editingToolbar.className += " centered";
          }
          // If cMenuVisibility is false, visibility is already set to hidden above
        } else if (effectiveStyle === "following") {
          // following 工具栏初始隐藏，待选中文本后定位并显示
          editingToolbar.setCssStyles({ visibility: "hidden" });
        } else if (effectiveStyle === "fixed") {
          const Rowsize = resolvedIconSize || 18;
          const baseStyle = `left: calc(50% - calc(${settings.cMenuNumRows * (Rowsize + 10)}px / 2));
           bottom: 4.25em; 
           grid-template-columns: repeat(${settings.cMenuNumRows}, ${Rowsize + 10}px);
           gap: ${(Rowsize - 18) / 4}px`;
          // Set the base style (cMenuVisibility is already checked at function start)
          editingToolbar.setAttribute("style", baseStyle);
        }
      }
      // 继续保留旧的 id，以兼容当前 CSS
      editingToolbar.setAttribute("id", "editingToolbarModalBar");
    
      // 二级弹出菜单
      const PopoverMenu = window.createDiv();
      PopoverMenu.addClass("editingToolbarpopover");
      PopoverMenu.addClass("editingToolbarTinyAesthetic");
    
      // 标记为 Popover 工具栏，并带上样式信息
      PopoverMenu.addClass("editingToolbarPopoverBar");
      PopoverMenu.setAttribute("data-toolbar-style", effectiveStyle);
    
      // 继续保留旧的 id，以兼容当前 CSS
      PopoverMenu.setAttribute("id", "editingToolbarPopoverBar");
    
      PopoverMenu.setCssStyles({ visibility: "hidden" });
    
      // Apply per-style aesthetic
      applyAestheticStyle(editingToolbar, resolvedAestheticStyle);
      applyAestheticStyle(PopoverMenu, resolvedAestheticStyle);

      // Apply per-style colors and icon size via CSS variables on each toolbar
      if (resolvedBgColor) {
        editingToolbar.style.setProperty(
          "--editing-toolbar-background-color",
          resolvedBgColor
        );
        PopoverMenu.style.setProperty(
          "--editing-toolbar-background-color",
          resolvedBgColor
        );
      }
      if (resolvedIconColor) {
        editingToolbar.style.setProperty(
          "--editing-toolbar-icon-color",
          resolvedIconColor
        );
        PopoverMenu.style.setProperty(
          "--editing-toolbar-icon-color",
          resolvedIconColor
        );
      }
      if (resolvedIconSize) {
        editingToolbar.style.setProperty(
          "--toolbar-icon-size",
          `${resolvedIconSize}px`
        );
        PopoverMenu.style.setProperty(
          "--toolbar-icon-size",
          `${resolvedIconSize}px`
        );
      }

      if (effectiveStyle === "top") {
        const currentleaf = app.workspace.getActiveViewOfType(ItemView)?.containerEl;

        // 获取当前视图类型并确定要插入工具栏的目标元素
        const viewType = app.workspace.getActiveViewOfType(ItemView)?.getViewType();
        const targetDom = resolveTopTargetDom(currentleaf, viewType);

        // 如果没有找到任何目标元素，则退出
        if (!targetDom) {
          return;
        }

        ensureHideToolbarSync(targetDocument);
        if (targetDom.instanceOf(HTMLElement)) {
          markToolbarHostContainers(targetDom);
        }

        // 只有在没有工具栏时才添加 PopoverMenu
        const canvasToolbarAnchor =
          viewType === "canvas"
            ? currentleaf?.querySelector<HTMLElement>(".view-content")
            : null;

        if (viewType === "canvas" && canvasToolbarAnchor) {
          if (currentleaf) {
            removeExistingToolbarBars(currentleaf, effectiveStyle);
          }
          canvasToolbarAnchor.insertAdjacentElement("beforebegin", editingToolbar);

          if (!currentleaf?.querySelector("#editingToolbarPopoverBar")) {
            canvasToolbarAnchor.insertAdjacentElement("beforebegin", PopoverMenu);
          }
        } else {
          if (!currentleaf?.querySelector("#editingToolbarPopoverBar")) {
           if (viewType == "excalidraw") {
            targetDom.insertAdjacentElement("afterend", PopoverMenu);
           } else {
            targetDom.insertAdjacentElement("afterbegin", PopoverMenu);
           }
          }

          if (currentleaf) {
            removeExistingToolbarBars(currentleaf, effectiveStyle);
          }
         if (viewType == "excalidraw") {
          targetDom.insertAdjacentElement("afterend", editingToolbar);
         } else {
          targetDom.insertAdjacentElement("afterbegin", editingToolbar);
         }
        }

        // 获取宽度
        leafwidth = computeToolbarLeafWidth(plugin, effectiveStyle, targetDocument, targetDom, currentleaf);

      } else if (settings.appendMethod == "body") {
        const existingPopover = targetDocument.querySelector<HTMLElement>(
          `.editingToolbarPopoverBar[data-toolbar-style="${effectiveStyle}"]`
        );
        if (!existingPopover) {
          targetDocument.body.appendChild(PopoverMenu);
        }
        removeExistingToolbarBars(targetDocument, effectiveStyle);
        targetDocument.body.appendChild(editingToolbar);
        leafwidth = computeToolbarLeafWidth(plugin, effectiveStyle, targetDocument);
      } else if (settings.appendMethod == "workspace") {
        const workspaceRoot = targetDocument.body
          ?.querySelector<HTMLElement>(".mod-vertical.mod-root");

        if (!workspaceRoot) {
          return;
        }

        const existingPopover = workspaceRoot.querySelector<HTMLElement>(
          `.editingToolbarPopoverBar[data-toolbar-style="${effectiveStyle}"]`
        );
        if (!existingPopover) {
          workspaceRoot.insertAdjacentElement("afterbegin", PopoverMenu);
        }

        removeExistingToolbarBars(workspaceRoot, effectiveStyle);
        workspaceRoot.insertAdjacentElement("afterbegin", editingToolbar);
        leafwidth = computeToolbarLeafWidth(plugin, effectiveStyle, targetDocument);
      }

      const editingToolbarPopoverBar = effectiveStyle === "top"
        ? app.workspace.getActiveViewOfType(ItemView)?.containerEl?.querySelector<HTMLElement>("#editingToolbarPopoverBar")
        : targetDocument.querySelector<HTMLElement>(
            `.editingToolbarPopoverBar[data-toolbar-style="${effectiveStyle}"]`
          );

      const resolveButtonHost = (shouldUseMoreMenu: boolean): HTMLElement => {
        if (!shouldUseMoreMenu) {
          return editingToolbar;
        }

        if (editingToolbarPopoverBar) {
          return editingToolbarPopoverBar;
        }

        console.warn(`Editing Toolbar: missing popover host for style "${effectiveStyle}", falling back to toolbar host.`);
        return editingToolbar;
      };

      // Use per-style commands based on the toolbar we are rendering
      const currentCommands = plugin.getCurrentCommands(effectiveStyle);
      const getLocalizedLabel = (label: string): string => t(label);
      const getLocalizedTooltip = (label: string, hotkey: string): string => {
        const localizedLabel = getLocalizedLabel(label);
        return hotkey === "–" ? localizedLabel : `${localizedLabel}(${hotkey})`;
      };

      currentCommands.forEach((item, index) => {
        let tip;
        if ("SubmenuCommands" in item) {
          let _btn: ButtonComponent;

          if (shouldMoveButtonToMoreMenu(btnwidth, buttonWidth, leafwidth, buttonWidth, effectiveStyle)) {
            //说明已经溢出
            plugin.setIS_MORE_Button(true);
            // globalThis.IS_MORE_Button = true; //需要添加更多按钮
            _btn = new ButtonComponent(resolveButtonHost(true));
          } else _btn = new ButtonComponent(editingToolbar);

          _btn.setClass("editingToolbarCommandsubItem" + index);
          if (index >= settings.cMenuNumRows) {
            _btn.setClass("editingToolbarSecond");
          }
          else {
            if (effectiveStyle !== "top")
              _btn.buttonEl.setAttribute('aria-label-position', 'top')
          }

          checkHtml(item.icon)
            ? safeSetInnerHTML(_btn.buttonEl, item.icon)
            : _btn.setIcon(item.icon);

          btnwidth += buttonWidth + 2;

          // 判断菜单类型：dropdown 或 submenu（默认）
          const menuType = item.menuType || 'submenu';

          if (menuType === 'dropdown') {
            // 下拉菜单模式
            _btn.setClass("editingToolbarDropdownButton");
            const hotkey = getHotkey(app, item.id);
            tip = getLocalizedTooltip(item.name, hotkey);
            _btn.setTooltip(tip);

            _btn.onClick((evt: MouseEvent) => {
              const menu = new Menu();

              item.SubmenuCommands.forEach((subitem: { name: string; id: string; icon: string }) => {
                // 检查是否是分割线
                if (subitem.id === "editingToolbar-Divider-Line") {
                  // 添加分割线和分类标题
                  menu.addSeparator();
                  // 添加一个禁用的菜单项作为分类标题，使用翻译函数
                  menu.addItem((menuItem) => {
                    menuItem
                      .setTitle(t(subitem.name))  // 使用翻译函数，添加类型断言
                      .setDisabled(true);

                    applyMenuItemIcon(menuItem, "");
                  });
                } else {
                  // 添加普通菜单项，也使用翻译函数
                  menu.addItem((menuItem) => {
                    // 获取快捷键
                    const hotkey = getHotkey(app, subitem.id, false);
                    const title = t(subitem.name);

                    // 如果有快捷键，添加到标题后面
                    const displayTitle = hotkey !== "–" ? `${title}` : title;

                    menuItem
                      .setTitle(displayTitle)  // 使用翻译函数进行国际化
                      .onClick(() => {
                        app.commands.executeCommandById(subitem.id);

                        // 检查命令执行后是否仍有文本选中
                        const editor = plugin.commandsManager.getActiveEditor();
                        const hasSelection = editor && editor.somethingSelected();

                        if (settings.cMenuVisibility == false) {
                          editingToolbar.setCssStyles({ visibility: "hidden" });
                        } else if (effectiveStyle === "following") {
                          if (!hasSelection) {
                            editingToolbar.setCssStyles({ visibility: "hidden" });
                          }
                        } else {
                          editingToolbar.setCssStyles({ visibility: "visible" });
                        }
                      });

                    applyMenuItemIcon(menuItem, subitem.icon);

                    // 如果有快捷键，添加到 DOM 元素
                    if (hotkey !== "—") {
                      const hotkeyEl = menuItem.dom.createSpan({ cls: "menu-item-hotkey" });
                      hotkeyEl.setText(hotkey);
                    }
                  });
                }
              });

              // 给菜单添加自定义类
              menu.dom.addClass("editing-toolbar-dropdown-menu");

              // 在按钮下方显示菜单
              menu.showAtMouseEvent(evt);
            });
          } else {
            // 原有的子按钮展开模式
            const submenu = createDiv("subitem");
            if (submenu) {
              item.SubmenuCommands.forEach(
                (subitem: { name: string; id: string; icon: string }) => {
                  const hotkey = getHotkey(app, subitem.id);
                  tip = getLocalizedTooltip(subitem.name, hotkey);
                  const sub_btn = new ButtonComponent(submenu)
                    .setTooltip(tip)
                    .setClass("menu-item")
                    .onClick(() => {

                      app.commands.executeCommandById(subitem.id);

                      // 检查命令执行后是否仍有文本选中
                      const editor = plugin.commandsManager.getActiveEditor();
                      const hasSelection = editor && editor.somethingSelected();

                      if (settings.cMenuVisibility == false) {
                        editingToolbar.setCssStyles({ visibility: "hidden" });
                      } else if (effectiveStyle === "following") {
                        // For the following toolbar, only show when there is a selection.
                        if (!hasSelection) {
                          editingToolbar.setCssStyles({ visibility: "hidden" });
                        }
                      } else {
                        editingToolbar.setCssStyles({ visibility: "visible" });
                      }

                    });
                  if (index < settings.cMenuNumRows) {
                    if (effectiveStyle !== "top")
                      sub_btn.buttonEl.setAttribute('aria-label-position', 'top')
                  }
                  if (subitem.id == "editingToolbar-Divider-Line") {
                    sub_btn.setClass("editingToolbar-Divider-Line");
                    
                    sub_btn.buttonEl.setAttribute('aria-label', getLocalizedLabel(subitem.name));
                  }
                  checkHtml(subitem.icon)
                    ? safeSetInnerHTML(sub_btn.buttonEl, subitem.icon)
                    : sub_btn.setIcon(subitem.icon);

                  _btn.buttonEl.insertAdjacentElement("afterbegin", submenu);
                }
              );
            }
          }
        } else {
          if (item.id == AI_TOOLBAR_COMMAND_ID) {
            const estimatedAIButtonWidth = estimateAIToolbarButtonWidth(plugin, effectiveStyle, buttonWidth);
            const shouldUseMoreMenu = shouldMoveButtonToMoreMenu(btnwidth, estimatedAIButtonWidth, leafwidth, buttonWidth, effectiveStyle);
            if (shouldUseMoreMenu) {
              plugin.setIS_MORE_Button(true);
            }
            const aiButtonHost = resolveButtonHost(shouldUseMoreMenu);
            const button2 = new ButtonComponent(aiButtonHost);
            button2
              .setClass("editingToolbarCommandsubItem" + index)
              .setClass("editingToolbarDropdownButton")
              .setClass("editingToolbarCommandsubItem-ai")
              .setTooltip(t("AI Tools"));

            if (index >= settings.cMenuNumRows) {
              button2.setClass("editingToolbarSecond");
            } else if (effectiveStyle !== "top") {
              button2.buttonEl.setAttribute("aria-label-position", "top");
            }

            checkHtml(item.icon)
              ? safeSetInnerHTML(button2.buttonEl, item.icon)
              : button2.setIcon(item.icon);

            const isCompactAIButton = effectiveStyle === "fixed";
            button2.setClass(isCompactAIButton ? "editing-toolbar-ai-button-fixed" : "editing-toolbar-ai-button-inline");

            let aiLabel: HTMLSpanElement | null = null;
            if (!isCompactAIButton) {
              const aiMain = createSpan();
              aiMain.className = "editing-toolbar-ai-button-main";
              aiLabel = createSpan();
              aiLabel.className = "editing-toolbar-ai-button-label";
              aiLabel.textContent = getAIToolbarButtonLabel(plugin);
              aiMain.appendChild(aiLabel);
              button2.buttonEl.appendChild(aiMain);
            }

            const aiArrow = createSpan();
            aiArrow.className = "editing-toolbar-ai-button-arrow";
            aiArrow.setAttribute("aria-hidden", "true");
            aiArrow.textContent = String.fromCharCode(9662);
            button2.buttonEl.appendChild(aiArrow);

            btnwidth += estimatedAIButtonWidth;

            const openAIMenu = async (evt: MouseEvent) => {
              ignorePrimaryActionUntil = Date.now() + 240;
              // 菜单立即弹出：登录状态改为点击菜单项时动态检查；此处仅后台预热 token 刷新
              // （此前 await 路由状态会走网络，PKMer 服务慢时菜单弹不出来，表现为点击无反应）
              void plugin.aiManager.getToolbarRouteState().catch(() => {});
              const editor = plugin.commandsManager.getActiveEditor();
              const isCanvasScene = app.workspace.getActiveViewOfType(ItemView)?.getViewType() === "canvas";
              const completionHotkey = getHotkey(app, "editing-toolbar:ai-inline-completion", false);
              const inlineBadge = completionHotkey.includes("+") ? completionHotkey : "";
              const menu = new Menu();

              const closeAIMenu = () => {
                menu.hide();
              };

              const addAction = (options: {
                title: string;
                icon: string;
                hotkey?: string;
                action: () => Promise<boolean | void> | boolean | void;
                commandIdForLabel?: string;
              }) => {
                const runAction = async () => {
                  // 面板类操作（自定义改写 / Canvas 提示）不依赖 provider，直接打开
                  const opensPanel =
                    options.commandIdForLabel === "editing-toolbar:ai-tools:custom" ||
                    options.commandIdForLabel === "editing-toolbar:ai-rewrite-custom" ||
                    options.commandIdForLabel === "editing-toolbar:ai-canvas-global-prompt" ||
                    options.commandIdForLabel === "editing-toolbar:ai-canvas-expand";
                  if (!opensPanel && (await plugin.aiManager.getToolbarRouteState()) === "unavailable") {
                    new Notice(await plugin.aiManager.getProviderRouteStatusText());
                    return;
                  }

                  const result = await options.action();
                  if (result === false) {
                    return;
                  }

                  closeAIMenu();

                  if (options.commandIdForLabel) {
                    setLastAIAction(plugin, options.commandIdForLabel);
                    if (aiLabel) aiLabel.textContent = getAIToolbarButtonLabel(plugin);
                  }
                  syncToolbarVisibilityAfterAction(editingToolbar, settings, effectiveStyle, plugin);
                };

                menu.addItem((menuItem) => {
                  menuItem
                    .setTitle(t(options.title))
                    .setIcon(options.icon)
                    .onClick(runAction);

                  if (options.hotkey) {
                    const hotkeyEl = menuItem.dom.createSpan({ cls: "menu-item-hotkey" });
                    hotkeyEl.setText(options.hotkey);
                  }
                });
              };

              const addSubmenu = (
                title: string,
                icon: string,
                actions: Array<{
                  title: string;
                  icon: string;
                  hotkey?: string;
                  commandIdForLabel?: string;
                  action: () => Promise<boolean | void> | boolean | void;
                }>,
              ) => {
                menu.addItem((menuItem) => {
                  menuItem.setTitle(t(title)).setIcon(icon);
                  const submenu = menuItem.setSubmenu();
                  actions.forEach((action) => {
                    submenu.addItem((subItem) => {
                      subItem
                        .setTitle(t(action.title))
                        .setIcon(action.icon)
                        .onClick(async () => {
                          if ((await plugin.aiManager.getToolbarRouteState()) === "unavailable") {
                            new Notice(await plugin.aiManager.getProviderRouteStatusText());
                            return;
                          }

                          const result = await action.action();
                          if (result === false) {
                            return;
                          }

                          closeAIMenu();

                          if (action.commandIdForLabel) {
                            setLastAIAction(plugin, action.commandIdForLabel);
                            if (aiLabel) aiLabel.textContent = getAIToolbarButtonLabel(plugin);
                          }
                          syncToolbarVisibilityAfterAction(editingToolbar, settings, effectiveStyle, plugin);
                        });

                      if (action.hotkey) {
                        const hotkeyEl = subItem.dom.createSpan({ cls: "menu-item-hotkey" });
                        hotkeyEl.setText(action.hotkey);
                      }
                    });
                  });
                });
              };
              if (isCanvasScene) {
                addAction({
                  title: t("Canvas global prompt"),
                  icon: "lucide-sparkles",
                  commandIdForLabel: "editing-toolbar:ai-canvas-global-prompt",
                  action: () => {
                    return plugin.aiManager.openCanvasGlobalPromptModal();
                  },
                });
                addAction({
                  title: t("Expand current canvas node"),
                  icon: "lucide-waypoints",
                  commandIdForLabel: "editing-toolbar:ai-canvas-expand",
                  action: () => {
                    return plugin.aiManager.openCanvasNodeExpansionModal();
                  },
                });
              }

              if (!isCanvasScene || !!editor) {
                addAction({
                  title: "Trigger AI Inline Completion",
                  icon: "lucide-sparkles",
                  hotkey: inlineBadge || undefined,
                  commandIdForLabel: "editing-toolbar:ai-inline-completion",
                  action: () => {
                    return plugin.aiManager.triggerInlineCompletion(editor);
                  },
                });

                const groupedActions = new Map<string, typeof DEFAULT_REWRITE_ACTIONS>();
                DEFAULT_REWRITE_ACTIONS.forEach((action) => {
                  const group = groupedActions.get(action.group) ?? [];
                  group.push(action);
                  groupedActions.set(action.group, group);
                });

                const groupIconMap: Record<string, string> = {
                  Edit: "lucide-wand-sparkles",
                  Tone: "lucide-messages-square",
                  Translate: "lucide-languages",
                  Generate: "lucide-bot",
                };

                groupedActions.forEach((actions, groupName) => {
                  addSubmenu(
                    groupName,
                    groupIconMap[groupName] ?? "lucide-sparkles",
                    actions.map((action) => ({
                      title: action.label,
                      icon: AI_REWRITE_ICON_MAP[action.instruction],
                      commandIdForLabel: `editing-toolbar:ai-tools:${action.instruction}`,
                      action: async () => {
                        await plugin.aiManager.startRewrite(editor, action.instruction);
                      },
                    })),
                  );
                });

                if (!isCanvasScene) {
                  addAction({
                    title: "AI Custom Rewrite",
                    icon: AI_REWRITE_ICON_MAP.custom,
                    commandIdForLabel: "editing-toolbar:ai-tools:custom",
                    action: () => {
                      return plugin.aiManager.openCustomRewrite(editor);
                    },
                  });
                }

                addSubmenu(
                  "AI Toolbox",
                  "lucide-boxes",
                  AI_TOOLBOX_ACTIONS.map((action) => ({
                    title: action.label,
                    icon: action.icon,
                    commandIdForLabel: `editing-toolbar:ai-toolbox:${action.id}`,
                    action: async () => {
                      return plugin.aiManager.runToolboxAction(editor, action.id);
                    },
                  })),
                );
              }

              menu.dom.addClass("editing-toolbar-dropdown-menu");
              menu.dom.addClass("editing-toolbar-ai-dropdown-menu");
              menu.showAtMouseEvent(evt);
            };

            let ignorePrimaryActionUntil = 0;

            aiArrow.addEventListener("click", async (evt: MouseEvent) => {  // eslint-disable-line @typescript-eslint/no-misused-promises -- intentional
              evt.preventDefault();
              evt.stopPropagation();
              await openAIMenu(evt);
            });

            button2.buttonEl.addEventListener("click", async (evt: MouseEvent) => {  // eslint-disable-line @typescript-eslint/no-misused-promises -- intentional
              evt.preventDefault();
              evt.stopPropagation();

              if (Date.now() < ignorePrimaryActionUntil) {
                return;
              }

              const target = evt.target as HTMLElement | null;
              if (target?.closest(".editing-toolbar-ai-button-arrow")) {
                await openAIMenu(evt);
                return;
              }

              if (Platform.isMobileApp || effectiveStyle === "mobile") {
                await openAIMenu(evt);
                return;
              }

              const editor = plugin.commandsManager.getActiveEditor();
              const isCanvasScene = app.workspace.getActiveViewOfType(ItemView)?.getViewType() === "canvas";
              const preferredActionId = plugin.lastExecutedCommand;
              const actionId = isCanvasScene && !editor
                ? ((preferredActionId === "editing-toolbar:ai-canvas-expand" || preferredActionId === "editing-toolbar:ai-canvas-global-prompt" || preferredActionId === "editing-toolbar:ai-tools:custom" || preferredActionId === "editing-toolbar:ai-rewrite-custom")
                  ? (preferredActionId as string)
                  : "editing-toolbar:ai-canvas-global-prompt")
                : (AI_BUTTON_LABEL_KEYS[preferredActionId || ""] && !isCanvasOnlyAIAction(preferredActionId))
                  ? (preferredActionId)
                  : "editing-toolbar:ai-inline-completion";
              const result = await executeAIToolbarAction(plugin, actionId, editor);
              if (result !== false) {
                if (aiLabel) aiLabel.textContent = getAIToolbarButtonLabel(plugin);
              }
              syncToolbarVisibilityAfterAction(editingToolbar, settings, effectiveStyle, plugin);
            });
          } else if (item.id == "editing-toolbar:change-font-color") {
            const button2 = new ButtonComponent(editingToolbar);
            button2
              .setClass("editingToolbarCommandsubItem-font-color")
              .setTooltip(t("Font Colors"))
              .onClick((event: MouseEvent) => {
                const target = event.target as HTMLElement | null;
                if (target?.closest(".x-color-picker-wrapper") || target?.closest(".subitem")) {
                  return;
                }

                app.commands.executeCommandById(item.id);

                // 检查命令执行后是否仍有文本选中
                const editor = plugin.commandsManager.getActiveEditor();
                const hasSelection = editor && editor.somethingSelected();
  
                if (settings.cMenuVisibility == false) {
                  editingToolbar.setCssStyles({ visibility: "hidden" });
                } else if (effectiveStyle === "following") {
                  // For the following toolbar, only show when there is a selection.
                  if (!hasSelection) {
                    editingToolbar.setCssStyles({ visibility: "hidden" });
                  }
                } else {
                  editingToolbar.setCssStyles({ visibility: "visible" });
                }

              });
            checkHtml(item.icon)
              ? safeSetInnerHTML(button2.buttonEl, item.icon)
              : button2.setIcon(item.icon);

            btnwidth += buttonWidth;
            //  let Selection = createDiv("triangle-icon");
            const submenu2 = window.createDiv();
            submenu2.addClass("subitem");

            if (submenu2) {
              safeSetInnerHTML(submenu2, colorpicker(plugin));

              button2.buttonEl.insertAdjacentElement("afterbegin", submenu2);
              //    if (settings.cMenuFontColor)
              //     activeDocument.getElementById("change-font-color-icon").style.fill = settings.cMenuFontColor;
              createTablecell(app, plugin, "x-color-picker-table", submenu2);
              const el = submenu2.querySelector<HTMLElement>(
                ".x-color-picker-wrapper"
              );

              const button3 = new ButtonComponent(el);
              button3
                .setIcon("paintbrush")
                .setTooltip(t("Format Brush"))
                .onClick(() => {
                  quiteFormatbrushes(plugin);
                  plugin.setEN_FontColor_Format_Brush(true);
                  //  globalThis.EN_FontColor_Format_Brush = true;
                  plugin.Temp_Notice = new Notice(
                    t("Font-Color formatting brush ON!"),
                    0
                  );

                });
              const button4 = new ButtonComponent(el);
              button4
                .setIcon("palette")
                .setTooltip(t("Custom Font Color"))
                .onClick(() => {
                  plugin.settingTab.revealCustomColorPreset('custom_font');
                });
            }
          } else if (item.id == "editing-toolbar:change-background-color") {
            const button2 = new ButtonComponent(editingToolbar);
            button2
              .setClass("editingToolbarCommandsubItem-font-color")
              .setTooltip(t("Background Color"))
              .onClick((event: MouseEvent) => {
                const target = event.target as HTMLElement | null;
                if (target?.closest(".x-color-picker-wrapper") || target?.closest(".subitem")) {
                  return;
                }

                app.commands.executeCommandById(item.id);

                // 检查命令执行后是否仍有文本选中
                const editor = plugin.commandsManager.getActiveEditor();
                const hasSelection = editor && editor.somethingSelected();
  
                if (settings.cMenuVisibility == false) {
                  editingToolbar.setCssStyles({ visibility: "hidden" });
                } else if (effectiveStyle === "following") {
                  // For the following toolbar, only show when there is a selection.
                  if (!hasSelection) {
                    editingToolbar.setCssStyles({ visibility: "hidden" });
                  }
                } else {
                  editingToolbar.setCssStyles({ visibility: "visible" });
                }

              });
            checkHtml(item.icon)
              ? safeSetInnerHTML(button2.buttonEl, item.icon)
              : button2.setIcon(item.icon);

            btnwidth += buttonWidth;
            //  let Selection = createDiv("triangle-icon");
            const submenu2 = window.createDiv();
            submenu2.addClass("subitem");
            if (submenu2) {
              safeSetInnerHTML(submenu2, backcolorpicker(plugin));

              button2.buttonEl.insertAdjacentElement("afterbegin", submenu2);
              // if (plugin.settings.cMenuBackgroundColor)
              //  activeDocument.getElementById("change-background-color-icon").style.fill = plugin.settings.cMenuBackgroundColor;
              createTablecell(app, plugin, "x-backgroundcolor-picker-table", submenu2);
              const el = submenu2.querySelector<HTMLElement>(
                ".x-color-picker-wrapper"
              );

              const button3 = new ButtonComponent(el);
              button3
                .setIcon("paintbrush")
                .setTooltip(t("Format Brush"))
                .onClick(() => {
                  quiteFormatbrushes(plugin);
                  plugin.setEN_BG_Format_Brush(true);
                  //  globalplugin.EN_BG_Format_Brush = true;
                  plugin.Temp_Notice = new Notice(
                    t("Font-Color formatting brush ON!"),
                    0
                  );

                });
              const button4 = new ButtonComponent(el);
              button4
                .setIcon("palette")
                .setTooltip(t("Custom Backgroud Color"))
                .onClick(() => {
                  plugin.settingTab.revealCustomColorPreset('custom_bg');
                });

            }
          } else {
            let button;
            if (shouldMoveButtonToMoreMenu(btnwidth, buttonWidth, leafwidth, buttonWidth, effectiveStyle)) {
              //说明已经溢出
              plugin.setIS_MORE_Button(true);
              //globalpluginIS_MORE_Button = true; //需要添加更多按钮
              button = new ButtonComponent(resolveButtonHost(true));
            } else button = new ButtonComponent(editingToolbar);
            const hotkey = getHotkey(app, item.id);
 
            tip = getLocalizedTooltip(item.name, hotkey);
            button.setTooltip(tip).onClick(() => {
              app.commands.executeCommandById(item.id);

              // 检查命令执行后是否仍有文本选中
              const editor = plugin.commandsManager.getActiveEditor();
              const hasSelection = editor && editor.somethingSelected();

              if (settings.cMenuVisibility == false) {
                editingToolbar.setCssStyles({ visibility: "hidden" });
              } else if (effectiveStyle === "following") {
                // For the following toolbar, only show when there is a selection.
                if (!hasSelection) {
                  editingToolbar.setCssStyles({ visibility: "hidden" });
                }
              } else {
                editingToolbar.setCssStyles({ visibility: "visible" });
              }

            });

            button.setClass("editingToolbarCommandItem");
            if (index >= settings.cMenuNumRows) {

              button.setClass("editingToolbarSecond");
            } else {
              if (effectiveStyle !== "top") {
                button.buttonEl.setAttribute("aria-label-position", "top");
              }
            }
            if (item.id == "editingToolbar-Divider-Line")
              button.setClass("editingToolbar-Divider-Line");

            checkHtml(item.icon)
              ? safeSetInnerHTML(button.buttonEl, item.icon)
              : button.setIcon(item.icon);
            //let __btnwidth2;
            // if (button.buttonEl.offsetWidth > 100) __btnwidth2 = 26;
            // else {
            //   if (button.buttonEl.offsetWidth < 26) __btnwidth2 = 26;
            //   else __btnwidth2 = button.buttonEl.offsetWidth;
            // }

            btnwidth += buttonWidth;
          }
        }
      });

      createMoremenu(app, plugin, editingToolbar);
      // 工具栏此刻已插入 DOM 但尚未绘制：立即用真实渲染宽度复核一次溢出分割，
      // 同步重排不会产生可见闪烁。否则估算宽度与真实渲染的偏差会把个别按钮
      // 挤在主栏尾部，直到下一次 resize 重排才归位（issue #376）。
      if (effectiveStyle !== "top" || !hostDocument) {
        relayoutToolbarOverflow(app, plugin, effectiveStyle, targetDocument);
      }
      const measuredWidth = Number(btnwidth);
      if (
        measuredWidth > 0 &&
        (effectiveStyle === "top" || !plugin.isTopToolbarActive()) &&
        Math.abs(plugin.settings.cMenuWidth - measuredWidth) > 4
      ) {
        plugin.settings.cMenuWidth = measuredWidth;
        window.setTimeout(() => {
          void plugin.saveSettings();
        }, 100);
      }
    };
    if (!plugin.isLoadMobile()) return;
    const view = app.workspace.getActiveViewOfType(ItemView);
    if (ViewUtils.isAllowedViewType(view)) {
      // 性能优化：检查是否已存在工具栏，如果存在则复用
      // 注意：Top 工具栏每个 leaf 都有独立的，不能复用
      const existingToolbar = isExistoolbar(app, plugin, effectiveStyle, targetDocument);
      if (existingToolbar && effectiveStyle !== "top") {
        // 工具栏已存在，只需要更新可见性和样式
        // Check cMenuVisibility first - if disabled, hide all toolbars with display: none
        if (!settings.cMenuVisibility) {
          existingToolbar.setCssStyles({ display: "none" });
        } else if (effectiveStyle === "following") {
          existingToolbar.setCssStyles({ visibility: "hidden" });
          existingToolbar.setCssStyles({ display: "" }); // Reset display to allow visibility to work
        } else {
          existingToolbar.setCssStyles({ visibility: "visible" });
          existingToolbar.setCssStyles({ display: "" }); // Reset display to allow visibility to work
        }

        // 更新 CSS 变量（可能用户更改了设置）
        if (resolvedBgColor) {
          existingToolbar.style.setProperty(
            "--editing-toolbar-background-color",
            resolvedBgColor
          );
        }
        if (resolvedIconColor) {
          existingToolbar.style.setProperty(
            "--editing-toolbar-icon-color",
            resolvedIconColor
          );
        }
        if (resolvedIconSize) {
          existingToolbar.style.setProperty(
            "--toolbar-icon-size",
            `${resolvedIconSize}px`
          );
        }

        return; // 复用现有工具栏，不重新创建
      }

      // 工具栏不存在，创建新的
  
      generateMenu();
     

  

      // 缓存新创建的工具栏（但 top 工具栏不缓存，因为每个 leaf 都有独立的工具栏）
      // Note: cMenuVisibility is already checked at function start, so toolbars are only created when visible
      if (effectiveStyle !== "top") {
        const newToolbar = isExistoolbar(app, plugin, effectiveStyle, targetDocument);
        if (newToolbar) {
          plugin.setCachedToolbar(effectiveStyle, newToolbar);
        }
      }

      setHorizontalValue(plugin.settings);
      setBottomValue(plugin.settings);
      setsvgColor(settings.cMenuFontColor, settings.cMenuBackgroundColor);

    } else {
      //  selfDestruct();
      return;
    }
  }
  createMenu();
}

function setsvgColor(fontcolor: string, bgcolor: string) {
  requireApiVersion("0.15.0") ? activeDocument = activeWindow.document : activeDocument = window.document;

  // 性能优化：缓存选择器，减少重复查询
  const fontColorIcons = activeDocument.querySelectorAll("#change-font-color-icon");
  const bgColorIcons = activeDocument.querySelectorAll("#change-background-color-icon");

  // 批量更新样式
  if (fontColorIcons.length > 0) {
    fontColorIcons.forEach(element => {
      (element as HTMLElement).style.fill = fontcolor;
    });
  }

  if (bgColorIcons.length > 0) {
    bgColorIcons.forEach(element => {
      (element as HTMLElement).style.fill = bgcolor;
    });
  }
}
