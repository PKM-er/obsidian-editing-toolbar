import {
  Menu,
  Plugin,
  Notice,
  Platform,
  Command,
  Editor,
  MarkdownView,
  ItemView,
  requireApiVersion,
  App,
  debounce,
} from "obsidian";
import { editingToolbarSettingTab } from '../settings/settingsTab';
import { selfDestruct, editingToolbarPopover, quiteFormatbrushes, createFollowingbar, setFormateraser, isExistoolbar, resetToolbar, relayoutToolbarOverflow, hideToolbarsForSnapshot, restoreToolbarsAfterSnapshot } from "src/modals/editingToolbarModal";
import { editingToolbarSettings, DEFAULT_SETTINGS } from "src/settings/settingsData";
import { t } from 'src/translations/helper';
import addIcons, {
  // addFeatherIcons,
  // addRemixIcons
  // addBoxIcons
} from "src/icons/customIcons";
import { setFontcolor, setBackgroundcolor } from "src/util/util";
import {
  applyInlineFormat,
  describeInlineFormat,
  readInlineFormatAtCursor,
  readInlineFormatFromSelection,
  type InlineFormat,
} from "src/util/inlineFormat";
import { ViewUtils } from 'src/util/viewUtils';
import { UpdateNoticeModal } from "src/modals/updateModal";
import { StatusBar } from "src/components/StatusBar";
import { CommandsManager } from "src/commands/commands";
import { InsertLinkModal } from "src/modals/insertLinkModal";
import { AIEditorManager } from "src/ai/AIEditorManager";
import { AI_TOOLBAR_COMMAND_ID, createAIToolbarCommand } from "src/ai/toolbarCommand";
import { shouldShowAIFeatures } from "src/util/locale";
import { createDefaultFrontmatterPromptSettings, getDefaultCustomPromptTemplates, type CustomPromptTemplate } from "src/ai/types";

let activeDocument: Document;

// ---- Per-style appearance support (patch v3, integrated) ----
import type { ToolbarStyleKey, StyleAppearanceSettings} from "src/settings/settingsData";

const STYLE_KEYS: ToolbarStyleKey[] = ["top", "following", "fixed", "mobile"];

const APPEARANCE_KEYS: Array<keyof StyleAppearanceSettings> = [
  "toolbarBackgroundColor",
  "toolbarIconColor",
  "toolbarIconSize",
  "aestheticStyle",
];

function ensureAppearanceStore(
  settings: editingToolbarSettings,
  migratingFromGlobal: boolean
): void {
  if (!settings.appearanceByStyle || typeof settings.appearanceByStyle !== "object") {
    settings.appearanceByStyle = {};
  }

  const store = settings.appearanceByStyle;

  // Ensure bucket objects exist for each style
  STYLE_KEYS.forEach((style) => {
    if (!store[style] || typeof store[style] !== "object") {
      store[style] = {};
    }
  });

  // On first migration: seed all style buckets from the legacy/global fields
  if (migratingFromGlobal) {
    APPEARANCE_KEYS.forEach((key) => {
      const legacyValue = settings[key];
      if (legacyValue === undefined) return;

      STYLE_KEYS.forEach((style) => {
        const bucket = store[style];
        if (!(key in bucket)) {
          (bucket as unknown as Record<keyof StyleAppearanceSettings, string | number>)[key] = legacyValue;
        }
      });
    });
  }
}
// ---- end per-style appearance helpers ----
export interface AdmonitionDefinition  {
  type: string;
  title?: string;
  icon: string;
  color: string;
  command: boolean;
  injectColor?: boolean;
  noTitle: boolean;
  copy?: boolean;
}

// ... 常量定义 ...
interface EditorContextMenuAction {
  title: string;
  commandId?: string;
  callback?: () => void;
  disabled?: boolean;
}

const ADMONITION_PLUGIN_ID = "obsidian-admonition";

export default class editingToolbarPlugin extends Plugin {
  app: App;
  settings: editingToolbarSettings;
  statusBarIcon: HTMLElement;
  statusBar: StatusBar;
  public toolbarIconSize: number; // 新增全局变量
  public positionStyle: string;
  
  // NEW: which style's appearance is being edited in the settings UI
  public appearanceEditStyle: ToolbarStyleKey | null = null;
  
  // 修改为公共属性
  commandsManager: CommandsManager;
  public admonitionDefinitions: Record<string, AdmonitionDefinition> | null =
    null;

  // 添加缺失的属性定义
  IS_MORE_Button: boolean;
  EN_BG_Format_Brush: boolean;
  EN_FontColor_Format_Brush: boolean;
  EN_Text_Format_Brush: boolean;
  Temp_Notice: Notice;
  Leaf_Width: number;

  // 添加格式刷相关属性
  lastExecutedCommand: string | null = null;
  formatBrushActive: boolean = false;
  formatBrushNotice: Notice | null = null;
  lastCalloutType: string | null = null;
  // 添加一个属性来存储上一个命令的可读名称
  lastExecutedCommandName: string | null = null;
  // 取样到的行内格式（加粗/斜体/字体颜色/背景色），有值时优先于命令重放
  formatBrushStyle: InlineFormat | null = null;

  // 添加设置标签页引用
  settingTab: editingToolbarSettingTab;
  aiManager: AIEditorManager;

  // 性能优化：工具栏 DOM 缓存
  private toolbarCache: Map<ToolbarStyleKey, HTMLElement> = new Map();
  private popoverCache: Map<ToolbarStyleKey, HTMLElement> = new Map();

  // resize 防抖：只保留最后一次调度的重排/重建
  private resizeRelayoutTimer: number | null = null;

  // Obsidian 1.15.x 启动时先展示工作区，启动完成才移除 .app-container 上的
  // mod-starting 类。在这个窗口里创建流内工具栏会被用户看到并扰动布局（issue #376），
  // 因此观察该类，等启动真正结束后再创建。
  private startupRevealObserver: MutationObserver | null = null;
  private startupRevealFallbackTimer: number | null = null;



    // Initialise per-style appearance (patch v3 logic, but limited to this plugin)
  private initPerStyleAppearance(): void {
    const settings = this.settings;
    if (!settings) return;

    const migratingFromGlobal = !settings.appearanceByStyle;
    ensureAppearanceStore(settings, migratingFromGlobal);

    const store = settings.appearanceByStyle;
    
    const getCurrentStyle = (): ToolbarStyleKey => {
      const raw = (
        this.appearanceEditStyle ||       // 1. style we are editing in settings
        this.positionStyle ||             // 2. live toolbar style
        settings.positionStyle ||         // 3. stored fallback
        "top"
      );

      return STYLE_KEYS.includes(raw as ToolbarStyleKey)
        ? (raw as ToolbarStyleKey)
        : "top";
    };

    APPEARANCE_KEYS.forEach((key) => {
      // Only patch properties that actually exist on settings
      if (!(key in settings)) return;

      const initialGlobal = settings[key];

      Object.defineProperty(settings, key, {
        configurable: true,
        enumerable: true,
        get() {
          const style = getCurrentStyle();
          const bucket = store[style];
          if (bucket && Object.prototype.hasOwnProperty.call(bucket, key)) {
            return bucket[key];
          }
          // Fallback to the original global value
          return initialGlobal;
        },
        set(value: string | number) {
          const style = getCurrentStyle();
          ensureAppearanceStore(settings, false);
          const bucket = (settings.appearanceByStyle)[style];
          (bucket as unknown as Record<keyof StyleAppearanceSettings, string | number>)[key] = value;
        },
      });
    });
  }

  private removeToolbarCommandById(commands: Command[] | undefined, commandId: string): void {
    if (!Array.isArray(commands)) return;

    for (let index = commands.length - 1; index >= 0; index--) {
      const command = commands[index];
      if (!command || typeof command !== "object") continue;

      if (command.id === commandId) {
        commands.splice(index, 1);
        continue;
      }

      if (Array.isArray(command.SubmenuCommands)) {
        this.removeToolbarCommandById(command.SubmenuCommands, commandId);
      }
    }
  }

  private findToolbarCommandById(commands: Command[] | undefined, commandId: string): Command | null {
    if (!Array.isArray(commands)) return null;

    for (const command of commands) {
      if (!command || typeof command !== "object") continue;

      if (command.id === commandId) return command;

      if (Array.isArray(command.SubmenuCommands)) {
        const nested = this.findToolbarCommandById(command.SubmenuCommands, commandId);
        if (nested) return nested;
      }
    }

    return null;
  }

  private syncAIToolbarCommandVisibility(): void {
    const commandGroups = [
      this.settings.menuCommands,
      this.settings.followingCommands,
      this.settings.topCommands,
      this.settings.fixedCommands,
      this.settings.mobileCommands,
    ];

    const shouldShowAI = this.settings.ai.enabled && shouldShowAIFeatures();

    commandGroups.forEach((commands) => {
      if (!Array.isArray(commands)) return;

      const existing = this.findToolbarCommandById(commands, AI_TOOLBAR_COMMAND_ID);

      if (!shouldShowAI) {
        if (existing) {
          this.removeToolbarCommandById(commands, AI_TOOLBAR_COMMAND_ID);
        }
        return;
      }

      // Reuse the command instance the vault already has. Re-creating it and
      // forcing it to the front on every save silently undid drag reordering
      // and any renamed label or icon set in the settings.
      if (!existing) {
        commands.unshift(createAIToolbarCommand());
      }
    });
  }
  public refreshAIAvailability(): void {
    this.syncAIToolbarCommandVisibility();
    window.setTimeout(() => {
      dispatchEvent(new Event("editingToolbar-NewCommand"));
    }, 100);
  }

  private getPluginCommandId(commandId: string): string {
    return `${this.manifest.id}:${commandId}`;
  }

  private executePluginCommand(commandId: string): void {
    this.app.commands.executeCommandById(this.getPluginCommandId(commandId));
  }

  private openPluginSettingsTab(tabId: string = this.manifest.id): void {
    this.app.setting.open();
    this.app.setting.openTabById(tabId);
  }

  private addEditorContextAction(menu: Menu, action: EditorContextMenuAction): void {
    menu.addItem((item) => {
      item.setTitle(action.title);

      if (action.disabled) {
        item.setDisabled(true);
        return;
      }

      item.onClick(() => {
        if (action.callback) {
          action.callback();
          return;
        }

        if (action.commandId) {
          this.executePluginCommand(action.commandId);
        }
      });
    });
  }

  private addEditorContextSubmenu(
    menu: Menu,
    title: string,
    icon: string,
    actions: EditorContextMenuAction[],
  ): void {
    if (!actions.length) {
      return;
    }

    menu.addItem((item) => {
      item.setTitle(title).setIcon(icon);
      if (requireApiVersion("0.15.0")) {
        item.setSection("info");
      }

      const submenu = item.setSubmenu();
      actions.forEach((action) => this.addEditorContextAction(submenu, action));
    });
  }

  private buildTextContextActions(editor: Editor): EditorContextMenuAction[] {
    const actions: EditorContextMenuAction[] = [];
    const hasSelection = editor.somethingSelected();
    const cursor = editor.getCursor();
    const lineText = editor.getLine(cursor.line);
    const isOrderedListLine = /^\d+\.\s/.test(lineText);
    const isTableContext = lineText.includes("|");

    if (hasSelection) {
      actions.push(
        { title: t("Split Lines"), commandId: "split-lines" },
        { title: t("Merge Lines"), commandId: "merge-lines" },
        { title: t("Full Half Converter"), commandId: "smart-symbols" },
        { title: t("Dedupe Lines"), commandId: "dedupe-lines" },
        { title: t("Add Prefix/Suffix"), commandId: "add-wrap" },
        { title: t("Number Lines (Custom)"), commandId: "number-lines" },
        { title: t("Trim Line Ends"), commandId: "remove-whitespace-trim" },
        { title: t("Shrink Extra Spaces"), commandId: "remove-whitespace-compress" },
        { title: t("Remove All Whitespace"), commandId: "remove-whitespace-all" },
        { title: t("Extract Between Strings"), commandId: "extract-between" },
        { title: t("List to Table"), commandId: "list-to-table" },
        { title: t("Table to List"), commandId: "table-to-list" },
      );
    }

    if (!hasSelection) {
      actions.push(
        { title: t("Add Prefix/Suffix"), commandId: "add-wrap" },
        { title: t("Insert Blank Lines"), commandId: "insert-blank-lines" },
        { title: t("Extract Between Strings"), commandId: "extract-between" },
      );
    }

    if (isOrderedListLine) {
      actions.push({ title: t("Renumber List"), commandId: "renumber-ordered-list" });
    }

    if (!hasSelection && isTableContext) {
      actions.push({ title: t("Table to List"), commandId: "table-to-list" });
    }

    if (!actions.length) {
      actions.push({ title: t("Select text to see more tools"), disabled: true });
    }

    return actions;
  }

  private buildAIContextActions(editor: Editor): EditorContextMenuAction[] {
    if (!shouldShowAIFeatures()) {
      return [];
    }

    if (!this.settings.ai.enabled) {
      return [
        {
          title: t("Enable AI Editor"),
          callback: () => this.openPluginSettingsTab(),
        },
      ];
    }

    const hasSelection = editor.somethingSelected();
    const canUseImplicitBlockRewrite = Platform.isMobileApp;
    const isCanvasScene = this.app.workspace.getActiveViewOfType(ItemView)?.getViewType() === "canvas";

    const primaryActions: EditorContextMenuAction[] = [
      { title: t("Trigger AI Inline Completion"), commandId: "ai-inline-completion" },
    ];

    const rewriteActions: EditorContextMenuAction[] = [
      { title: t("AI Custom Rewrite"), commandId: "ai-rewrite-custom" },
      { title: t("Improve writing"), commandId: "ai-rewrite-improve" },
      { title: t("Fix spelling & grammar"), commandId: "ai-rewrite-fix-grammar" },
      { title: t("Summarize"), commandId: "ai-rewrite-summarize" },
      { title: t("Explain this"), commandId: "ai-rewrite-explain" },
      { title: t("Continue writing"), commandId: "ai-rewrite-continue" },
      { title: t("Convert to list"), commandId: "ai-toolbox-list" },
      { title: t("Convert to table"), commandId: "ai-toolbox-table" },
      { title: t("Generate frontmatter"), commandId: "ai-toolbox-frontmatter" },
      { title: t("Convert to canvas"), commandId: "ai-toolbox-canvas" },
    ];
    const canvasActions: EditorContextMenuAction[] = isCanvasScene
      ? [
        { title: t("Canvas global prompt"), commandId: "ai-canvas-global-prompt" },
        { title: t("Expand current canvas node"), commandId: "ai-canvas-expand" },
      ]
      : [];

    if (hasSelection || canUseImplicitBlockRewrite) {
      return [...primaryActions, ...rewriteActions, ...canvasActions];
    }

    return [
      ...primaryActions,
       { title: t("AI Custom Rewrite"), commandId: "ai-rewrite-custom" },
      { title: t("Continue writing"), commandId: "ai-rewrite-continue" },
      { title: t("Generate frontmatter"), commandId: "ai-toolbox-frontmatter" },
      { title: t("Convert to canvas"), commandId: "ai-toolbox-canvas" },
      ...canvasActions,
    ];
  }

  private buildCanvasNodeAIContextActions(): EditorContextMenuAction[] {
    if (!shouldShowAIFeatures()) {
      return [];
    }

    if (!this.settings.ai.enabled) {
      return [
        {
          title: t("Enable AI Editor"),
          callback: () => this.openPluginSettingsTab(),
        },
      ];
    }

    const expansionActions = this.aiManager.getCanvasExpansionPromptSuggestions().map((suggestion) => ({
      title: suggestion.label,
      callback: () => {
        void this.aiManager.expandCurrentCanvasNode(suggestion.value);
      },
    }));

    return [
      { title: t("Expand current canvas node"), commandId: "ai-canvas-expand" },
      ...expansionActions,
      { title: t("Canvas global prompt"), commandId: "ai-canvas-global-prompt" },
    ];
  }

  private handleCanvasNodeContextMenu = (menu: Menu): void => {
    if (shouldShowAIFeatures() && this.settings.ai.showAIContextMenu !== false) {
      this.addEditorContextSubmenu(menu, t("AI Tools"), "sparkles", this.buildCanvasNodeAIContextActions());
    }
  };

  private handleEditorContextMenu = (
    menu: Menu,
    editor: Editor,
    _view: MarkdownView,
  ): void => {
    this.addEditorContextSubmenu(menu, t("Text Tools"), "whole-word", this.buildTextContextActions(editor));
    if (shouldShowAIFeatures() && this.settings.ai.showAIContextMenu !== false) {
      this.addEditorContextSubmenu(menu, t("AI Tools"), "sparkles", this.buildAIContextActions(editor));
    }
  };

  async onload(): Promise<void> {  // eslint-disable-line @typescript-eslint/no-misused-promises -- intentional
    const currentVersion = this.manifest.version; // 设置当前版本号
  
    requireApiVersion("0.15.0") ? activeDocument = activeWindow.document : activeDocument = window.document;
  
    await this.loadSettings();

    this.aiManager = new AIEditorManager(this);
    this.aiManager.onload();

    if (requireApiVersion("0.15.0") && typeof this.registerEditorExtension === "function") {
      this.registerEditorExtension(this.aiManager.createExtension());
    }
  
    // IMPORTANT: wire up per-style getters/setters before we start using appearance fields
    this.initPerStyleAppearance();
  
    this.settingTab = new editingToolbarSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);

    //addIcons();
    // addRemixIcconsole.log();ons(appIcons);
    this.commandsManager = new CommandsManager(this);
    this.commandsManager.registerCommands();
    const editor = this.commandsManager.getActiveEditor();
    this.app.workspace.onLayoutReady(() => {
      this.statusBar = new StatusBar(this);
      this.statusBar.init();

      // 首次创建工具栏。handleeditingToolbar 内部会等 Obsidian 结束启动
      // （移除 app-container 上的 mod-starting/mod-loading）后再真正插入 DOM，
      // 避免启动阶段的布局抖动；同时覆盖 Settings Search 扫描完成后的可见性状态。
      window.setTimeout(() => {
        this.handleeditingToolbar();
      }, 100);

      window.setTimeout(() => {
        if (shouldShowAIFeatures()) {
          void this.aiManager.maybeShowAIOnboarding();
        }
      }, 1200);
    });
    this.init_evt(activeDocument, editor);
    if (requireApiVersion("0.15.0")) {
      this.registerEvent(this.app.workspace.on("window-open", (leaf) => {
        this.init_evt(leaf.doc, editor);
        window.setTimeout(() => {
          if (!this.settings.cMenuVisibility) {
            return;
          }

          if (this.isFollowingToolbarActive()) {
            editingToolbarPopover(this.app, this, "following", leaf.doc);
          }

          const fixedEnabled =
            this.settings.enableFixedToolbar ||
            (!this.settings.enableTopToolbar &&
              !this.settings.enableFollowingToolbar &&
              this.positionStyle === "fixed");

          if (fixedEnabled) {
            editingToolbarPopover(this.app, this, "fixed", leaf.doc);
          }
        }, 50);
      }));
    }
    const lastVersion = this.settings?.lastVersion || "0.0.0";

    const parseVersion = (version: string) => {
      const parts = version.split(".").map((p) => parseInt(p));
      return {
        major: parts[0] || 0,
        minor: parts[1] || 0,
        patch: parts[2] || 0,
      };
    };
    const lastVer = parseVersion(lastVersion);
    const updateModal = new UpdateNoticeModal(this.app, this);
    const isNewInstall = lastVersion === "0.0.0";
    if (isNewInstall) {
      void updateModal.fixCommandIds();
    }
    const needUpdateNotice =
      !isNewInstall &&
      (lastVer.major < 3 || (lastVer.major === 3 && lastVer.minor < 2) || (lastVer.major === 3 && lastVer.minor === 2 && lastVer.patch < 2));
    if (needUpdateNotice) {
      if (!this.settings.commandIdsFixed) {
        await updateModal.fixCommandIds();
        this.settings.commandIdsFixed = true;
        await this.saveSettings();
      }
      window.setTimeout(() => {
        updateModal.open();
      }, 3000);
    }
    this.settings.lastVersion = currentVersion;
    await this.saveSettings();

    const isThinoEnabled = this.app.plugins.enabledPlugins.has("obsidian-memos");
    if (isThinoEnabled) {
      // @ts-expect-error - 自定义事件
      this.registerEvent( this.app.workspace.on("thino-editor-created", this.handleeditingToolbar)
      );
    }
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", this.handleeditingToolbar)
    );
    this.registerEvent(
      this.app.workspace.on("layout-change", this.handleeditingToolbar_layout)
    );
    this.registerEvent(
      this.app.workspace.on("resize", this.handleeditingToolbar_resize)
    );
    //  this.registerEvent(this.app.workspace.on("editor-change", this.handleeditingToolbar));

    // this.app.workspace.onLayoutReady(this.handleeditingToolbar_editor.bind(this));
    // 注意：不要在启动时派发 editingToolbar-NewCommand。
    // 该事件会触发 selfDestruct + 重建工具栏 + 重建设置页 UI，而插件加载早于
    // vault/workspace 加载，这些同步工作会落在 Obsidian 1.15.x 的启动揭示窗口里，
    // 造成可见的布局抖动（issue #376）。工具栏由 active-leaf-change / onLayoutReady
    // 创建即可。
    this.registerDomEvent(
      activeDocument,
      'contextmenu',
      e => {
        if (this.settings.isLoadOnMobile && Platform.isMobile && this.isFollowingToolbarActive()) {
          const target = e.target as Node | null;
          if (target?.instanceOf(HTMLElement)) {
            const iseditor = target.closest('.cm-editor') !== null;
            if (iseditor) {
              e.preventDefault();
            }
          }
        }
      },
    );

// 最好等待工作区布局准备好，确保所有插件都已加载
this.app.workspace.onLayoutReady(async () => {
  await this.tryGetAdmonitionTypes();
});

    // // 注册右键菜单
    // this.registerEvent(
    //   this.app.workspace.on('editor-menu', (menu: Menu, editor: Editor, view: MarkdownView) => {
    //     const selection = editor.getSelection();
    //     if (selection) {
    //       // 检查是否为链接或图片（包括带大小参数的图片）
    //       if (/(!)?\[.*(?:\|(?:\d+x\d+|\d+))?\]\([a-zA-Z]+:\/\/[^\s)]+(?:\s+["'][^"']*["'])?\)/.test(selection.trim())) {
    //         menu.addItem((item) =>
    //           item
    //             .setTitle('Edit Link')
    //             .setIcon('link')
    //             .onClick(() => new InsertLinkModal(this).open())
    //         );
    //       }
    //       return; // 有选中文本时，不继续检查光标周围
    //     }
    //     // 如果没有选中文本，检查光标周围是否为链接或图片
    //     const cursor = editor.getCursor();
    //     const lineText = editor.getLine(cursor.line);
    //     const cursorPos = cursor.ch;
    //     // 使用合并的正则表达式，同时匹配链接和图片
    //     const combinedRegex = /(!)?\[([^\]]+)(?:\|(\d+x\d+|\d+))?\]\(([a-zA-Z]+:\/\/[^\s)]+)(?:\s+["'][^"']*["'])?\)/g;
    //     let match;
    //     while ((match = combinedRegex.exec(lineText)) !== null) {
    //       const linkStart = match.index;
    //       const linkEnd = match.index + match[0].length;
    //       // 检查光标是否在链接或图片范围内（包括边缘）
    //       if (cursorPos >= linkStart && cursorPos <= linkEnd) {
    //         menu.addItem((item) =>
    //           item
    //             .setTitle('Edit Link(Modal)')
    //             .setIcon('link')
    //             .onClick(() => new InsertLinkModal(this).open())
    //         );
    //         break; // 找到匹配后退出
    //       }
    //     }
    //   })
    // );
    // 注册右键菜单
    this.registerEvent(
      this.app.workspace.on("editor-menu", this.handleEditorContextMenu)
          // 判断光标是否在有序列表行（简单匹配数字开头）
    );
    // Obsidian 1.15.x 会在退出/重载的 beforeunload 时把当前 DOM 序列化为启动快照，
    // 下次启动以冻结 iframe 先行展示。beforeunload 钩子必须先于 Obsidian 的快照保存
    // 监听执行：插件在启动时加载会早于 registerQuitHook 注册，但会话中途启用插件时
    // 会排到后面。因此钩子按窗口只注册一次、跨禁用/启用周期保留（不随插件卸载移除），
    // 能抢先时就把工具栏移出快照；抢先不了时由 CSS 保证快照仍可正确解析（见 styles.css
    // 折叠下拉项 display:none 规则）。
    //
    // 不在 blur 时隐藏：顶部工具栏是流内元素，隐藏会移除它占用的高度、导致正文跳动
    // （issue #391）；且 blur 会作用于所有文档，popout 窗口的工具栏会因此永久隐藏
    // （issue #393）。失焦 2 秒后的快照路径由上述 CSS 规则兜底，无需隐藏工具栏。
    const hookWindow = window as unknown as { __editingToolbarSnapshotHook?: () => void };
    if (!hookWindow.__editingToolbarSnapshotHook) {
      hookWindow.__editingToolbarSnapshotHook = () => {
        hideToolbarsForSnapshot();
        // 退出可能被其他插件/保存流程取消：届时页面不会销毁，定时恢复显示，
        // 避免工具栏永久停留在 display:none。
        window.setTimeout(() => restoreToolbarsAfterSnapshot(), 5000);
      };
      window.addEventListener("beforeunload", hookWindow.__editingToolbarSnapshotHook);
    }
    // 失焦 2 秒后 Obsidian 会保存快照：若此刻鼠标正悬停在某个下拉按钮上，
    // 折叠菜单项会保持可见并进入快照（<button> 内嵌 <button> 会破坏解析）。
    // 失焦时把下拉内容内联隐藏，聚焦时移除内联样式交还给 CSS 的 :hover 规则。
    // 只操作主文档（快照只序列化主窗口），不作用于 popout；下拉内容是绝对定位，
    // 隐藏不影响工具栏占位高度，正文不会跳动（issue #391/#393）。
    const snapshotDropdownItems =
      '.editingToolbarModalBar button[class^=editingToolbarCommandsubItem] > .subitem > *, ' +
      '.editingToolbarPopoverBar button[class^=editingToolbarCommandsubItem] > .subitem > *';
    this.registerDomEvent(window, "blur", () => {
      document.querySelectorAll<HTMLElement>(snapshotDropdownItems).forEach((el) => {
        el.setCssStyles({ display: "none" });
      });
    });
    this.registerDomEvent(window, "focus", () => {
      document.querySelectorAll<HTMLElement>(snapshotDropdownItems).forEach((el) => {
        el.style.removeProperty("display");
      });
    });
    this.registerEvent(
      this.app.workspace.on("canvas:node-menu", this.handleCanvasNodeContextMenu)
    );
    this.registerEvent(
      // @ts-expect-error - Obsidian API type mismatch
      this.app.workspace.on('url-menu', (menu: Menu, _url: string, _view: MarkdownView) => {
        // 添加自定义菜单项
        menu.addItem((item) =>
          item
            .setTitle('Edit Link(Modal)')
            .setSection("info")
            .setIcon('link')
            .onClick(() => {

              new InsertLinkModal(this).open()
            })
        );
      })
    );
    // 初始化图标
    addIcons();
    this.toolbarIconSize = this.settings.toolbarIconSize;
    this.positionStyle = this.settings.positionStyle;
    // 初始化 CSS 变量
    activeDocument.documentElement.style.setProperty(
      "--editing-toolbar-background-color",
      this.settings.toolbarBackgroundColor
    );
    activeDocument.documentElement.style.setProperty(
      "--editing-toolbar-icon-color",
      this.settings.toolbarIconColor
    );
    activeDocument.documentElement.style.setProperty(
      "--toolbar-icon-size",
      `${this.settings.toolbarIconSize}px`
    );
  }

  async tryGetAdmonitionTypes(): Promise<void> {
    // @ts-expect-error - Obsidian API type mismatch
    const admonitionPluginInstance = this.app.plugins?.getPlugin(ADMONITION_PLUGIN_ID);
    if (admonitionPluginInstance) {
       
        this.processAdmonitionTypes(admonitionPluginInstance);
      }  
    }

  processAdmonitionTypes(pluginInstance: unknown) {
    const admonitionPlugin = pluginInstance as {
      admonitions?: Record<string, AdmonitionDefinition>;
    };


    if (
      admonitionPlugin.admonitions &&
      typeof admonitionPlugin.admonitions === "object" &&
      !Array.isArray(admonitionPlugin.admonitions) && // 确保不是数组
      Object.keys(admonitionPlugin.admonitions).length > 0
    ) {
      this.admonitionDefinitions = admonitionPlugin.admonitions;
   
  }  else {
    console.warn('未能从 admonitionPlugin.admonitions (作为对象) 获取类型。');
    this.admonitionDefinitions = null; 
  }
}

  isLoadMobile() {
    const screenWidth = window.innerWidth > 0 ? window.innerWidth : screen.width;
    const isLoadOnMobile = this.settings?.isLoadOnMobile
      ? this.settings.isLoadOnMobile
      : false;
    if (Platform.isMobileApp && !isLoadOnMobile) {
      if (screenWidth <= 768) {
        // 移动设备且屏幕宽度小于等于 768px，默认不开启toolbar
        return false;
      }
    }
    return true;
  }

  onunload(): void {
    this.aiManager?.onunload();

    // 取消尚未执行的 resize 重排/重建
    if (this.resizeRelayoutTimer) {
      window.clearTimeout(this.resizeRelayoutTimer);
      this.resizeRelayoutTimer = null;
    }

    // 取消启动揭示阶段推迟的工具栏创建
    if (this.startupRevealFallbackTimer !== null) {
      window.clearTimeout(this.startupRevealFallbackTimer);
      this.startupRevealFallbackTimer = null;
    }
    if (this.startupRevealObserver) {
      this.startupRevealObserver.disconnect();
      this.startupRevealObserver = null;
    }

    // 注销工作区事件
    this.app.workspace.off("active-leaf-change", this.handleeditingToolbar);
    this.app.workspace.off("layout-change", this.handleeditingToolbar_layout);
    this.app.workspace.off("resize", this.handleeditingToolbar_resize);

    // 移除格式刷通知
    if (this.formatBrushNotice) {
      this.formatBrushNotice.hide();
      this.formatBrushNotice = null;
    }

    // 清理格式刷相关状态
    this.quiteAllFormatBrushes();

    // 销毁工具栏
    selfDestruct(this);

  }

  isView() {
    const view = this.app.workspace.getActiveViewOfType(ItemView);
    return ViewUtils.isAllowedViewType(view);
  }

  /** Obsidian 1.15.x 启动揭示阶段：工作区仍标记为启动中。 */
  private isStartupRevealPending(): boolean {
    const container = activeDocument.querySelector<HTMLElement>(".app-container");
    if (!container) return false;
    // 1.15.x 桌面端用 mod-starting 标记启动中（启动完成后移除）；
    // 旧版/移动端占位工作区流程用 mod-loading。
    return (
      container.classList.contains("mod-starting") ||
      container.classList.contains("mod-loading")
    );
  }

  /**
   * 启动揭示阶段内延后工具栏创建并返回 true。
   * 观察 .app-container 的 class，等 mod-starting / mod-loading 移除后
   * 在下一帧创建（赶在揭示后的首次绘制前，避免工具栏延迟出现造成二次跳动）。
   * 另设 20 秒兜底，避免 Obsidian 后续调整启动流程时工具栏永远不出现。
   */
  private deferToolbarUntilRevealed(): boolean {
    if (!this.isStartupRevealPending()) return false;

    if (!this.startupRevealObserver) {
      const container = activeDocument.querySelector<HTMLElement>(".app-container");
      if (container) {
        const observer = new MutationObserver(() => {
          if (this.isStartupRevealPending()) return;
          observer.disconnect();
          this.startupRevealObserver = null;
          window.requestAnimationFrame(() => this.handleeditingToolbar());
        });
        observer.observe(container, { attributes: true, attributeFilter: ["class"] });
        this.startupRevealObserver = observer;
      }
    }

    if (this.startupRevealFallbackTimer === null) {
      this.startupRevealFallbackTimer = window.setTimeout(() => {
        this.startupRevealFallbackTimer = null;
        this.handleeditingToolbar();
      }, 20000);
    }
    return true;
  }

  handleeditingToolbar = () => {
    // 工作区尚未就绪，或仍处于启动揭示阶段时，先不要改动视图 DOM，
    // 否则流内工具栏会参与未稳定布局的计算（issue #376）。
    if (!this.app.workspace.layoutReady) return;
    if (this.deferToolbarUntilRevealed()) return;

    // 已通过启动揭示守卫：清理兜底定时器/观察器
    if (this.startupRevealFallbackTimer !== null) {
      window.clearTimeout(this.startupRevealFallbackTimer);
      this.startupRevealFallbackTimer = null;
    }
    if (this.startupRevealObserver) {
      this.startupRevealObserver.disconnect();
      this.startupRevealObserver = null;
    }

    // Keep format-brush cursor state in sync with the toolbar state
    if (!this.formatBrushActive) {
      activeDocument.body.classList.remove("format-brush-cursor");
    }

    // If the toolbar is globally disabled in settings, just hide any existing toolbars and return.
    if (!this.settings.cMenuVisibility) {
      (["top", "following", "fixed"] as const).forEach((style) => {
        const el = isExistoolbar(this.app, this, style);
        if (el) el.setCssStyles({ display: "none" });
      });
      return;
    }

    const view = this.app.workspace.getActiveViewOfType(ItemView);

    // If the view type is not allowed at all, hide everything and stop.
    if (!ViewUtils.isAllowedViewType(view)) {
      (["top", "following", "fixed"] as const).forEach((style) => {
        const el = isExistoolbar(this.app, this, style);
        if (el) el.setCssStyles({ visibility: "hidden" });
      });
      return;
    }

    const viewType = view?.getViewType();
    const isMarkdownView = viewType === "markdown";
    const inSourceMode = isMarkdownView && ViewUtils.isSourceMode(view);

    // For markdown views in reading mode, hide all toolbars.
    // For non-markdown views (like Canvas), we'll handle them below.
    if (isMarkdownView && !inSourceMode) {
      (["top", "following", "fixed"] as const).forEach((style) => {
        const el = isExistoolbar(this.app, this, style);
        if (el) el.setCssStyles({ visibility: "hidden" });
      });
      return;
    }

    // ---- Determine which styles SHOULD be active ----

    // If you already added `isTopToolbarActive` earlier, this will call it.
    // If not, it falls back to a legacy-compatible check.
    const topProbe = this as unknown as { isTopToolbarActive?: () => boolean };
    const topEnabled =
      typeof topProbe.isTopToolbarActive === "function"
        ? topProbe.isTopToolbarActive()
        : this.settings.enableTopToolbar ||
          (!this.settings.enableFollowingToolbar &&
            !this.settings.enableFixedToolbar &&
            this.positionStyle === "top");

    const followingEnabled =
      this.isFollowingToolbarActive() ||
      this.settings.enableFollowingToolbar ||
          (!this.settings.enableTopToolbar &&
            !this.settings.enableFixedToolbar &&
            this.positionStyle === "following");

    const fixedEnabled =
      this.settings.enableFixedToolbar ||
      (!this.settings.enableTopToolbar &&
        !this.settings.enableFollowingToolbar &&
        this.positionStyle === "fixed");

    const styles: { key: "top" | "following" | "fixed"; enabled: boolean }[] = [
      { key: "top",       enabled: topEnabled },
      { key: "following", enabled: followingEnabled },
      { key: "fixed",     enabled: fixedEnabled },
    ];

    // ---- Per-style handling: create / show / hide independently ----
    let createdAnyToolbar = false;
    for (const { key, enabled } of styles) {
      const existing = isExistoolbar(this.app, this, key);

      if (!enabled) {
        // Style disabled in settings → hide any existing toolbar of that style.
        if (existing) existing.setCssStyles({ visibility: "hidden" });
        continue;
      }

      // Style is enabled:
      // If we don't have this toolbar yet, create it for this style.
      if (!existing) {
        editingToolbarPopover(this.app, this, key);
        createdAnyToolbar = true;
      }

      const toolbar = isExistoolbar(this.app, this, key);
      if (!toolbar) continue;

      if (key === "following") {
        // Following toolbar only works in markdown source mode
        // For other views (Canvas, etc.), hide it
        if (!inSourceMode) {
          toolbar.setCssStyles({ visibility: "hidden" });
        } else {
          // In markdown source mode, stays hidden until text is selected.
          // Your `showFollowingToolbar` / selection handlers will reveal it.
          toolbar.setCssStyles({ visibility: "hidden" });
        }
      } else {
        // Top / Fixed: visible in markdown source mode and other allowed views
        toolbar.setCssStyles({ visibility: "visible" });
      }
    }

    // 刚创建过工具栏时，下一帧用实际渲染宽度复核一次溢出分割：
    // 创建瞬间与揭示后的首次稳定布局之间可能有微小漂移（侧边栏动画等），
    // 提前收敛，避免个别按钮短暂挤在主栏尾部（issue #376）。
    if (createdAnyToolbar) {
      window.requestAnimationFrame(() => {
        this.getEnabledToolbarStyles().forEach((styleKey) => {
          relayoutToolbarOverflow(this.app, this, styleKey);
        });
      });
    }
  };

  handleeditingToolbar_layout = () => {
    // When the workspace layout changes (splits, panes, etc.),
    // just recompute toolbar creation/visibility using the main handler.
    this.handleeditingToolbar();
  };
  
  handleeditingToolbar_resize = () => {
    // 启动揭示阶段不要重排/重建，等工作区真正显示后由 handleeditingToolbar 处理
    if (!this.app.workspace.layoutReady || this.isStartupRevealPending()) {
      return false;
    }

    // Only care about resizing when the toolbar is visible and top-style is active
    if (!this.settings.cMenuVisibility || !this.isTopToolbarActive()) {
      return false;
    }

    const view = this.app.workspace.getActiveViewOfType(ItemView);
    if (!ViewUtils.isSourceMode(view)) {
      return false;
    }

    const leafwidth = this.app.workspace.getActiveViewOfType(MarkdownView)?.leaf?.width ?? 0;
    if (leafwidth <= 0 || this.Leaf_Width === leafwidth) {
      return false;
    }

    this.Leaf_Width = leafwidth;

    if (this.settings.cMenuWidth && leafwidth) {
      const diff = leafwidth - this.settings.cMenuWidth;

      // Same guard as before: don't rebuild if the configured width still fits
      if (diff < 78 && leafwidth > this.settings.cMenuWidth) {
        return;
      }

      // resize 事件会连发多次，只保留最后一次调度
      if (this.resizeRelayoutTimer) {
        window.clearTimeout(this.resizeRelayoutTimer);
      }
      this.resizeRelayoutTimer = window.setTimeout(() => {
        this.resizeRelayoutTimer = null;
        // 优先做轻量重排：只移动溢出按钮，不销毁重建工具栏（避免闪烁与重复创建）；
        // 任一样式结构不完整时回退到完整重建
        const styles = this.getEnabledToolbarStyles();
        const allRelayouted = styles.every((style) => relayoutToolbarOverflow(this.app, this, style));
        if (!allRelayouted) {
          resetToolbar(this);
          editingToolbarPopover(this.app, this);
        }
      }, 200);
    }

    return true;
  };

  // 与 editingToolbarPopover 无样式分发一致的启用样式列表
  private getEnabledToolbarStyles(): ToolbarStyleKey[] {
    const styles: ToolbarStyleKey[] = [];
    if (this.settings.enableTopToolbar) styles.push("top");
    if (this.settings.enableFollowingToolbar) styles.push("following");
    if (this.settings.enableFixedToolbar) styles.push("fixed");
    if (styles.length === 0) {
      styles.push((this.positionStyle as ToolbarStyleKey) || "top");
    }
    return styles;
  }

  setIS_MORE_Button(status: boolean): void {
    this.IS_MORE_Button = status;
  }
  setEN_BG_Format_Brush(status: boolean): void {
    this.EN_BG_Format_Brush = status;
  }
  setEN_FontColor_Format_Brush(status: boolean): void {
    this.EN_FontColor_Format_Brush = status;
  }
  setEN_Text_Format_Brush(status: boolean): void {
    this.EN_Text_Format_Brush = status;
  }
  setTemp_Notice(content: Notice): void {
    this.Temp_Notice = content;
  }

  async loadSettings() {
    const loadedData = await this.loadData();
    const loadedAI = loadedData?.ai;
    const legacyCustomModelConfigured = !!(
      loadedAI?.customModel?.baseUrl?.trim?.() ||
      loadedAI?.customModel?.model?.trim?.() ||
      loadedAI?.customModel?.apiKey?.trim?.()
    );
    const resolvedCustomPromptTemplates = Array.isArray(loadedAI?.customPromptTemplates)
      ? loadedAI.customPromptTemplates.map((template: CustomPromptTemplate) => ({ ...template }))
      : getDefaultCustomPromptTemplates();
    const resolvedCustomPromptHistory = Array.isArray(loadedAI?.customPromptHistory)
      ? [...loadedAI.customPromptHistory]
      : [];
    const resolvedFrontmatterPrompt = {
      ...createDefaultFrontmatterPromptSettings(),
      ...(loadedAI?.frontmatterPrompt || {}),
    };

    this.settings = Object.assign({}, DEFAULT_SETTINGS, loadedData);
    this.settings.ai = {
      ...DEFAULT_SETTINGS.ai,
      ...(loadedAI || {}),
      enableCustomModel: loadedAI?.enableCustomModel ?? legacyCustomModelConfigured,
      pkmerModelRouting: {
        ...DEFAULT_SETTINGS.ai.pkmerModelRouting,
        ...(loadedAI?.pkmerModelRouting || {}),
      },
      pkmer: {
        ...DEFAULT_SETTINGS.ai.pkmer,
        ...(loadedAI?.pkmer || {}),
      },
      customModel: {
        ...DEFAULT_SETTINGS.ai.customModel,
        ...(loadedAI?.customModel || {}),
      },
      frontmatterPrompt: resolvedFrontmatterPrompt,
      customPromptHistory: resolvedCustomPromptHistory,
      customPromptTemplates: resolvedCustomPromptTemplates,
    };

    if (loadedAI?.consentAccepted === undefined && loadedAI?.enabled === true) {
      this.settings.ai.consentAccepted = true;
    }
    if (loadedAI !== undefined && loadedAI?.onboardingShown === undefined) {
      this.settings.ai.onboardingShown = true;
    }
    if (loadedAI?.pkmerModelRouting === undefined && loadedAI?.pkmerModel?.trim?.()) {
      const legacyModel = loadedAI.pkmerModel.trim();
      this.settings.ai.pkmerModelRouting = {
        mode: "manual",
        completion: legacyModel,
        rewrite: legacyModel,
        reasoning: legacyModel,
        artifact: legacyModel,
      };
    }

    this.syncAIToolbarCommandVisibility();

    // 配置迁移逻辑：将旧的 positionStyle 配置迁移到新的 enable 开关
    // 判断条件：所有新开关都是 false（说明用户还没有配置过新版）
    const isLegacyConfig =
      !this.settings.enableTopToolbar &&
      !this.settings.enableFollowingToolbar &&
      !this.settings.enableFixedToolbar;

    if (isLegacyConfig && this.settings.positionStyle) {
      // 根据旧的 positionStyle 值，自动设置对应的新开关
      // 这样可以确保：
      // 1. 新用户：默认 positionStyle 是 "top"，会自动启用 top 工具栏
      // 2. 旧用户升级：根据之前的 positionStyle 设置，自动启用对应的工具栏
      switch (this.settings.positionStyle) {
        case "top":
          this.settings.enableTopToolbar = true;
          break;
        case "following":
          this.settings.enableFollowingToolbar = true;
          break;
        case "fixed":
          this.settings.enableFixedToolbar = true;
          break;
      }

      // 保存迁移后的配置
      await this.saveSettings();
    }
  }

  // 获取当前位置样式对应的命令配置
  getCurrentCommands(style?: string): Command[] {
    if (!this.settings.enableMultipleConfig) {
      return this.settings.menuCommands;
    }
    const currentstyle = style || this.positionStyle;
    // 如果移动端模式开启且在移动设备上
    if (this.settings.isLoadOnMobile && Platform.isMobileApp) {
      return this.settings.mobileCommands;
    }

    switch (currentstyle) {
      case "following":
        return this.settings.followingCommands;
      case "top":
        return this.settings.topCommands;
      case "fixed":
        return this.settings.fixedCommands;
      default:
        return this.settings.menuCommands;
    }
  }

  // 更新指定样式对应的命令配置（设置页可以显式指定样式）
updateCurrentCommands(commands: Command[], style?: string): void {
  // 单一配置模式：一直使用 menuCommands
  if (!this.settings.enableMultipleConfig) {
    this.settings.menuCommands = commands;
    return;
  }

  // 如果没有显式传入 style，则保持旧逻辑：根据当前环境决定目标样式
  let targetStyle = style;

  if (!targetStyle) {
    if (this.settings.isLoadOnMobile && Platform.isMobileApp) {
      targetStyle = 'mobile';
    } else {
      targetStyle = this.positionStyle;
    }
  }

  switch (targetStyle) {
    case 'following':
      this.settings.followingCommands = commands;
      break;
    case 'top':
      this.settings.topCommands = commands;
      break;
    case 'fixed':
      this.settings.fixedCommands = commands;
      break;
    case 'mobile':
      this.settings.mobileCommands = commands;
      break;
    default:
      this.settings.menuCommands = commands;
  }
}

  async saveSettings() {
    this.syncAIToolbarCommandVisibility();
    await this.saveData(this.settings);
  }

  // 修改 setLastExecutedCommand 方法，同时保存命令名称
  setLastExecutedCommand(commandId: string): void {
    this.lastExecutedCommand = commandId;

    // 获取命令的可读名称
    const command = this.app.commands.commands[commandId];
    if (command && command.name) {
      this.lastExecutedCommandName = command.name;
    } else {
      // 如果找不到命令名称，使用命令ID的最后部分
      const parts = commandId.split(":");
      this.lastExecutedCommandName = parts[parts.length - 1].replace(/-/g, " ");
    }
  }

  // 修改 toggleFormatBrush 方法，在通知中显示具体命令
  toggleFormatBrush(): void {
    const editor = this.commandsManager.getActiveEditor();
    let detectedFormat = false;
    let calloutType = "";
    this.formatBrushStyle = null;
    // 判断是否有选中文本
    if (editor) {
      // 加粗/斜体/字体颜色/背景色这类可叠加的行内格式优先走结构化取样：
      // 重放单个命令无法表达“颜色 + 加粗”这类组合，而且会把 markdown 标记
      // 塞进 <font>/<mark> 里导致失效。
      const inlineStyle = editor.somethingSelected()
        ? readInlineFormatFromSelection(editor)
        : readInlineFormatAtCursor(editor);
      if (inlineStyle) {
        this.formatBrushStyle = inlineStyle;
        this.lastExecutedCommandName = describeInlineFormat(inlineStyle);
        detectedFormat = true;
      } else if (editor.somethingSelected()) {
        const selectedText = editor.getSelection();
        // 检测选中文本的格式
        if (/^\*\*.*\*\*$/.test(selectedText)) {
          // 粗体
          this.lastExecutedCommand = "editor:toggle-bold";
          this.lastExecutedCommandName = "Bold";
          detectedFormat = true;
        } else if (
          /^\*.*\*$/.test(selectedText) ||
          /^_.*_$/.test(selectedText)
        ) {
          // 斜体
          this.lastExecutedCommand = "editor:toggle-italics";
          this.lastExecutedCommandName = "Italic";
          detectedFormat = true;
        } else if (/^~~.*~~$/.test(selectedText)) {
          // 删除线
          this.lastExecutedCommand = "editor:toggle-strikethrough";
          this.lastExecutedCommandName = "Strikethrough";
          detectedFormat = true;
        } else if (/^==.*==$/.test(selectedText)) {
          // 高亮
          this.lastExecutedCommand = "editor:toggle-highlight";
          this.lastExecutedCommandName = "Highlight";
          detectedFormat = true;
        } else if (/^`.*`$/.test(selectedText)) {
          // 代码
          this.lastExecutedCommand = "editor:toggle-code";
          this.lastExecutedCommandName = "Code";
          detectedFormat = true;
        } else if (/^<font color=".*">.*<\/font>$/.test(selectedText)) {
          // 字体颜色
          this.lastExecutedCommand = "editing-toolbar:change-font-color";
          this.lastExecutedCommandName = "Font Color";
          detectedFormat = true;
        } else if (/^<mark style="background:.*">.*<\/mark>$/.test(selectedText)) {
          // 背景颜色
          this.lastExecutedCommand = "editing-toolbar:change-background-color";
          this.lastExecutedCommandName = "Background Color";
          detectedFormat = true;
        } else if (/^<u>([^<]+)<\/u>$/.test(selectedText)) {
          this.lastExecutedCommand = "editor:toggle-underline";
          this.lastExecutedCommandName = "Underline";
          detectedFormat = true;
        } else if (/^<center>([^<]+)<\/center>$/.test(selectedText)) {
          this.lastExecutedCommand = "editing-toolbar:center";
          this.lastExecutedCommandName = "Center";
          detectedFormat = true;
        } else if (/^<p align="left">(.*?)<\/p>$/.test(selectedText)) {
          this.lastExecutedCommand = "editing-toolbar:left";
          this.lastExecutedCommandName = "Left Align";
          detectedFormat = true;
        } else if (/^<p align="right">(.*?)<\/p>$/.test(selectedText)) {
          this.lastExecutedCommand = "editing-toolbar:right";
          this.lastExecutedCommandName = "Right Align";
          detectedFormat = true;
        } else if (/^<p align="justify">(.*?)<\/p>$/.test(selectedText)) {
          this.lastExecutedCommand = "editing-toolbar:justify";
          this.lastExecutedCommandName = "Justify";
          detectedFormat = true;
        } else if (/^<sup>(.*?)<\/sup>$/.test(selectedText)) {
          this.lastExecutedCommand = "editing-toolbar:superscript";
          this.lastExecutedCommandName = "Superscript";
          detectedFormat = true;
        } else if (/^<sub>(.*?)<\/sub>$/.test(selectedText)) {
          this.lastExecutedCommand = "editing-toolbar:subscript";
          this.lastExecutedCommandName = "Subscript";
          detectedFormat = true;
        } else if (
          /^> \[!(note|tip|warning|danger|info|success|question|quote)\]/i.test(
            selectedText
          )
        ) {
          const match = selectedText.match(
            /^> \[!(note|tip|warning|danger|info|success|question|quote)\]/i
          );
          if (match) {
            this.lastExecutedCommand = "editor:insert-callout";
            this.lastExecutedCommandName = "Callout-" + match[1].toLowerCase();
            detectedFormat = true;
            calloutType = match[1].toLowerCase(); // 转换为小写
          }
        }
        // 检测标题格式
        else if (/^# /.test(selectedText)) {
          this.lastExecutedCommand = "editor:set-heading-1";
          this.lastExecutedCommandName = "Heading 1";
          detectedFormat = true;
        } else if (/^## /.test(selectedText)) {
          this.lastExecutedCommand = "editor:set-heading-2";
          this.lastExecutedCommandName = "Heading 2";
          detectedFormat = true;
        } else if (/^### /.test(selectedText)) {
          this.lastExecutedCommand = "editor:set-heading-3";
          this.lastExecutedCommandName = "Heading 3";
          detectedFormat = true;
        } else if (/^#### /.test(selectedText)) {
          this.lastExecutedCommand = "editor:set-heading-4";
          this.lastExecutedCommandName = "Heading 4";
          detectedFormat = true;
        } else if (/^##### /.test(selectedText)) {
          this.lastExecutedCommand = "editor:set-heading-5";
          this.lastExecutedCommandName = "Heading 5";
          detectedFormat = true;
        } else if (/^###### /.test(selectedText)) {
          this.lastExecutedCommand = "editor:set-heading-6";
          this.lastExecutedCommandName = "Heading 6";
          detectedFormat = true;
        }
      } else {
        // 没有选中文本时，探测光标周围的格式
        const cursor = editor.getCursor();
        const lineText = editor.getLine(cursor.line);
        const cursorPos = cursor.ch;

        // 用于记录找到的所有格式及其范围
        const foundFormats = [];

        // 检测下划线
        const underlineRegex = /<u>([^<]+)<\/u>/g;
        let match;
        while ((match = underlineRegex.exec(lineText)) !== null) {
          const formatStart = match.index;
          const formatEnd = match.index + match[0].length;
          if (cursorPos > formatStart && cursorPos < formatEnd) {
            foundFormats.push({
              command: "editing-toolbar:toggle-underline",
              name: "Underline",
              distance: Math.min(
                cursorPos - formatStart,
                formatEnd - cursorPos
              ),
            });
          }
        }

        // 检测居中
        const centerRegex = /<center>([^<]+)<\/center>/g;
        while ((match = centerRegex.exec(lineText)) !== null) {
          const formatStart = match.index;
          const formatEnd = match.index + match[0].length;
          if (cursorPos > formatStart && cursorPos < formatEnd) {
            foundFormats.push({
              command: "editing-toolbar:center",
              name: "Center",
              distance: Math.min(
                cursorPos - formatStart,
                formatEnd - cursorPos
              ),
            });
          }
        }

        // 检测居左
        const leftRegex = /<p align="left">([^<]+)<\/p>/g;
        while ((match = leftRegex.exec(lineText)) !== null) {
          const formatStart = match.index;
          const formatEnd = match.index + match[0].length;
          if (cursorPos > formatStart && cursorPos < formatEnd) {
            foundFormats.push({
              command: "editing-toolbar:left",
              name: "Left Align",
              distance: Math.min(
                cursorPos - formatStart,
                formatEnd - cursorPos
              ),
            });
          }
        }

        // 检测居右
        const rightRegex = /<p align="right">([^<]+)<\/p>/g;
        while ((match = rightRegex.exec(lineText)) !== null) {
          const formatStart = match.index;
          const formatEnd = match.index + match[0].length;
          if (cursorPos > formatStart && cursorPos < formatEnd) {
            foundFormats.push({
              command: "editing-toolbar:right",
              name: "Right Align",
              distance: Math.min(
                cursorPos - formatStart,
                formatEnd - cursorPos
              ),
            });
          }
        }

        // 检测两端对齐
        const justifyRegex = /<p align="justify">([^<]+)<\/p>/g;
        while ((match = justifyRegex.exec(lineText)) !== null) {
          const formatStart = match.index;
          const formatEnd = match.index + match[0].length;
          if (cursorPos > formatStart && cursorPos < formatEnd) {
            foundFormats.push({
              command: "editing-toolbar:justify",
              name: "Justify",
              distance: Math.min(
                cursorPos - formatStart,
                formatEnd - cursorPos
              ),
            });
          }
        }

        // 检测上标
        const superscriptRegex = /<sup>([^<]+)<\/sup>/g;
        while ((match = superscriptRegex.exec(lineText)) !== null) {
          const formatStart = match.index;
          const formatEnd = match.index + match[0].length;
          if (cursorPos > formatStart && cursorPos < formatEnd) {
            foundFormats.push({
              command: "editing-toolbar:superscript",
              name: "Superscript",
              distance: Math.min(
                cursorPos - formatStart,
                formatEnd - cursorPos
              ),
            });
          }
        }

        // 检测下标
        const subscriptRegex = /<sub>([^<]+)<\/sub>/g;
        while ((match = subscriptRegex.exec(lineText)) !== null) {
          const formatStart = match.index;
          const formatEnd = match.index + match[0].length;
          if (cursorPos > formatStart && cursorPos < formatEnd) {
            foundFormats.push({
              command: "editing-toolbar:subscript",
              name: "Subscript",
              distance: Math.min(
                cursorPos - formatStart,
                formatEnd - cursorPos
              ),
            });
          }
        }

        // 检测光标是否在粗体中
        const boldRegex = /\*\*([^*]+)\*\*/g;

        while ((match = boldRegex.exec(lineText)) !== null) {
          const formatStart = match.index;
          const formatEnd = match.index + match[0].length;
          if (cursorPos > formatStart && cursorPos < formatEnd) {
            foundFormats.push({
              command: "editor:toggle-bold",
              name: "Bold",
              distance: Math.min(
                cursorPos - formatStart,
                formatEnd - cursorPos
              ),
            });
          }
        }

        // 检测删除线
        const strikeRegex = /~~([^~]+)~~/g;
        while ((match = strikeRegex.exec(lineText)) !== null) {
          const formatStart = match.index;
          const formatEnd = match.index + match[0].length;
          if (cursorPos > formatStart && cursorPos < formatEnd) {
            foundFormats.push({
              command: "editor:toggle-strikethrough",
              name: "Strikethrough",
              distance: Math.min(
                cursorPos - formatStart,
                formatEnd - cursorPos
              ),
            });
          }
        }

        // 检测高亮
        const highlightRegex = /==([^=]+)==/g;
        while ((match = highlightRegex.exec(lineText)) !== null) {
          const formatStart = match.index;
          const formatEnd = match.index + match[0].length;
          if (cursorPos > formatStart && cursorPos < formatEnd) {
            foundFormats.push({
              command: "editor:toggle-highlight",
              name: "Highlight",
              distance: Math.min(
                cursorPos - formatStart,
                formatEnd - cursorPos
              ),
            });
          }
        }

        // 检测代码
        const codeRegex = /`([^`]+)`/g;
        while ((match = codeRegex.exec(lineText)) !== null) {
          const formatStart = match.index;
          const formatEnd = match.index + match[0].length;
          if (cursorPos > formatStart && cursorPos < formatEnd) {
            foundFormats.push({
              command: "editor:toggle-code",
              name: "Code",
              distance: Math.min(
                cursorPos - formatStart,
                formatEnd - cursorPos
              ),
            });
          }
        }

        // 检测字体颜色
        const fontColorRegex = /<font color="([^"]+)">([^<]+)<\/font>/g;
        while ((match = fontColorRegex.exec(lineText)) !== null) {
          const formatStart = match.index;
          const formatEnd = match.index + match[0].length;
          if (cursorPos > formatStart && cursorPos < formatEnd) {
            foundFormats.push({
              command: "editing-toolbar:change-font-color",
              name: "Font Color",
              distance: Math.min(
                cursorPos - formatStart,
                formatEnd - cursorPos
              ),
            });
          }
        }

        // 检测背景颜色
        const bgColorRegex = /<span style="background:([^"]+)">([^<]+)<\/span>/g;
        while ((match = bgColorRegex.exec(lineText)) !== null) {
          const formatStart = match.index;
          const formatEnd = match.index + match[0].length;
          if (cursorPos > formatStart && cursorPos < formatEnd) {
            foundFormats.push({
              command: "editing-toolbar:change-background-color",
              name: "Background Color",
              distance: Math.min(
                cursorPos - formatStart,
                formatEnd - cursorPos
              ),
            });
          }
        }

        if (foundFormats.length > 0) {
          // 按照距离排序，距离最小的在前
          foundFormats.sort((a, b) => a.distance - b.distance);

          // 使用距离最近的格式
          const nearestFormat = foundFormats[0];
          this.lastExecutedCommand = nearestFormat.command;
          this.lastExecutedCommandName = nearestFormat.name;
          detectedFormat = true;
        }

        // 如果不是粗体，检测是否在斜体中
        if (!detectedFormat) {
          const italicRegex = /(\*|_)([^*_]+)(\*|_)/g;
          if (italicRegex.test(lineText)) {
            this.lastExecutedCommand = "editor:toggle-italics";
            this.lastExecutedCommandName = "Italic";
            detectedFormat = true;
          }
        }

        // 检测标题
        if (!detectedFormat) {
          if (/^# /.test(lineText) && cursorPos > 0) {
            this.lastExecutedCommand = "editor:set-heading-1";
            this.lastExecutedCommandName = "Heading 1";
            detectedFormat = true;
          } else if (/^## /.test(lineText) && cursorPos > 1) {
            this.lastExecutedCommand = "editor:set-heading-2";
            this.lastExecutedCommandName = "Heading 2";
            detectedFormat = true;
          } else if (/^### /.test(lineText) && cursorPos > 2) {
            this.lastExecutedCommand = "editor:set-heading-3";
            this.lastExecutedCommandName = "Heading 3";
            detectedFormat = true;
          } else if (/^#### /.test(lineText) && cursorPos > 3) {
            this.lastExecutedCommand = "editor:set-heading-4";
            this.lastExecutedCommandName = "Heading 4";
            detectedFormat = true;
          } else if (/^##### /.test(lineText) && cursorPos > 4) {
            this.lastExecutedCommand = "editor:set-heading-5";
            this.lastExecutedCommandName = "Heading 5";
            detectedFormat = true;
          } else if (/^###### /.test(lineText) && cursorPos > 5) {
            this.lastExecutedCommand = "editor:set-heading-6";
            this.lastExecutedCommandName = "Heading 6";
            detectedFormat = true;
          }
        }
      }
    }
    if (!detectedFormat && !this.lastExecutedCommand) {
      new Notice(
        t(
          "Please execute a format command or select format text first, then enable the format brush"
        )
      );
      return;
    }

    this.formatBrushActive = !this.formatBrushActive;

    if (this.formatBrushActive) {

      activeDocument.body.classList.add('format-brush-cursor');
      // 关闭其他格式刷
      this.EN_FontColor_Format_Brush = false;
      this.EN_BG_Format_Brush = false;
      this.EN_Text_Format_Brush = false;
      // 存储 Callout 类型
      this.lastCalloutType = calloutType;
      // 显示通知，包含具体命令名称
      if (this.formatBrushNotice) this.formatBrushNotice.hide();
      this.formatBrushNotice = new Notice(
        t("Format brush ON! Select text to apply【") +
          this.lastExecutedCommandName +
          t("】format"),
        0
      );
    } else {
      activeDocument.body.classList.remove("format-brush-cursor");
      // 关闭通知
      if (this.formatBrushNotice) {
        this.formatBrushNotice.hide();
        this.formatBrushNotice = null;
      }
    }
  }
  // 应用 Callout 的方法
  applyCalloutFormat(editor: Editor, text: string, calloutType: string) {
    // 移除现有的 Callout 前缀（如果存在）
    const calloutPrefixRegex =
      /^> \[!(note|tip|warning|danger|info|success|question|quote)\] ?/i;
    const cleanedText = text.replace(calloutPrefixRegex, "").trim();

    // 处理多行 Callout 文本，去除第二行及以后的行首 >
    const lines = cleanedText.split("\n");
    const processedLines = lines.map((line) =>
      line.replace(/^\s*>\s*/, "")
    );

    // 构建新的 Callout 文本
    const newText = `> [!${calloutType}]\n> ${processedLines.join("\n> ")}`;

    // 替换文本
    editor.replaceSelection(newText);
  }
  applyFormatBrush(editor: Editor): void {
    if (!this.formatBrushActive) return;

    // 行内组合格式：按取样结果整体重建，避免重放命令时丢失叠加的格式
    if (this.formatBrushStyle) {
      applyInlineFormat(editor, this.formatBrushStyle);
      return;
    }

    if (!this.lastExecutedCommand) return;
    // 执行保存的命令
    const command = this.app.commands.commands[this.lastExecutedCommand];
    if (command && command.callback) {
      command.callback();
    }
    if (command && command.editorCallback) {
      command.editorCallback(
        editor,
        this.app.workspace.getActiveViewOfType(MarkdownView)
      );
    }
  }

  // 扩展现有方法以支持格式刷
  quiteAllFormatBrushes(): void {
    this.EN_FontColor_Format_Brush = false;
    this.EN_BG_Format_Brush = false;
    this.EN_Text_Format_Brush = false;
    this.formatBrushStyle = null;
    activeDocument.body.classList.remove("format-brush-cursor");
    if (this.formatBrushActive) {
      this.formatBrushActive = false;
      if (this.formatBrushNotice) {
        this.formatBrushNotice.hide();
        this.formatBrushNotice = null;
      }
    }

    if (this.Temp_Notice) {
      this.Temp_Notice.hide();
      this.Temp_Notice = null;
    }
  }

  // 添加公共方法来访问 commandsManager
  public getCommandsManager(): CommandsManager {
    return this.commandsManager;
  }

  public reloadCustomCommands(): void {
    this.commandsManager.reloadCustomCommands();
  }

  init_evt(container: Document, _editor: Editor) {
    // 重置状态
    this.resetFormatBrushStates();

    // 防抖的文本选择处理
    const debouncedHandleTextSelection = debounce(() => {
      this.handleTextSelection();
    }, 100);

    // 统一的鼠标事件处理
    this.registerDomEvent(container, "mousedown", (e: MouseEvent) => {
      if (!this.isView() || !this.commandsManager.getActiveEditor()) return;

      const mouseDownTime = Date.now(); // 记录按下时间
      if (e.button === 1) {
        this.registerDomEvent(container, "mouseup", (e2: MouseEvent) => {
          const mouseUpTime = Date.now(); // 记录释放时间
          if (mouseUpTime - mouseDownTime < 300 && e2.button === 1) {
            this.handleMiddleClickToolbar(e2);
          }
        });
      }

      // 格式刷重置
      this.resetFormatBrushIfActive(container, e);
    });

    // 跨平台选择处理
    if (Platform.isMobileApp) {
      this.registerDomEvent(container, "selectionchange", () => {
        debouncedHandleTextSelection();
      });
    } else {
      this.registerDomEvent(container, "mouseup", (e) => {
        if (e.button !== 1) {
          debouncedHandleTextSelection();
        }
      });
    }

    // 键盘选择处理
    this.registerDomEvent(container, "keyup", this.handleKeyboardSelection);

    // 滚动和失焦隐藏工具栏
    this.registerScrollAndBlurEvents(container);
  }

  private resetFormatBrushStates() {
    this.EN_FontColor_Format_Brush = false;
    this.EN_BG_Format_Brush = false;
    this.EN_Text_Format_Brush = false;
    this.formatBrushActive = false;
    this.formatBrushStyle = null;
  }

  // 性能优化：缓存工具栏 DOM 引用
  public getCachedToolbar(style: ToolbarStyleKey): HTMLElement | null {
    const cached = this.toolbarCache.get(style);
    // 验证缓存的元素是否仍在 DOM 中
    if (cached && cached.isConnected) {
    
      return cached;
    }
    // 缓存失效，清除
    if (cached) {
      this.toolbarCache.delete(style);
    }

    return null;
  }

  public setCachedToolbar(style: ToolbarStyleKey, element: HTMLElement): void {
    this.toolbarCache.set(style, element);
  }

  public getCachedPopover(style: ToolbarStyleKey): HTMLElement | null {
    const cached = this.popoverCache.get(style);
    if (cached && cached.isConnected) {
      return cached;
    }
    if (cached) {
      this.popoverCache.delete(style);
    }
    return null;
  }

  public setCachedPopover(style: ToolbarStyleKey, element: HTMLElement): void {
    this.popoverCache.set(style, element);
  }

  public clearToolbarCache(style?: ToolbarStyleKey): void {
    if (style) {
      this.toolbarCache.delete(style);
      this.popoverCache.delete(style);
    } else {
      this.toolbarCache.clear();
      this.popoverCache.clear();
    }
  }





  // Top toolbar is considered active if:
  // - explicit multi-toolbar toggle is on, or
  // - no explicit toggles are used and positionStyle is "top" (legacy behaviour)
  private isTopToolbarActive(): boolean {
    if (this.settings.enableTopToolbar) {
      return true;
    }
  
    // Backwards compatibility fallback:
    // if neither following nor fixed have been explicitly enabled,
    // and the old global positionStyle is "top", behave like old single-mode.
    if (
      !this.settings.enableFollowingToolbar &&
      !this.settings.enableFixedToolbar &&
      this.positionStyle === "top"
    ) {
      return true;
    }
  
    return false;
  }

  private isFollowingToolbarActive(): boolean {
    // New multi-toolbar setting: explicitly enable the following toolbar
    if (this.settings.enableFollowingToolbar) {
      return true;
    }

    // Backwards compatibility:
    // if neither top nor fixed have been explicitly enabled, and the
    // global positionStyle is "following", behave as the old single-mode
    if (
      !this.settings.enableTopToolbar &&
      !this.settings.enableFixedToolbar &&
      this.positionStyle === "following"
    ) {
      return true;
    }

    return false;
  }

  private handleMiddleClickToolbar(_e: MouseEvent) {
    const cmEditor = this.commandsManager.getActiveEditor();
    if (this.isFollowingToolbarActive() && cmEditor?.hasFocus()) {
      this.showFollowingToolbar(cmEditor);
    }
  }

  private resetFormatBrushIfActive(container: Document, e: MouseEvent) {
    if (e.button === 2 && this.isFormatBrushActive()) {
      // 1. 定义一个临时拦截函数
      const preventMenu = (ev: MouseEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
        // 2. 拦截一次后立即移除自己，确保下次右键正常
        container.removeEventListener("contextmenu", preventMenu, {
          capture: true,
        });
      };
      // 3. 注册拦截
      container.addEventListener("contextmenu", preventMenu, { capture: true });
      // 4. 执行退出格式刷逻辑
      quiteFormatbrushes(this);
    }
  }

  private isFormatBrushActive(): boolean {
    return (
      this.EN_FontColor_Format_Brush ||
      this.EN_BG_Format_Brush ||
      this.EN_Text_Format_Brush ||
      this.formatBrushActive
    );
  }

  private handleKeyboardSelection = (e: KeyboardEvent) => {
    const selectionKeys = [
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
      "Home",
      "End",
      "PageUp",
      "PageDown",
      "ShiftLeft",
      "ShiftRight",
    ];

    if (selectionKeys.includes(e.code) || e.shiftKey) {
      this.handleTextSelection();
    } else if (!e.shiftKey && this.isFollowingToolbarActive()) {
      this.hideToolbarIfNotSelected();
    }
  };

  private getToolbarHostDocument(editor?: Editor): Document {
    // 运行时 editor.cm 是 CodeMirror 6 视图（类型包声明的 CodeMirror.Editor 无 dom 字段），按实际形状收窄
    const cmRaw: unknown = editor?.cm;
    const cmView = cmRaw as {
      dom?: { ownerDocument?: Document };
      contentDOM?: { ownerDocument?: Document };
    } | undefined;
    return (
      cmView?.dom?.ownerDocument ||
      cmView?.contentDOM?.ownerDocument ||
      this.app.workspace.getActiveViewOfType(ItemView)?.containerEl?.ownerDocument ||
      (requireApiVersion("0.15.0") ? activeWindow.document : window.document)
    );
  }

  private registerScrollAndBlurEvents(container: Document) {
    const hideToolbar = this.throttle(() => {
      if (!this.isFollowingToolbarActive()) return;
      this.hideToolbarIfNotSelected(container);
    }, 200);

    this.registerDomEvent(container, "wheel", hideToolbar);
    this.registerDomEvent(container, "blur", () => {
      this.hideToolbarIfNotSelected(container);
    });
  }

  private hideToolbarIfNotSelected(hostDocument?: Document) {
    const followingToolbar = isExistoolbar(
      this.app,
      this,
      "following",
      hostDocument || this.getToolbarHostDocument(this.commandsManager.getActiveEditor())
    );
    if (followingToolbar && this.isFollowingToolbarActive()) {
      followingToolbar.setCssStyles({ visibility: "hidden" });
    }
  }

  private handleTextSelection() {
    if (!this.isView()) return;

    const cmEditor = this.commandsManager.getActiveEditor();
    if (!cmEditor?.hasFocus()) return;

    if (cmEditor.somethingSelected()) {
      this.handleSelectedText(cmEditor);
    } else {
      this.hideToolbarIfNotSelected(this.getToolbarHostDocument(cmEditor));
    }
  }

  private handleSelectedText(cmEditor: Editor) {
    if (this.EN_FontColor_Format_Brush) {
      // 格式刷是“刷上”，重复刷同一颜色不应取消
      setFontcolor(this.settings.cMenuFontColor, cmEditor, this, { toggle: false });
    } else if (this.EN_BG_Format_Brush) {
      setBackgroundcolor(this.settings.cMenuBackgroundColor, cmEditor, { toggle: false });
    } else if (this.EN_Text_Format_Brush) {
      setFormateraser(this, cmEditor);
    } else if (this.formatBrushActive && this.lastCalloutType) {
      this.applyCalloutFormat(
        cmEditor,
        cmEditor.getSelection(),
        this.lastCalloutType
      );
    } else if (this.formatBrushActive && (this.lastExecutedCommand || this.formatBrushStyle)) {
      this.applyFormatBrush(cmEditor);
    }
    else if (this.isFollowingToolbarActive()) {
      this.showFollowingToolbar(cmEditor);
    }
  }

  private throttle<A extends unknown[]>(func: (...args: A) => void, limit: number = 100) {
    let inThrottle: boolean;
    return (...args: A) => {
      if (!inThrottle) {
        func(...args);
        inThrottle = true;
        window.setTimeout(() => (inThrottle = false), limit);
      }
    };
  }

  // 抽取显示"following"工具栏的逻辑
  private showFollowingToolbar(editor: Editor) {
    if (!this.isFollowingToolbarActive()) return;

    const targetDocument = this.getToolbarHostDocument(editor);

    const followingToolbar = isExistoolbar(this.app, this, "following", targetDocument);

    if (followingToolbar) {
      followingToolbar.setCssStyles({ visibility: "visible" });
      followingToolbar.classList.add("editingToolbarFlex");
      followingToolbar.classList.remove("editingToolbarGrid");

      // 使用 createFollowingbar 的定位逻辑（会根据选择重新定位）
      createFollowingbar(this.app, this.toolbarIconSize, this, editor, true, targetDocument);
    } else {
      // 如果还没有构建 following 工具栏，则创建并定位
      createFollowingbar(this.app, this.toolbarIconSize, this, editor, true, targetDocument);
    }
  }

  onPositionStyleChange(newStyle: string): void {
    // Temporarily ignore any "editing style" override while we update the live toolbar
    const previousEditStyle = this.appearanceEditStyle;
    this.appearanceEditStyle = null;
  
    // Track the new style both in-memory and in settings
    this.positionStyle = newStyle;
    this.settings.positionStyle = newStyle;
  
    // If multi-config is enabled, ensure the command arrays for this style exist
    if (this.settings.enableMultipleConfig) {
      switch (newStyle) {
        case "following":
          if (!this.settings.followingCommands || this.settings.followingCommands.length === 0) {
            this.settings.followingCommands = [...this.settings.menuCommands];
            void this.saveSettings();
            new Notice(t("Following style commands successfully initialized"));
          }
          break;
        case "top":
          if (!this.settings.topCommands || this.settings.topCommands.length === 0) {
            this.settings.topCommands = [...this.settings.menuCommands];
            void this.saveSettings();
            new Notice(t("Top style commands successfully initialized"));
          }
          break;
        case "fixed":
          if (!this.settings.fixedCommands || this.settings.fixedCommands.length === 0) {
            this.settings.fixedCommands = [...this.settings.menuCommands];
            void this.saveSettings();
            new Notice(t("Fixed style commands successfully initialized"));
          }
          break;
        case "mobile":
          if (!this.settings.mobileCommands || this.settings.mobileCommands.length === 0) {
            this.settings.mobileCommands = [...this.settings.menuCommands];
            void this.saveSettings();
            new Notice(t("Mobile style commands successfully initialized"));
          }
          break;
      }
    }
  
    // Keep the in-memory size in sync with the active style
    this.toolbarIconSize = this.settings.toolbarIconSize;
  
    // Refresh the global CSS variables from the *active* style's appearance
    const doc = activeDocument ?? document;
    if (doc && doc.documentElement) {
      doc.documentElement.style.setProperty(
        "--editing-toolbar-background-color",
        this.settings.toolbarBackgroundColor
      );
      doc.documentElement.style.setProperty(
        "--editing-toolbar-icon-color",
        this.settings.toolbarIconColor
      );
      doc.documentElement.style.setProperty(
        "--toolbar-icon-size",
        `${this.settings.toolbarIconSize}px`
      );
    }
  
    dispatchEvent(new Event("editingToolbar-NewCommand"));
  
    // Restore whatever the settings UI was editing
    this.appearanceEditStyle = previousEditStyle;
  }
}
