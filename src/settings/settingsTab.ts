import type editingToolbarPlugin from "src/plugin/main";
import { CommandPicker, ChooseFromIconList, openSlider, ChangeCmdname } from "src/modals/suggesterModals";
import { App, Setting, PluginSettingTab, Command, Notice, setIcon, DropdownComponent } from "obsidian";
import { APPEND_METHODS, AESTHETIC_STYLES, POSITION_STYLES } from "src/settings/settingsData";
import type { ToolbarStyleKey, StyleAppearanceSettings } from "src/settings/settingsData";
import { selfDestruct, editingToolbarPopover, checkHtml } from "src/modals/editingToolbarModal";
import Sortable from "sortablejs";
import { debounce } from "obsidian";
import { Modal } from "obsidian";
import { GenNonDuplicateID, safeSetInnerHTML } from "src/util/util";
import { t } from 'src/translations/helper';
import { ToolbarCommand } from './ToolbarSettings';
import { UpdateNoticeModal } from "src/modals/updateModal";
import Pickr from "@simonwep/pickr";
import '@simonwep/pickr/dist/themes/nano.min.css';
import { CustomCommandModal } from "src/modals/CustomCommandModal";
import { DeployCommandModal } from "src/modals/DeployCommand";
import { ImportExportModal } from "src/modals/ImportExportModal";
import { RegexCommandModal } from "src/modals/RegexCommandModal";
import { ButtonComponent } from "obsidian";
import { ConfirmModal } from "src/modals/ConfirmModal";
import { createDefaultFrontmatterPromptSettings, getDefaultCustomPromptTemplates, PKMER_MODEL_OPTIONS, resolvePKMerModelForScene } from "src/ai/types";
import type { CustomModelApiFormat, CustomPromptTemplate } from "src/ai/types";
import { AIUrlHelper } from "src/ai/urlValidation";
import { getAIErrorMessage } from "src/ai/errorHandling";
import { getPKMerAIEntryUrl, getPKMerAIQuotaUrl } from "src/ai/pkmerWeb";
// 添加类型定义
interface SubmenuCommand {
  id: string;
  name: string;
  icon: string;
  SubmenuCommands: ToolbarCommand[];
}

interface SettingTab {
  id: string;
  name: string;
  icon: string;
}

interface CommandDragState {
  command: Command;
  source: Command[];
  sourceEl: HTMLElement;
}

// 定义设置标签页
const SETTING_TABS: SettingTab[] = [
  {
    id: 'general',
    name: t('General'),
    icon: 'gear'
  },
  {
    id: 'appearance',
    name: t('Appearance'),
    icon: 'brush'
  },
  {
    id: 'customcommands',
    name: t('Custom Commands'),
    icon: 'lucide-rectangle-ellipsis'
  },
  {
    id: 'commands',
    name: t('Toolbar Commands'),
    icon: 'lucide-command'
  },
  {
    id: 'ai',
    name: t('AI'),
    icon: 'lucide-sparkles'
  },
  {
    id: 'importexport',
    name: t('Import/Export'),
    icon: 'lucide-import'
  },
];

export function getPickrSettings(opts: {
  isView: boolean;
  el: HTMLElement;
  containerEl: HTMLElement;
  swatches: string[];
  opacity: boolean | undefined;
  defaultColor: string;
}): Pickr.Options {
  const { el, containerEl, swatches, opacity, defaultColor } = opts;

  return {
    el,
    container: containerEl,
    theme: 'nano',
    swatches,
    lockOpacity: !opacity,
    default: defaultColor,
    position: 'left-middle',
    components: {
      preview: true,
      hue: true,
      opacity: !!opacity,
      interaction: {
        hex: true,
        rgba: false,
        hsla: false,
        input: true,
        cancel: true,
        save: true,
      },
    },
  };
}
const TOOLBAR_STYLE_KEYS: readonly ToolbarStyleKey[] = ["top", "following", "fixed", "mobile"];

function toToolbarStyleKey(value: string | null | undefined): ToolbarStyleKey | null {
  if (!value) return null;
  return (TOOLBAR_STYLE_KEYS as readonly string[]).includes(value) ? (value as ToolbarStyleKey) : null;
}

interface DeclarativeSettingsNode {
  type?: string;
  name?: string;
  aliases?: string[];
  desc?: string;
  heading?: string;
  cls?: string;
  items?: DeclarativeSettingsNode[];
  render?: (setting: Setting) => unknown;
  [key: string]: unknown;
}

export function getComandindex(item: string, arr: Command[]): number {
  if (!arr || !Array.isArray(arr)) {
    return -1;
  }
  const idx = arr.findIndex((el) => el?.id === item);
  return idx;
}

// 色卡预设（┌ Light ~ └ Elegant）：应用后存储为 aestheticStyle='custom' + 具体颜色，
// 下拉框显示时靠这里的颜色反查回预设名
const TOOLBAR_COLOR_PRESETS: Record<string, [string, string, number]> = {
  light: ['#F5F8FA', '#4A5568', 18],
  dark: ['#2D3033', '#E2E8F0', 18],
  vibrant: ['#7E57C2', '#FFFFFF', 20],
  minimal: ['#F8F9FA', '#6B7280', 16],
  elegant: ['#1A2F28', '#D4AF37', 19],
};

export function moveItemBetweenLists<T>(
  source: T[],
  target: T[],
  item: T,
  targetIndex: number
): boolean {
  const sourceIndex = source.indexOf(item);
  if (sourceIndex < 0) return false;

  let insertIndex = Math.max(0, Math.min(targetIndex, target.length));
  if (source === target && sourceIndex < insertIndex) {
    insertIndex -= 1;
  }
  if (source === target && sourceIndex === insertIndex) return false;

  source.splice(sourceIndex, 1);
  target.splice(insertIndex, 0, item);
  return true;
}

export class editingToolbarSettingTab extends PluginSettingTab {
  plugin: editingToolbarPlugin;
  appendMethod: string;
  pickrs: Pickr[] = [];
  private pickrDismissListeners = new Map<Document, { mousedown: (event: MouseEvent) => void }>();
  private sortables: Sortable[] = [];
  activeTab: string = 'general';
  private cachedCustomOllamaModels: string[] = [];
  private cachedCustomOllamaModelsBaseUrl = '';
  private cachedCustomOllamaModelsError = '';
  private cachedCustomOpenAIModels: string[] = [];
  private cachedCustomOpenAIModelsBaseUrl = '';
  private cachedCustomOpenAIModelsError = '';
  private cachedCustomGeminiModels: string[] = [];
  private cachedCustomGeminiModelsBaseUrl = '';
  private cachedCustomGeminiModelsError = '';
  private commandDragState: CommandDragState | null = null;
  private commandSettingsPageDefinition: DeclarativeSettingsNode | null = null;
  private generalSettingsPageDefinition: DeclarativeSettingsNode | null = null;
  private aiSettingsPageDefinition: DeclarativeSettingsNode | null = null;
  private selectedImportSourceStyle = 'Main menu';
  private commandDragControllers = new WeakMap<HTMLElement, AbortController>();
  private commandDropControllers = new WeakMap<HTMLElement, AbortController>();
  private declarativeCommandCleanups = new WeakMap<HTMLElement, () => void>();
  private declarativeSubmenuCleanups = new WeakMap<HTMLElement, () => void>();
  private declarativeSubmenuContainers = new WeakMap<object, HTMLElement>();
  private commandEventControllers = new Set<AbortController>();
  // 添加一个属性来跟踪当前正在编辑的配置
  private currentEditingConfig: string;

  private getLocalizedCommandName(name: string): string {
    return t(name);
  }

  private setDeclarativeCommandName(
    setting: Setting,
    displayName: string,
    keySuffix: string,
  ): void {
    // Obsidian derives a setting key from the name supplied to setName().
    // Keep that key unique while preserving the compact command label shown
    // to users (multiple submenus commonly share the name "submenu").
    setting.setName(`Editing Toolbar Command ${keySuffix}`);
    setting.nameEl.setText(displayName);
  }

  private getCommandSettingKey(command: Command, index: number, parentId?: string): string {
    const prefix = parentId ? `${parentId}-${command.id}` : command.id;
    return command.id === 'editingToolbar-Divider-Line' ? `${prefix}-${index}` : prefix;
  }
  constructor(app: App, plugin: editingToolbarPlugin) {
    super(app, plugin);
    this.plugin = plugin;
    // 初始化 currentEditingConfig
    this.currentEditingConfig = this.plugin.settings.positionStyle;

    const handleNewCommand = () => {
      selfDestruct(this.plugin);
      editingToolbarPopover(app, this.plugin);
      // 只有设置页真正打开时才重建 UI。插件启动阶段也会注册这个监听器，
      // 无条件 display() 会在 Obsidian 1.15.x 的启动揭示窗口里重建设置页，
      // 造成可见的启动布局抖动（issue #376）。
      if (this.containerEl?.isShown()) {
        this.display();
      }
    };
    window.addEventListener("editingToolbar-NewCommand", handleNewCommand);
    this.plugin.register(() => window.removeEventListener("editingToolbar-NewCommand", handleNewCommand));
  }

  /**
   * Obsidian 1.13+ renders this custom UI through a declarative definition.
   * display() remains as the fallback for older app versions.
   */
  getSettingDefinitions() {
    this.commandSettingsPageDefinition = {
      type: 'page',
      name: t('Toolbar Commands'),
      items: this.createDeclarativeCommandPageDefinitions(),
    };
    // Kept so the colour palettes of the live toolbar can jump straight to the
    // page that holds the custom colour presets.
    this.generalSettingsPageDefinition = {
      type: 'page',
      name: t('General'),
      aliases: [t('Basic Settings'), t('Toolbar Enablement')],
      items: this.createDeclarativeGeneralPageDefinitions(),
    };
    this.aiSettingsPageDefinition = this.createDeclarativeCustomContentPage(
      t('AI'),
      [t('Artificial Intelligence'), t('Models'), t('Completion')],
      (container) => this.displayAISettings(container),
    );

    const pages = [
        this.generalSettingsPageDefinition,
        {
          type: 'page',
          name: t('Appearance'),
          aliases: [t('Toolbar Appearance'), t('Colors'), t('Icon Size')],
          items: this.createDeclarativeAppearancePageDefinitions(),
        },
        this.createDeclarativeCustomContentPage(
          t('Custom Commands'),
          [t('Format Commands'), t('Regex Commands')],
          (container) => this.displayCustomCommandSettings(container),
        ),
        this.commandSettingsPageDefinition,
        this.aiSettingsPageDefinition,
        this.createDeclarativeCustomContentPage(
          t('Import/Export'),
          [t('Import Configuration'), t('Export Configuration'), t('Backup')],
          (container) => this.displayImportExportSettings(container),
        ),
    ];

    const definitions: DeclarativeSettingsNode[] = [{
      name: t('Editing Toolbar'),
      aliases: SETTING_TABS.map((tab) => tab.name),
      render: (setting: Setting) => {
        setting.settingEl.empty();
        setting.settingEl.addClass('editing-toolbar-settings-root');
        setting.settingEl.setCssStyles({ display: 'block' });
        // Keep the shell's own row padding: the 1.13+ settings render rows as
        // padded cards, and with the padding removed the title sat flush against
        // the top edge (issue #373).
        this.createHeader(setting.settingEl);
      },
    }, {
      type: 'group',
      cls: 'editing-toolbar-page-navigation',
      items: pages,
    }];
    this.normalizeDefinitionRenders(definitions);
    return definitions;
  }

  /**
   * Obsidian 1.13 声明式渲染器把 render() 的返回值当作页面切换时的清理函数调用。
   * 表达式形式的回调（如 render: (setting) => setting.addDropdown(...)）会返回
   * Setting 组件这类"真值但非函数"的对象，导致核心在 openPage 清理阶段抛出
   * "TypeError: t is not a function"，且页面永远无法切换。这里统一规范化：
   * 只有返回函数（真正的清理函数，如 pickr 的销毁回调）才保留。
   */
  private normalizeDefinitionRenders(nodes: DeclarativeSettingsNode[]): void {
    for (const node of nodes) {
      if (typeof node.render === "function") {
        const original = node.render;
        node.render = (setting: Setting) => {
          const result = original(setting);
          return typeof result === "function" ? result : undefined;
        };
      }
      if (Array.isArray(node.items)) this.normalizeDefinitionRenders(node.items);
    }
  }

  /**
   * Re-render through the 1.13 settings API when available. Calling display()
   * directly would bypass the declarative renderer and detach the drag targets.
   */
  private refreshSettings(): void {
    const tab = this as unknown as { update?: () => void };
    if (typeof tab.update === 'function') {
      tab.update();
      return;
    }

    this.display();
  }

  private createDeclarativeCustomContentPage(
    name: string,
    aliases: string[],
    renderContent: (container: HTMLElement) => void,
  ): DeclarativeSettingsNode {
    return {
      type: 'page',
      name,
      aliases,
      items: [{
        name,
        aliases,
        render: (setting: Setting) => {
          setting.settingEl.empty();
          setting.settingEl.addClass('editing-toolbar-declarative-content');
          setting.settingEl.setCssStyles({ display: 'block' });
          setting.settingEl.setCssStyles({ padding: '0' });
          renderContent(setting.settingEl);
          return () => this.destroySettingsResources();
        },
      }],
    };
  }

  private createDeclarativeGeneralPageDefinitions(): DeclarativeSettingsNode[] {
    return [
      {
        name: t('Editing Toolbar Append Method'),
        aliases: [t('Append Method'), t('Regeneration')],
        desc: t('Choose where Editing Toolbar will append upon regeneration.'),
        render: (setting: Setting) => setting.addDropdown((dropdown) => {
          dropdown.addOptions(Object.fromEntries(APPEND_METHODS.map((method) => [method, t(method)])));
          dropdown.setValue(this.plugin.settings.appendMethod).onChange(async (value) => {
            this.plugin.settings.appendMethod = value;
            await this.plugin.saveSettings();
          });
        }),
      },
      {
        name: t('Enable Multiple Configurations'),
        aliases: [t('Multiple Configurations'), t('Command Configurations')],
        desc: t('Enable different command configurations for each position style (following, top, fixed).'),
        render: (setting: Setting) => setting.addToggle((toggle) => toggle
          .setValue(this.plugin.settings.enableMultipleConfig || false)
          .onChange(async (value) => {
            this.plugin.settings.enableMultipleConfig = value;
            this.plugin.onPositionStyleChange(this.plugin.positionStyle);
            await this.plugin.saveSettings();
            this.refreshSettings();
          })),
      },
      {
        name: t('Top Toolbar'),
        aliases: [t('Enable Top Toolbar')],
        desc: t('Enable the toolbar positioned at the top.'),
        render: (setting: Setting) => this.renderDeclarativeToolbarToggle(setting, 'top'),
      },
      {
        name: t('Following Toolbar'),
        aliases: [t('Enable Following Toolbar'), t('Selection Toolbar')],
        desc: t('Enable the toolbar that appears upon text selection.'),
        render: (setting: Setting) => this.renderDeclarativeToolbarToggle(setting, 'following'),
      },
      {
        name: t('Fixed Toolbar'),
        aliases: [t('Enable Fixed Toolbar'), t('Floating Toolbar')],
        desc: t('Enable the toolbar whose position may be fixed where you please.'),
        render: (setting: Setting) => this.renderDeclarativeToolbarToggle(setting, 'fixed'),
      },
      {
        name: t('Mobile Enabled or Not'),
        aliases: [t('Mobile Toolbar'), t('Enable on Mobile')],
        desc: t('Whether to enable on mobile devices with device width less than 768px.'),
        render: (setting: Setting) => setting.addToggle((toggle) => toggle
          .setValue(this.plugin.settings.isLoadOnMobile ?? false)
          .onChange(async (value) => {
            this.plugin.settings.isLoadOnMobile = value;
            await this.plugin.saveSettings();
            this.triggerRefresh();
            this.refreshSettings();
          })),
      },
      {
        name: t('🎨 Set Custom Background'),
        aliases: [t('Custom Background'), t('Background Color Presets')],
        desc: t('Click on the picker to adjust the color'),
        render: (setting: Setting) => {
          setting.setClass('custom_bg');
          return this.addCustomPalettePickers(
            setting,
            'custom_bg',
            ['#FFB78B8C', '#CDF4698C', '#A0CCF68C', '#F0A7D88C', '#ADEFEF8C'],
            'background-color',
          );
        },
      },
      {
        name: t('🖌️ Set Custom Font Color'),
        aliases: [t('Custom Font Color'), t('Font Color Presets')],
        desc: t('Click on the picker to adjust the color'),
        render: (setting: Setting) => {
          setting.setClass('custom_font');
          return this.addCustomPalettePickers(
            setting,
            'custom_fc',
            ['#D83931', '#DE7802', '#245BDB', '#6425D0', '#646A73'],
            'color',
          );
        },
      },
    ];
  }

  private renderDeclarativeToolbarToggle(
    setting: Setting,
    style: 'top' | 'following' | 'fixed',
  ): void {
    const settings = this.plugin.settings;
    const enabledByStyle = {
      top: settings.enableTopToolbar,
      following: settings.enableFollowingToolbar,
      fixed: settings.enableFixedToolbar,
    };

    setting.addToggle((toggle) => toggle
      .setValue(enabledByStyle[style] || false)
      .onChange(async (value) => {
        if (style === 'top') settings.enableTopToolbar = value;
        if (style === 'following') settings.enableFollowingToolbar = value;
        if (style === 'fixed') settings.enableFixedToolbar = value;

        const previousStyle = this.plugin.positionStyle;
        const nextStyle = value
          ? style
          : previousStyle === style
            ? (['top', 'following', 'fixed'] as const).find((candidate) => {
              if (candidate === 'top') return settings.enableTopToolbar;
              if (candidate === 'following') return settings.enableFollowingToolbar;
              return settings.enableFixedToolbar;
            }) ?? null
            : null;

        if (nextStyle && nextStyle !== previousStyle) {
          this.plugin.onPositionStyleChange(nextStyle);
        }
        await this.plugin.saveSettings();
        this.plugin.handleeditingToolbar();
        this.refreshSettings();
      }));
  }

  private createDeclarativeAppearancePageDefinitions(): DeclarativeSettingsNode[] {
    const editingStyle: ToolbarStyleKey =
      (this.plugin.appearanceEditStyle) ||
      (this.plugin.settings.positionStyle as ToolbarStyleKey) || 'top';

    const definitions: DeclarativeSettingsNode[] = [{
      name: t('Toolbar Settings'),
      aliases: [t('Appearance Style'), t('Position Style')],
      desc: t("Choose which toolbar style's appearance you want to edit."),
      render: (setting: Setting) => setting.addDropdown((dropdown) => {
        dropdown.addOptions(Object.fromEntries(POSITION_STYLES.map((position) => [position, t(position)])));
        dropdown.setValue(editingStyle).onChange(async (value) => {
          this.plugin.appearanceEditStyle = value as ToolbarStyleKey;
          this.plugin.settings.positionStyle = value;
          await this.plugin.saveSettings();
          this.refreshSettings();
        });
      }),
    }];

    if (editingStyle === 'top') {
      definitions.push({
        name: t('Editing Toolbar Auto-hide'),
        aliases: [t('Auto-hide'), t('Hide Toolbar')],
        desc: t('The toolbar is displayed when the mouse moves over it, otherwise it is automatically hidden'),
        render: (setting: Setting) => setting.addToggle((toggle) => toggle.setValue(this.plugin.settings.autohide)
          .onChange(async (value) => {
            this.plugin.settings.autohide = value;
            await this.plugin.saveSettings();
            this.triggerRefresh();
          })),
      }, {
        name: t('Editing Toolbar Centred Display'),
        aliases: [t('Centered Toolbar'), t('Full-width Toolbar')],
        desc: t('Whether the toolbar is centred or full-width, the default is full-width.'),
        render: (setting: Setting) => setting.addToggle((toggle) => toggle.setValue(this.plugin.settings.Iscentered)
          .onChange(async (value) => {
            this.plugin.settings.Iscentered = value;
            await this.plugin.saveSettings();
            this.triggerRefresh();
          })),
      });
    }

    if (editingStyle === 'fixed') {
      definitions.push({
        name: t('Editing Toolbar Columns'),
        aliases: [t('Toolbar Columns'), t('Columns per Row')],
        desc: t('Choose the number of columns per row to display on Editing Toolbar.'),
        render: (setting: Setting) => setting.addSlider((slider) => slider
          .setLimits(1, 32, 1)
          .setValue(this.plugin.settings.cMenuNumRows)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.cMenuNumRows = value;
            await this.plugin.saveSettings();
            this.triggerRefresh();
          })),
      }, {
        name: t('Fixed Position Offset'),
        aliases: [t('Toolbar Offset'), t('Fixed Toolbar Position')],
        desc: t('Choose the offset of the Editing Toolbar in the fixed position.'),
        render: (setting: Setting) => setting.addButton((button) => button
          .setButtonText(t('Settings'))
          .onClick(() => new openSlider(this.app, this.plugin).open())),
      });
    }

    if (editingStyle === 'following') {
      definitions.push({
        name: t('Hide after clicking button'),
        aliases: [t('Auto-hide'), t('Hide Toolbar')],
        desc: t('Automatically hide the following toolbar after clicking a toolbar button.'),
        render: (setting: Setting) => setting.addToggle((toggle) => toggle.setValue(this.plugin.settings.hideAfterClick)
          .onChange(async (value) => {
            this.plugin.settings.hideAfterClick = value;
            await this.plugin.saveSettings();
          })),
      });
    }

    definitions.push(
      this.createDeclarativeAppearanceColorDefinition('Toolbar Theme', [t('Theme'), t('Preset Theme')], (setting) => {
        const style = (this.plugin.appearanceEditStyle) || editingStyle;
        const bucket = this.getAppearanceBucket(style);
        const options: Record<string, string> = {};
        AESTHETIC_STYLES.forEach((aesthetic) => { options[aesthetic] = aesthetic === 'custom' ? t('Custom Theme') : t(aesthetic); });
        setting.addDropdown((dropdown) => {
          dropdown.addOptions(options);
          const customOption = Array.from(dropdown.selectEl.options).find((option) => option.value === 'custom');
          if (customOption) customOption.disabled = true;
          dropdown.addOption('light', t('┌ Light'));
          dropdown.addOption('dark', t('├ Dark'));
          dropdown.addOption('vibrant', t('├ Vibrant'));
          dropdown.addOption('minimal', t('├ Minimal'));
          dropdown.addOption('elegant', t('└ Elegant'));
          dropdown.setValue(this.resolveToolbarThemeOption(bucket));
          dropdown.onChange(async (value) => {
            const current = this.getAppearanceBucket(style);
            const preset = TOOLBAR_COLOR_PRESETS[value];
            if (preset) {
              current.aestheticStyle = 'custom';
              [current.toolbarBackgroundColor, current.toolbarIconColor, current.toolbarIconSize] = preset;
              document.documentElement.style.setProperty('--editing-toolbar-background-color', preset[0]);
              document.documentElement.style.setProperty('--editing-toolbar-icon-color', preset[1]);
              document.documentElement.style.setProperty('--toolbar-icon-size', `${preset[2]}px`);
            } else {
              // default / tiny / glass：颜色由 CSS 类决定，清掉自定义色覆盖，
              // 否则预览与取色器一直停留在上一次的自定义颜色
              current.aestheticStyle = value;
              delete current.toolbarBackgroundColor;
              delete current.toolbarIconColor;
              current.toolbarIconSize = 18;
              document.documentElement.style.removeProperty('--editing-toolbar-background-color');
              document.documentElement.style.removeProperty('--editing-toolbar-icon-color');
              document.documentElement.style.setProperty('--toolbar-icon-size', '18px');
            }
            this.plugin.toolbarIconSize = current.toolbarIconSize ?? 18;
            await this.plugin.saveSettings();
            this.refreshSettings();
            this.triggerRefresh();
          });
        });
      }),
      this.createDeclarativeAppearanceColorDefinition('Toolbar Background Color', [t('Background Color'), t('Toolbar Background')], (setting) => {
        const style = (this.plugin.appearanceEditStyle) || editingStyle;
        return this.addAppearancePicker(setting, style, 'toolbarBackgroundColor', true);
      }),
      this.createDeclarativeAppearanceColorDefinition('Toolbar Icon Color', [t('Icon Color'), t('Toolbar Icons')], (setting) => {
        const style = (this.plugin.appearanceEditStyle) || editingStyle;
        return this.addAppearancePicker(setting, style, 'toolbarIconColor', false);
      }),
      {
        name: t('Toolbar Icon Size'),
        aliases: [t('Icon Size'), t('Toolbar Size')],
        desc: t('Set the size of the toolbar icon (px); default: 18px'),
        render: (setting: Setting) => setting.addSlider((slider) => slider
          .setLimits(12, 32, 1)
          .setValue(this.getAppearanceBucket(editingStyle).toolbarIconSize ?? this.plugin.settings.toolbarIconSize)
          .setDynamicTooltip()
          .onChange(async (value) => {
            const style = (this.plugin.appearanceEditStyle) || editingStyle;
            const bucket = this.getAppearanceBucket(style);
            bucket.toolbarIconSize = value;
            bucket.aestheticStyle = 'custom';
            if (this.plugin.positionStyle === style) {
              this.plugin.toolbarIconSize = value;
              document.documentElement.style.setProperty('--toolbar-icon-size', `${value}px`);
            }
            await this.plugin.saveSettings();
            this.triggerRefresh();
            this.refreshSettings();
          })),
      },
      {
        name: t('Toolbar Preview'),
        aliases: [t('Preview'), t('Toolbar Appearance Preview')],
        render: (setting: Setting) => {
          setting.settingEl.empty();
          setting.settingEl.addClass('editing-toolbar-declarative-content');
          setting.settingEl.setCssStyles({ display: 'block' });
          this.createToolbarPreview(setting.settingEl, editingStyle);
        },
      },
    );
    return definitions;
  }

  private createDeclarativeAppearanceColorDefinition(
    name: string,
    aliases: string[],
    render: (setting: Setting) => void | (() => void),
  ): DeclarativeSettingsNode {
    return { name: t(name), aliases, render };
  }

  private addAppearancePicker(
    setting: Setting,
    style: ToolbarStyleKey,
    settingKey: 'toolbarBackgroundColor' | 'toolbarIconColor',
    opacity: boolean,
  ): () => void {
    const pickerContainer = setting.controlEl.createDiv({ cls: 'pickr-container' });
    const pickerEl = pickerContainer.createDiv({ cls: 'picker' });
    const bucket = this.getAppearanceBucket(style);
    const pickr = this.createSettingsPickr({
      isView: false,
      el: pickerEl,
      containerEl: pickerContainer,
      swatches: opacity
        ? ['#F5F8FA', '#F4F1E8', '#2D3033', '#1A2F28', '#2A1D3B']
        : ['#4A5568', '#D4AF37', '#2D3033', '#6D5846', '#4C2A55'],
      opacity,
      defaultColor: bucket[settingKey] ?? this.plugin.settings[settingKey],
    });
    this.setupPickrEvents(pickr, settingKey, opacity ? 'background-color' : 'icon-color');
    this.ensurePickrDismissListeners();
    this.pickrs.push(pickr);
    return () => {
      pickr.destroyAndRemove();
      this.pickrs.remove(pickr);
    };
  }

  private createCustomToolbarColorSettings(containerEl: HTMLElement): void {
    const paintbrushContainer = containerEl.createDiv('custom-paintbrush-container');
    paintbrushContainer.setCssStyles({ padding: '16px' });
    paintbrushContainer.setCssStyles({ borderRadius: '8px' });
    paintbrushContainer.setCssStyles({ backgroundColor: 'var(--background-secondary)' });
    paintbrushContainer.setCssStyles({ marginBottom: '20px' });

    new Setting(paintbrushContainer)
      .setName(t('🎨 Set Custom Background'))
      .setDesc(t('Click on the picker to adjust the color'))
      .setClass('custom_bg')
      .then((setting) => this.addCustomPalettePickers(
        setting,
        'custom_bg',
        ['#FFB78B8C', '#CDF4698C', '#A0CCF68C', '#F0A7D88C', '#ADEFEF8C'],
        'background-color',
      ));

    new Setting(paintbrushContainer)
      .setName(t('🖌️ Set Custom Font Color'))
      .setDesc(t('Click on the picker to adjust the color'))
      .setClass('custom_font')
      .then((setting) => this.addCustomPalettePickers(
        setting,
        'custom_fc',
        ['#D83931', '#DE7802', '#245BDB', '#6425D0', '#646A73'],
        'color',
      ));
  }

  private createSettingsPickr(opts: Parameters<typeof getPickrSettings>[0]): Pickr {
    const pickr = Pickr.create(getPickrSettings(opts));
    this.guardPickrInstance(pickr);
    const internals = pickr as unknown as {
      _initializingActive?: boolean;
      _setupAnimationFrame?: number;
      _rePositioningPicker?: () => void;
      _emit?: (event: string, ...args: unknown[]) => void;
    };

    if (internals._initializingActive) {
      // Pickr finishes its initialisation inside a requestAnimationFrame and
      // suppresses every save/change event until that frame arrives. Since
      // Obsidian 1.13 the settings can render in their own window, and a window
      // that is occluded or not being rendered never produces that frame - the
      // swatch then stays colourless and choosing a colour saves nothing.
      // Finish the initialisation here instead of waiting for a frame.
      const ownerWindow =
        (pickr.getRoot() as { button?: HTMLElement } | null)?.button?.ownerDocument?.defaultView ?? window;

      if (typeof internals._setupAnimationFrame === 'number') {
        // pickr 的打包产物里是裸 requestAnimationFrame，回调固定排在插件所在的
        // 主 window 上；设置页渲染在独立窗口时 ownerWindow 与其不一致，
        // 只取消 ownerWindow 会留下残留回调，每帧重放初始化
        // （重发未改色的 save → 无限重渲染；实例销毁后则每帧空引用报错）
        window.cancelAnimationFrame(internals._setupAnimationFrame);
        if (ownerWindow !== window) {
          ownerWindow.cancelAnimationFrame(internals._setupAnimationFrame);
        }
        internals._setupAnimationFrame = undefined;
      }

      pickr.setColor(opts.defaultColor);
      internals._rePositioningPicker?.();
      internals._initializingActive = false;
      internals._emit?.('init');
    }

    return pickr;
  }

  /**
   * pickr 被销毁（destroyAndRemove 会把实例字段全部置 null）后，残留的动画帧
   * 回调仍会调用 setColor/setHSVA/_updateOutput 并解引用 this._root，每个渲染帧
   * 抛一次 "Cannot read properties of null (reading 'interaction')"。
   * 这里把依赖 DOM 的实例方法包一层，_root 为空时一律 no-op，同时让
   * destroy/destroyAndRemove 幂等。
   */
  private guardPickrInstance(pickr: Pickr): void {
    const target = pickr as unknown as Record<string, unknown>;
    const guardedMethods = [
      '_updateOutput', 'setHSVA', 'setColor', 'applyColor', 'setColorRepresentation',
      '_clearColor', '_rePositioningPicker', '_emit', 'addSwatch',
      'hide', 'show', 'disable', 'enable', 'destroy', 'destroyAndRemove',
    ];
    for (const name of guardedMethods) {
      const original = target[name];
      if (typeof original !== 'function') continue;
      target[name] = function guardWrapper(this: { _root?: unknown }, ...args: unknown[]) {
        if (this._root == null) return undefined;
        return (original as (...a: unknown[]) => unknown).apply(this, args);
      };
    }

    const originalIsOpen = target.isOpen;
    if (typeof originalIsOpen === 'function') {
      target.isOpen = function isOpenGuard(this: { _root?: unknown }) {
        if (this._root == null) return false;
        return Boolean((originalIsOpen as () => unknown).call(this));
      };
    }
  }

  private addCustomPalettePickers(
    setting: Setting,
    settingPrefix: 'custom_bg' | 'custom_fc',
    swatches: string[],
    cssProperty: string,
  ): () => void {
    const pickerContainer = setting.controlEl.createDiv({ cls: 'pickr-container' });
    const pickers: Pickr[] = [];
    for (let i = 0; i < 5; i++) {
      const pickerEl = pickerContainer.createDiv({ cls: 'picker' });
      const pickr = this.createSettingsPickr({
        isView: false,
        el: pickerEl,
        containerEl: pickerContainer,
        swatches,
        opacity: true,
        defaultColor: (this.plugin.settings as unknown as Record<string, string>)[`${settingPrefix}${i + 1}`] || '#000000',
      });
      this.setupPickrEvents(pickr, `${settingPrefix}${i + 1}`, cssProperty);
      this.ensurePickrDismissListeners();
      this.pickrs.push(pickr);
      pickers.push(pickr);
    }
    return () => {
      pickers.forEach((pickr) => {
        pickr.destroyAndRemove();
        this.pickrs.remove(pickr);
      });
    };
  }

  private async refreshCustomOllamaModels(): Promise<void> {
    const baseUrl = this.plugin.settings.ai.customModel.baseUrl.trim();

    try {
      const models = await this.plugin.aiManager.listCustomOllamaModels();
      this.cachedCustomOllamaModels = models;
      this.cachedCustomOllamaModelsBaseUrl = baseUrl;
      this.cachedCustomOllamaModelsError = '';

      if (models.length === 0) {
        new Notice(t('No Ollama models found at this endpoint.'));
      }
    } catch (error) {
      this.cachedCustomOllamaModels = [];
      this.cachedCustomOllamaModelsBaseUrl = baseUrl;
      this.cachedCustomOllamaModelsError = getAIErrorMessage(error);
      new Notice(`${t('Failed to load Ollama models:')} ${this.cachedCustomOllamaModelsError}`);
    }

    this.refreshSettings();
  }

  private async refreshCustomOpenAIModels(): Promise<void> {
    const baseUrl = this.plugin.settings.ai.customModel.baseUrl.trim();

    try {
      const models = await this.plugin.aiManager.listCustomOpenAIModels();
      this.cachedCustomOpenAIModels = models;
      this.cachedCustomOpenAIModelsBaseUrl = baseUrl;
      this.cachedCustomOpenAIModelsError = '';

      if (models.length === 0) {
        new Notice(t('No models found at this endpoint.'));
      }
    } catch (error) {
      this.cachedCustomOpenAIModels = [];
      this.cachedCustomOpenAIModelsBaseUrl = baseUrl;
      this.cachedCustomOpenAIModelsError = getAIErrorMessage(error);
      new Notice(`${t('Failed to load models:')} ${this.cachedCustomOpenAIModelsError}`);
    }

    this.refreshSettings();
  }

  private updateUrlValidationNote(container: HTMLElement, baseUrl: string, apiFormat: string): void {
    // Remove previous validation note
    const existingNote = container.querySelector('.editing-toolbar-url-warning');
    if (existingNote) existingNote.remove();

    const apiFormatToCheck = apiFormat || this.plugin.settings.ai.customModel.apiFormat || 'openai-compatible';
    const warnings = AIUrlHelper.getBaseUrlWarnings(baseUrl, apiFormatToCheck);
    if (warnings.length === 0) return;

    warnings.forEach(({ message }) => {
      const noteEl = container.createDiv({ cls: 'editing-toolbar-url-warning editing-toolbar-ai-note' });
      noteEl.setCssStyles({ color: 'var(--text-warning)' });
      noteEl.setCssStyles({ borderLeft: '3px solid var(--color-orange)' });
      noteEl.setCssStyles({ paddingLeft: '8px' });
      noteEl.setCssStyles({ marginTop: '6px' });
      noteEl.setCssStyles({ fontSize: '12px' });
      noteEl.setText(message);
    });
  }

  display(): void {
    const tab = this as unknown as { update?: () => void };
    if (typeof tab.update === 'function') {
      tab.update();
      return;
    }

    this.renderSettings(this.containerEl, false);
  }

  private renderSettings(containerEl: HTMLElement, useDeclarativeCommandList: boolean): void {
    this.destroySettingsResources();
    containerEl.empty();
    // 保持现有的头部代码
    this.createHeader(containerEl);

    // 创建标签页容器
    const tabContainer = containerEl.createDiv({
      cls: 'editing-toolbar-tabs'
    });

    // 创建标签页按钮
    const visibleTabs = SETTING_TABS;

    visibleTabs.forEach(tab => {
      const tabButton = tabContainer.createDiv({
        cls: `editing-toolbar-tab ${this.activeTab === tab.id ? 'active' : ''}`
      });
      setIcon(tabButton, tab.icon);
      tabButton.createSpan({ text: tab.name });

      tabButton.addEventListener('click', () => {
        if (tab.id === 'commands' && useDeclarativeCommandList) {
          this.openDeclarativeCommandSettingsPage();
          return;
        }

        this.activeTab = tab.id;
        this.display();
      });
    });
    // 创建设置内容容器
    const contentContainer = containerEl.createDiv({
      cls: 'editing-toolbar-content'
    });
    // 根据当前激活的标签页显示对应设置
    switch (this.activeTab) {
      case 'general':
        this.displayGeneralSettings(contentContainer);
        break;
      case 'appearance':
        this.displayAppearanceSettings(contentContainer);
        break;
      case 'customcommands':
        this.displayCustomCommandSettings(contentContainer);
        break;
      case 'commands':
        this.displayCommandSettings(contentContainer, useDeclarativeCommandList);
        break;
      case 'ai':
        this.displayAISettings(contentContainer);
        break;
      case 'importexport':
        this.displayImportExportSettings(contentContainer);
        break;
    }
  }
  // 创建删除按钮
  private createDeleteButton(
    button: ButtonComponent,
    deleteAction: () => Promise<void>,
    tooltip: string = t('Delete')
  ) {
    let isConfirming = false;
    let confirmTimeout: number;

    button
      .setIcon('editingToolbarDelete')
      .setTooltip(tooltip)
      .onClick(async () => {
        if (isConfirming) {
          // 清除确认状态和超时
          window.clearTimeout(confirmTimeout);
          button
            .setIcon('editingToolbarDelete')
            .setTooltip(tooltip);
          button.buttonEl.removeClass('mod-warning');
          isConfirming = false;

          // 执行删除操作
          await deleteAction();
        } else {
          // 进入确认状态
          isConfirming = true;
          button
            .setTooltip(t('Confirm Delete?'))
            .setButtonText(t('Confirm Delete?'));
          button.buttonEl.addClass('mod-warning');

          // 5秒后重置按钮状态
          confirmTimeout = window.setTimeout(() => {
            button
              .setIcon('editingToolbarDelete')
              .setTooltip(tooltip);
            button.buttonEl.removeClass('mod-warning');
            isConfirming = false;
          }, 3500);
        }
      });
  }
  // 拆分设置项到不同方法
  private displayGeneralSettings(containerEl: HTMLElement): void {
    const generalSettingContainer = containerEl.createDiv('generalSetting-container');
    generalSettingContainer.setCssStyles({ padding: '16px' });
    generalSettingContainer.setCssStyles({ borderRadius: '8px' });
    generalSettingContainer.setCssStyles({ backgroundColor: 'var(--background-secondary)' });
    generalSettingContainer.setCssStyles({ marginBottom: '20px' });
    new Setting(generalSettingContainer)
      .setName(t('Editing Toolbar Append Method'))
      .setDesc(t('Choose where Editing Toolbar will append upon regeneration.'))
      .addDropdown((dropdown) => {
        const methods: Record<string, string> = {};
        APPEND_METHODS.map((method) => (methods[method] = t(method)));
        dropdown.addOptions(methods);
        dropdown
          .setValue(this.plugin.settings.appendMethod)
          .onChange((appendMethod) => {
            this.plugin.settings.appendMethod = appendMethod;
            void this.plugin.saveSettings();
          });
      });
    // 添加多配置切换选项
    new Setting(generalSettingContainer)
      .setName(t('Enable Multiple Configurations'))
      .setDesc(t('Enable different command configurations for each position style (following, top, fixed).'))
      .addToggle(toggle => toggle
        .setValue(this.plugin.settings.enableMultipleConfig || false)
        .onChange(async (value) => {
          this.plugin.settings.enableMultipleConfig = value;
          //只初始化当前配置
          this.plugin.onPositionStyleChange(this.plugin.positionStyle);

          await this.plugin.saveSettings();
          this.display();
        })
      );
// Top toolbar toggle
    new Setting(generalSettingContainer)
      .setName(t('Top Toolbar'))
      .setDesc(t('Enable the toolbar positioned at the top.'))
      .addToggle(toggle => {
        toggle
          .setValue(this.plugin.settings.enableTopToolbar || false)
          .onChange(async (value) => {
            const s = this.plugin.settings;
            const prevStyle = this.plugin.positionStyle;
            // Update only the Top toolbar flag
            s.enableTopToolbar = value;
            let nextStyle: string | null = null;
            if (value) {
              // Turning Top ON: make it the primary style for configuration/appearance.
              nextStyle = 'top';
            } else if (prevStyle === 'top') {
              // Turning Top OFF and it was the primary style → choose another enabled style as primary.
              if (s.enableFollowingToolbar) nextStyle = 'following';
              else if (s.enableFixedToolbar) nextStyle = 'fixed';
              else nextStyle = null; // no other toolbar is enabled
            }
            if (nextStyle && nextStyle !== prevStyle) {
              this.plugin.onPositionStyleChange(nextStyle);
            }
            await this.plugin.saveSettings();
            // Immediately refresh toolbars to reflect this toggle
            this.plugin.handleeditingToolbar();
            this.display();
          });
      });
// Following toolbar toggle
    new Setting(generalSettingContainer)
      .setName(t('Following Toolbar'))
      .setDesc(t('Enable the toolbar that appears upon text selection.'))
      .addToggle(toggle => {
        toggle
          .setValue(this.plugin.settings.enableFollowingToolbar || false)
          .onChange(async (value) => {
            const s = this.plugin.settings;
            const prevStyle = this.plugin.positionStyle;
            // Update only the Following toolbar flag
            s.enableFollowingToolbar = value;
            let nextStyle: string | null = null;
            if (value) {
              // Turning Following ON: make it the primary style for configuration/appearance.
              nextStyle = 'following';
            } else if (prevStyle === 'following') {
              // Turning Following OFF and it was the primary style → choose another enabled style as primary.
              if (s.enableTopToolbar) nextStyle = 'top';
              else if (s.enableFixedToolbar) nextStyle = 'fixed';
              else nextStyle = null;
            }
            if (nextStyle && nextStyle !== prevStyle) {
              this.plugin.onPositionStyleChange(nextStyle);
            }
            await this.plugin.saveSettings();
            this.plugin.handleeditingToolbar();
            this.display();
          });
      });
// Fixed toolbar toggle
    new Setting(generalSettingContainer)
      .setName(t('Fixed Toolbar'))
      .setDesc(t('Enable the toolbar whose position may be fixed where you please.'))
      .addToggle(toggle => {
        toggle
          .setValue(this.plugin.settings.enableFixedToolbar || false)
          .onChange(async (value) => {
            const s = this.plugin.settings;
            const prevStyle = this.plugin.positionStyle;

            // Update only the Fixed toolbar flag
            s.enableFixedToolbar = value;

            let nextStyle: string | null = null;

            if (value) {
              // Turning Fixed ON: make it the primary style for configuration/appearance.
              nextStyle = 'fixed';
            } else if (prevStyle === 'fixed') {
              // Turning Fixed OFF and it was the primary style → choose another enabled style as primary.
              if (s.enableTopToolbar) nextStyle = 'top';
              else if (s.enableFollowingToolbar) nextStyle = 'following';
              else nextStyle = null;
            }
            if (nextStyle && nextStyle !== prevStyle) {
              this.plugin.onPositionStyleChange(nextStyle);
            }
            await this.plugin.saveSettings();
            this.plugin.handleeditingToolbar();
            this.display();
          });
      });
    // Mobile setting
    new Setting(generalSettingContainer)
      .setName(t('Mobile Enabled or Not'))
      .setDesc(t("Whether to enable on mobile devices with device width less than 768px."))
      .addToggle(toggle => toggle.setValue(this.plugin.settings?.isLoadOnMobile ?? false)
        .onChange((value) => {
          this.plugin.settings.isLoadOnMobile = value;
          void this.plugin.saveSettings();
          this.triggerRefresh();
        }));

    this.createCustomToolbarColorSettings(containerEl);

  }
  private displayAppearanceSettings(containerEl: HTMLElement): void {

    const appearanceSettingContainer = containerEl.createDiv('appearanceSetting-container');
    appearanceSettingContainer.setCssStyles({ padding: '16px' });
    appearanceSettingContainer.setCssStyles({ borderRadius: '8px' });
    appearanceSettingContainer.setCssStyles({ backgroundColor: 'var(--background-secondary)' });
    appearanceSettingContainer.setCssStyles({ marginBottom: '20px' });
    // Aesthetic style setting

    // Decide which style we are editing in this tab
    const editingStyle: ToolbarStyleKey =
      (this.plugin.appearanceEditStyle) ||
      (this.plugin.settings.positionStyle as ToolbarStyleKey) ||
      "top";
    this.plugin.appearanceEditStyle = editingStyle;

    // Style picker – only controls which style's settings you edit
    new Setting(appearanceSettingContainer)
      .setName(t('Toolbar Settings'))
      .setDesc(t("Choose which toolbar style's appearance you want to edit."))
      .addDropdown((dropdown) => {
        const positions: Record<string, string> = {};
        POSITION_STYLES.map((position) => (positions[position] = t(position)));
        dropdown
          .addOptions(positions)
          .setValue(editingStyle)
          .onChange(async (value) => {
            const style = value as ToolbarStyleKey;
            this.plugin.appearanceEditStyle = style;     // which style we edit
            this.plugin.settings.positionStyle = style;  // persist choice
            await this.plugin.saveSettings();
            this.display();
          });
      });

    if (editingStyle === "top") {

      new Setting(appearanceSettingContainer)
        .setName(t('Editing Toolbar Auto-hide'))
        .setDesc(
          t('The toolbar is displayed when the mouse moves over it, otherwise it is automatically hidden')
        )
        .addToggle(toggle => toggle.setValue(this.plugin.settings?.autohide)
          .onChange((value) => {
            this.plugin.settings.autohide = value;
            void this.plugin.saveSettings();
            this.triggerRefresh();
          }));

      new Setting(appearanceSettingContainer)
        .setName(t('Editing Toolbar Centred Display'))
        .setDesc(
          t('Whether the toolbar is centred or full-width, the default is full-width.')
        )
        .addToggle(toggle => toggle.setValue(this.plugin.settings?.Iscentered)
          .onChange((value) => {
            this.plugin.settings.Iscentered = value;
            void this.plugin.saveSettings();
            this.triggerRefresh();
          }));
    }
    if (editingStyle === "fixed") {
      new Setting(appearanceSettingContainer)
        .setName(t('Editing Toolbar Columns'))
        .setDesc(
          t('Choose the number of columns per row to display on Editing Toolbar.')
        )
        .addSlider((slider) => {
          slider
            .setLimits(1, 32, 1)
            .setValue(this.plugin.settings.cMenuNumRows)
            .onChange(
              debounce(
                async (value: number) => {
                  this.plugin.settings.cMenuNumRows = value;
                  await this.plugin.saveSettings();
                  this.triggerRefresh();
                },
                100,
                true
              )
            )
            .setDynamicTooltip();
        });
      new Setting(appearanceSettingContainer)
        .setName(t('Fixed Position Offset'))
        .setDesc(t('Choose the offset of the Editing Toolbar in the fixed position.'))
        .addButton(button => button
          .setButtonText(t('Settings'))
          .onClick(() => {
            new openSlider(this.app, this.plugin).open();
          }));
    }
    if (editingStyle === "following") {
      new Setting(appearanceSettingContainer)
        .setName(t('Hide after clicking button'))
        .setDesc(t('Automatically hide the following toolbar after clicking a toolbar button.'))
        .addToggle(toggle => toggle.setValue(this.plugin.settings?.hideAfterClick)
          .onChange((value) => {
            this.plugin.settings.hideAfterClick = value;
            void this.plugin.saveSettings();
          }));
    }
    // Color settings
    this.createColorSettings(containerEl);
  }
  private displayCommandSettings(containerEl: HTMLElement, useDeclarativeCommandList = false): void {
    const commandSettingContainer = containerEl.createDiv('commandSetting-container');
    if (this.plugin.settings.enableMultipleConfig) {
      new Setting(commandSettingContainer)
        .setName(t('Current Configuration'))
        .setDesc(t('Switch between different command configurations.'))
        .addDropdown(dropdown => {
          // 添加基本配置选项
          dropdown.addOption('top', t('Top Style'));
          dropdown.addOption('fixed', t('Fixed Style'));
          dropdown.addOption('following', t('Following Style'));

          // 如果移动端模式开启，添加移动端配置选项
          if (this.plugin.settings.isLoadOnMobile) {
            dropdown.addOption('mobile', t('Mobile Style'));
          }

          // 使用类属性来跟踪当前配置
          dropdown.setValue(this.currentEditingConfig);

          // 监听变更
          dropdown.onChange(async (value) => {
            this.currentEditingConfig = value;
            this.display();
          });
        });
    }
    // 在显示命令配置的地方添加初始化按钮
    if (this.plugin.settings.enableMultipleConfig) {
      // 获取当前编辑的配置类型
      const currentConfigType = this.currentEditingConfig;

      const buttonContainer = commandSettingContainer.createDiv('command-buttons-container');

      // 添加命令导入设置
      const importSetting = new Setting(buttonContainer)
        .setName(t('Import From'))
        .setDesc(t('Copy commands from another style configuration.'));

      // 添加源样式选择下拉菜单
      let selectedSourceStyle = 'Main menu'; // 默认从主菜单导入
      const configSwitcher = new Setting(buttonContainer)

      configSwitcher.addDropdown(dropdown => {
        // 添加所有可用的样式选项，排除当前样式
        dropdown.addOption('Main menu', 'Main Menu Commands');

        if (currentConfigType !== 'following' && this.plugin.settings.followingCommands) {
          dropdown.addOption('following', t('Following Style'));
        }

        if (currentConfigType !== 'top' && this.plugin.settings.topCommands) {
          dropdown.addOption('top', t('Top Style'));
        }

        if (currentConfigType !== 'fixed' && this.plugin.settings.fixedCommands) {
          dropdown.addOption('fixed', t('Fixed Style'));
        }

        if (currentConfigType !== 'mobile' && this.plugin.settings.mobileCommands) {
          dropdown.addOption('mobile', t('Mobile Style'));
        }

        dropdown.setValue(selectedSourceStyle)
          .onChange(value => {
            selectedSourceStyle = value;
          });
      });
      configSwitcher.addExtraButton(button => button
        .setIcon('arrow-right')
      );
      // 添加导入按钮
      configSwitcher.addButton(button => button
        .setButtonText(this.currentEditingConfig + ' ' + t('Import'))
        .setTooltip(t('Copy commands from selected style.'))
        .onClick(async () => {
          // 获取源样式的命令数组
          const sourceCommands = this.getCommandsArrayByType(selectedSourceStyle);

          if (!sourceCommands || sourceCommands.length === 0) {
            new Notice('The selected style has no commands to import.');
            return;
          }

          // 确认对话框
          const confirmMessage =
            'Import commands from' + ' ' + `"${selectedSourceStyle}"` + ' to ' + `"${this.currentEditingConfig}" ` + t(`configuration`) + '?'
            ;
          ConfirmModal.show(this.app, {
            message: confirmMessage,
            onConfirm: async () => {
              // 根据当前配置类型导入命令
              switch (currentConfigType) {
              case 'Main menu':
                this.plugin.settings.menuCommands = [...sourceCommands];
                break;
              case 'following':
                this.plugin.settings.followingCommands = [...sourceCommands];
                break;
              case 'top':
                this.plugin.settings.topCommands = [...sourceCommands];
                break;
              case 'fixed':
                this.plugin.settings.fixedCommands = [...sourceCommands];
                break;
              case 'mobile':
                this.plugin.settings.mobileCommands = [...sourceCommands];
                break;
            }
            await this.plugin.saveSettings();
            new Notice('Commands imported successfully from' + ' ' + `"${selectedSourceStyle}"` + ' to ' + `"${this.currentEditingConfig}" ` + t(`configuration`));
            this.display();
          }
      }) 
        })
      );
      // 添加清除按钮（如果当前配置有命令）
      importSetting.addButton(button => button
        .setButtonText(t('Clear') + ' ' + `${this.currentEditingConfig}`)
        .setTooltip(t('Remove all commands from this configuration.'))
        .setWarning()
        .onClick(async () => {
          // 添加确认对话框
          ConfirmModal.show(this.app, {
            message: t('Are you sure you want to clear all commands under the current style?'),
            onConfirm: async () => {
              // 根据当前配置类型清空命令
              switch (currentConfigType) {
                case 'following':
                this.plugin.settings.followingCommands = [];
                break;
              case 'top':
                this.plugin.settings.topCommands = [];
                break;
              case 'fixed':
                this.plugin.settings.fixedCommands = [];
                break;
              case 'mobile':
                this.plugin.settings.mobileCommands = [];
                break;
            }
            await this.plugin.saveSettings();
            new Notice('All commands have been removed.');
            this.display();
          }
          })
        })
      );
    } else {
      const buttonContainer = commandSettingContainer.createDiv('command-buttons-container');

      const clearButton = buttonContainer.createEl('button', {
        text: t('One-click Clear'),
        cls: 'mod-warning' // Obsidian 的警告样式类
      });
      clearButton.addEventListener('click', async () => {  // eslint-disable-line @typescript-eslint/no-misused-promises -- intentional
        ConfirmModal.show(this.app, {
          message: t('Are you sure you want to clear all commands under the current style?'),
          onConfirm: async () => {
            this.plugin.settings.menuCommands = [];
            await this.plugin.saveSettings();
            new Notice(t('All commands have been removed.'));
            this.display();
          }
        })
      });
    }
    const commandListContainer = commandSettingContainer.createDiv('command-lists-container');
    commandListContainer.addClass(`${this.currentEditingConfig}`);
    // 添加当前正在编辑的配置提示
    if (this.plugin.settings.enableMultipleConfig) {
      commandListContainer.createDiv({
        cls: `position-style-info ${this.currentEditingConfig}`,
        text: t(`Currently editing commands for`) + ` "${this.currentEditingConfig} Style" ` + t(`configuration`)
      });
    }
    new Setting(commandListContainer)
      .setName(t('Editing Toolbar Commands'))
      .setDesc(t("Add a command onto Editing Toolbar from Obsidian's commands library. To reorder the commands, drag and drop the command items. To delete them, use the delete buttom to the right of the command item. Editing Toolbar will not automaticaly refresh after reordering commands. Use the refresh button above."))
      .addButton((addButton) => {
        addButton
          .setIcon("plus")
          .setTooltip(t("Add"))
          .onClick(() => {
            new CommandPicker(this.plugin, this.currentEditingConfig).open();
            this.triggerRefresh();
          });
      });
    if (!useDeclarativeCommandList) {
      this.createCommandList(commandListContainer);
    }
  }

  private openDeclarativePage(pageDefinition: DeclarativeSettingsNode | null): boolean {
    if (!pageDefinition) return false;

    const declarativeTab = this as unknown as {
      getElementForDefinition?: (definition: DeclarativeSettingsNode) => HTMLElement | undefined;
    };
    const pageEl = declarativeTab.getElementForDefinition?.(pageDefinition);
    if (!pageEl) return false;

    pageEl.click();
    return true;
  }

  private openDeclarativeCommandSettingsPage(): void {
    if (this.openSettingsPage('commands', false)) return;

    this.activeTab = 'commands';
    this.display();
  }

  private pageDefinitionFor(pageId: string): DeclarativeSettingsNode | null {
    switch (pageId) {
      case 'general':
        return this.generalSettingsPageDefinition;
      case 'ai':
        return this.aiSettingsPageDefinition;
      case 'commands':
        return this.commandSettingsPageDefinition;
      default:
        return null;
    }
  }

  /**
   * Opens the plugin's settings on the given page. Obsidian 1.13+ renders the
   * pages declaratively, older versions keep the plugin's own tab strip; both
   * are handled here so callers do not have to know which one is in use.
   */
  private openSettingsPage(pageId: string, openTab = true): boolean {
    if (openTab) {
      this.app.setting.open();
      this.app.setting.openTabById('editing-toolbar');
    }

    if (this.openDeclarativePage(this.pageDefinitionFor(pageId))) return true;

    const tabsContainer = (this.containerEl?.ownerDocument ?? document)
      .querySelector<HTMLElement>('.editing-toolbar-tabs');
    const tabIndex = SETTING_TABS.findIndex((tab) => tab.id === pageId);
    const tabButton = (tabIndex >= 0 ? tabsContainer?.children[tabIndex] : undefined) as
      | HTMLElement
      | undefined;
    tabButton?.click();
    return !!tabButton;
  }

  /**
   * Opens the settings page that holds the custom colour presets and highlights
   * the requested row. Used by the "Custom Font Color" / "Custom Backgroud
   * Color" buttons in the toolbar colour palettes.
   */
  revealCustomColorPreset(settingClass: 'custom_bg' | 'custom_font'): void {
    this.app.setting.open();
    this.app.setting.openTabById('editing-toolbar');

    window.setTimeout(() => {
      this.openSettingsPage('general', false);

      window.setTimeout(() => {
        const row = (this.containerEl?.ownerDocument ?? document)
          .querySelector<HTMLElement>(`.setting-item.${settingClass}`);
        if (!row) return;

        row.scrollIntoView?.({ block: 'center' });
        row.addClass('toolbar-cta');
      }, 150);
    }, 200);
  }

  /** Opens the settings on the AI page. Used by the AI prompt panel. */
  revealAISettings(): void {
    this.app.setting.open();
    this.app.setting.openTabById('editing-toolbar');

    window.setTimeout(() => {
      this.openSettingsPage('ai', false);
    }, 200);
  }
  private displayCustomCommandSettings(containerEl: HTMLElement): void {
    containerEl.empty();

    const customCommandsContainer = containerEl.createDiv('custom-commands-container');
    // 添加说明
    customCommandsContainer.createEl('p', {
      text: t('Add, edit or delete custom format commands.')
    });
      // Regex command behavior setting
    new Setting(customCommandsContainer)
      .setName(t('Use current line for regex commands'))
      .setDesc(t('When no text is selected, regex commands will use the current line instead of clipboard content'))
      .addToggle(toggle => toggle.setValue(this.plugin.settings?.useCurrentLineForRegex ?? false)
        .onChange(async (value) => {
          this.plugin.settings.useCurrentLineForRegex = value;
          await this.plugin.saveSettings();
        }));
    // 添加命令列表
    const commandListContainer = customCommandsContainer.createDiv('command-list-container');
    commandListContainer.setCssStyles({ padding: '16px' });
    commandListContainer.setCssStyles({ borderRadius: '8px' });
    commandListContainer.setCssStyles({ backgroundColor: 'var(--background-secondary)' });
    commandListContainer.setCssStyles({ marginBottom: '20px' });
    commandListContainer.setCssStyles({ marginTop: '20px' });
    // 添加新命令按钮容器
    const addButtonContainer = customCommandsContainer.createDiv('add-command-button-container');
    addButtonContainer.setCssStyles({ padding: '16px' });
    addButtonContainer.setCssStyles({ borderRadius: '8px' });
    addButtonContainer.setCssStyles({ backgroundColor: 'var(--background-secondary)' });
    addButtonContainer.setCssStyles({ marginBottom: '20px' });
    addButtonContainer.setCssStyles({ marginTop: '20px' });
    addButtonContainer.setCssStyles({ display: 'flex' });
    addButtonContainer.setCssStyles({ gap: '10px' });
    // 添加普通格式命令按钮
    const addFormatButton = addButtonContainer.createEl('button', {
      text: t('Add Format Command')
    });
    addFormatButton.addClass('mod-cta');
    addFormatButton.addEventListener('click', () => {
      // 打开新命令模态框
      new CustomCommandModal(this.app, this.plugin, null).open();
    });
    // 添加正则表达式命令按钮
    const addRegexButton = addButtonContainer.createEl('button', {
      text: t('Add Regex Command')
    });
    addRegexButton.addClass('mod-cta');
    addRegexButton.addEventListener('click', () => {
      // 打开正则表达式命令模态框
      new RegexCommandModal(this.app, this.plugin, null).open();
    });
    // 显示现有命令
    this.plugin.settings.customCommands.forEach((command, index) => {
      const commandSetting = new Setting(commandListContainer)
        .setName(command.name);
      // 创建描述元素
      const descEl = createFragment();
      // 基本描述
      let desc = `${t('ID')}: ${command.id}`;
      // 根据命令类型添加不同的描述
      if (command.useRegex) {
        desc += `, ${t('Pattern')}: ${command.regexPattern}`;
      } else {
        desc += `, ${t('Prefix')}: ${command.prefix}, ${t('Suffix')}: ${command.suffix}`;
      }
      descEl.createSpan({ text: desc });
      // 添加命令类型标签
      const typeBadge = descEl.createSpan({ cls: 'command-type-badge' });
      if (command.useRegex) {
        typeBadge.addClass('regex');
        typeBadge.setText(t('Regex'));
      } else {
        typeBadge.setText(t('Prefix/Suffix'));
      }
      commandSetting.descEl.appendChild(descEl);
      commandSetting.addButton(button => button
        .setButtonText(t('Add to Toolbar'))
        .setTooltip(t('Add this command to the toolbar.'))
        .setButtonText(t('Add to Toolbar'))
        .setTooltip(t('Add this command to the toolbar.'))
        .onClick(() => {
          if (this.plugin.settings.enableMultipleConfig) {
            // 如果启用了多配置，打开部署模态框
            new DeployCommandModal(this.app, this.plugin, command).open();
          } else {
            // 原有的单配置逻辑
            const isInToolbar = this.plugin.settings.menuCommands.some(
              cmd => cmd.id === `editing-toolbar:${command.id}`
            );
            if (isInToolbar) {
              new Notice(t('This command is already in the toolbar.'));
              return;
            }
            const toolbarCommand = {
              id: `editing-toolbar:${command.id}`,
              name: command.name,
              icon: command.icon || 'obsidian-new'
            };
            this.plugin.settings.menuCommands.push(toolbarCommand);
            void this.plugin.saveSettings().then(() => {
              new Notice(t('Command added to toolbar'));
              dispatchEvent(new Event("editingToolbar-NewCommand"));
              this.plugin.reloadCustomCommands();
            });
          }
        })
      )
        .addExtraButton(button => {
          button
            .setIcon("pencil")
            .setTooltip(t("Edit"))
            .onClick(() => {
              // 根据命令类型打开不同的编辑模态框
              if (command.useRegex) {

                new RegexCommandModal(this.app, this.plugin, index).open();
              } else {
                new CustomCommandModal(this.app, this.plugin, index).open();
              }
            });
        })
        .addButton(button => this.createDeleteButton(button, async () => {
          const customCommandId = `editing-toolbar:${this.plugin.settings.customCommands[index].id}`;
          // 从所有配置中删除该命令
          this.removeCommandFromConfig(this.plugin.settings.menuCommands, customCommandId);

          if (this.plugin.settings.enableMultipleConfig) {
            this.removeCommandFromConfig(this.plugin.settings.followingCommands, customCommandId);
            this.removeCommandFromConfig(this.plugin.settings.topCommands, customCommandId);
            this.removeCommandFromConfig(this.plugin.settings.fixedCommands, customCommandId);

            if (this.plugin.settings.isLoadOnMobile) {
              this.removeCommandFromConfig(this.plugin.settings.mobileCommands, customCommandId);
            }
          }
          this.plugin.settings.customCommands.splice(index, 1);
          await this.plugin.saveSettings();
          this.plugin.reloadCustomCommands();
          this.display();
          new Notice(t('Command Deleted'));
        }))
      // 如果有图标，显示图标
      if (command.icon) {
        try {
          const iconContainer = commandSetting.nameEl.createSpan({
            cls: "editingToolbarSettingsIcon"
          });
          iconContainer.setCssStyles({ marginRight: "8px" });
          checkHtml(command.icon) ? safeSetInnerHTML(iconContainer, command.icon) : setIcon(iconContainer, command.icon)
        } catch (e) {
          console.error("Failed to set icon:", e);
        }
      }
    });
  }
  // 工具方法
  private triggerRefresh(): void {
    window.setTimeout(() => {
      dispatchEvent(new Event("editingToolbar-NewCommand"));
    }, 100);
  }
  private createHeader(containerEl: HTMLElement): void {
    const headerContainer = containerEl.createDiv({
      cls: "editing-toolbar-header"
    });
    // 创建左侧标题容器
    const titleContainer = headerContainer.createDiv({
      cls: "editing-toolbar-title-container"
    });
    new Setting(titleContainer).setName("Obsidian Editing Toolbar: " + this.plugin.manifest.version).setHeading().nameEl.addClass("editing-toolbar-title");
    // 创建右侧信息容器
    const infoContainer = headerContainer.createDiv({
      cls: "editing-toolbar-info"
    });
    // Keep the repair action in the header without creating a full Setting row.
    const fixButton = new ButtonComponent(infoContainer)
      .setIcon("wrench")
      .setTooltip(t("Fix"))
      .onClick(() => {
        new UpdateNoticeModal(this.app, this.plugin).open();
      });
    fixButton.buttonEl.addClass("clickable-icon", "editing-toolbar-fix-button");
  }
  private getAppearanceBucket(style: ToolbarStyleKey): StyleAppearanceSettings {
    const settings = this.plugin.settings;

    if (!settings.appearanceByStyle || typeof settings.appearanceByStyle !== "object") {
      settings.appearanceByStyle = {};
    }
    const store = settings.appearanceByStyle;
    if (!store[style] || typeof store[style] !== "object") {
      store[style] = {};
    }
    return store[style];
  }

  /**
   * 反查主题下拉框应该显示的值。色卡预设（Light/Dark/...）存储时写的是
   * aestheticStyle='custom' + 预设颜色，直接回读会落在被禁用的 "Custom Theme"
   * 上；这里按颜色把选过的预设还原出来，只有颜色对不上任何预设时才显示 custom。
   */
  private resolveToolbarThemeOption(bucket: StyleAppearanceSettings): string {
    const style = bucket.aestheticStyle ?? this.plugin.settings.aestheticStyle ?? "default";
    if (style !== "custom") return style;

    const bg = (bucket.toolbarBackgroundColor ?? this.plugin.settings.toolbarBackgroundColor ?? "").toLowerCase();
    const icon = (bucket.toolbarIconColor ?? this.plugin.settings.toolbarIconColor ?? "").toLowerCase();
    for (const [name, [presetBg, presetIcon]] of Object.entries(TOOLBAR_COLOR_PRESETS)) {
      if (bg === presetBg.toLowerCase() && icon === presetIcon.toLowerCase()) return name;
    }
    return "custom";
  }
  private createColorSettings(containerEl: HTMLElement): void {
    const editingStyle: ToolbarStyleKey =
      (this.plugin.appearanceEditStyle) ||
      (this.plugin.settings.positionStyle as ToolbarStyleKey) ||
      "top";
    const appearanceBucket = this.getAppearanceBucket(editingStyle);
   
   
    const toolbarContainer = containerEl.createDiv('custom-toolbar-container');
    toolbarContainer.setCssStyles({ padding: '16px' });
    toolbarContainer.setCssStyles({ borderRadius: '8px' });
    toolbarContainer.setCssStyles({ backgroundColor: 'var(--background-secondary)' });
    // 添加主题选择下拉框
    new Setting(toolbarContainer)
      .setName(t("Toolbar Theme"))
      .setDesc(t("Select a preset toolbar theme, automatically setting the background color, icon color, and size for the selected style."))
      .addDropdown((dropdown) => {
        const aesthetics: Record<string, string> = {};
        AESTHETIC_STYLES.forEach((aesthetic) => {
          aesthetics[aesthetic] =
            aesthetic === "custom" ? t("Custom Theme") : t(aesthetic);
        });
        dropdown.addOptions(aesthetics);
        dropdown.selectEl.options[3].disabled = true; // disable the raw "custom" option
        dropdown.addOption("light", t("┌ Light"));
        dropdown.addOption("dark", t("├ Dark"));
        dropdown.addOption("vibrant", t("├ Vibrant"));
        dropdown.addOption("minimal", t("├ Minimal"));
        dropdown.addOption("elegant", t("└ Elegant"));
        // Use the bucket for the currently edited style
        dropdown.setValue(this.resolveToolbarThemeOption(appearanceBucket));
        dropdown.onChange(async (value) => {
          const style =
            (this.plugin.appearanceEditStyle) ||
            (this.plugin.settings.positionStyle as ToolbarStyleKey) ||
            "top";
          const bucket = this.getAppearanceBucket(style);
          const preset = TOOLBAR_COLOR_PRESETS[value];

          if (!preset) {
            // default / tiny / glass：颜色交给 CSS 类，清掉自定义色覆盖
            bucket.aestheticStyle = value;
            delete bucket.toolbarBackgroundColor;
            delete bucket.toolbarIconColor;
            bucket.toolbarIconSize = 18;
            document.documentElement.style.removeProperty(
              "--editing-toolbar-background-color"
            );
            document.documentElement.style.removeProperty(
              "--editing-toolbar-icon-color"
            );
            document.documentElement.style.setProperty(
              "--toolbar-icon-size",
              "18px"
            );
          } else {
            // custom presets all map to "custom" aestheticStyle
            bucket.aestheticStyle = "custom";
            [bucket.toolbarBackgroundColor, bucket.toolbarIconColor, bucket.toolbarIconSize] = preset;
            document.documentElement.style.setProperty(
              "--editing-toolbar-background-color",
              preset[0]
            );
            document.documentElement.style.setProperty(
              "--editing-toolbar-icon-color",
              preset[1]
            );
            document.documentElement.style.setProperty(
              "--toolbar-icon-size",
              `${preset[2]}px`
            );
          }

          this.plugin.toolbarIconSize = bucket.toolbarIconSize ?? 18;
          this.destroyPickrs();
          this.display();
          await this.plugin.saveSettings();
          this.triggerRefresh();
        });
      });
    new Setting(toolbarContainer)
      .setName(t("Toolbar Background Color"))
      .setDesc(t("Set the background color of the toolbar."))
      .setClass('toolbar_background')
      .then((setting) => {
        const pickerContainer = setting.controlEl.createDiv({ cls: "pickr-container" });
        const pickerEl = pickerContainer.createDiv({ cls: "picker" });
        const pickr = this.createSettingsPickr({
          isView: false,
          el: pickerEl,
          containerEl: pickerContainer,
          swatches: ['#F5F8FA', '#F4F1E8', '#2D3033', '#1A2F28', '#2A1D3B'],
          opacity: true,
          defaultColor:
            appearanceBucket.toolbarBackgroundColor ??
            this.plugin.settings.toolbarBackgroundColor,
        });
        this.setupPickrEvents(pickr, 'toolbarBackgroundColor', 'background-color');
        this.ensurePickrDismissListeners();
        this.pickrs.push(pickr);
      });
    new Setting(toolbarContainer)
      .setName(t("Toolbar Icon Color"))
      .setDesc(t("Set the color of the toolbar icon."))
      .setClass('toolbar_icon')
      .then((setting) => {
        const pickerContainer = setting.controlEl.createDiv({ cls: "pickr-container" });
        const pickerEl = pickerContainer.createDiv({ cls: "picker" });
        const pickr = this.createSettingsPickr({
          isView: false,
          el: pickerEl,
          containerEl: pickerContainer,
          swatches: [
            '#4A5568',
            '#D4AF37',
            '#2D3033',
            '#6D5846',
            '#4C2A55',
          ],
          opacity: false,
          defaultColor: this.plugin.settings.toolbarIconColor,
        });
        this.pickrs.push(pickr);
        this.setupPickrEvents(pickr, 'toolbarIconColor', 'icon-color');
        this.ensurePickrDismissListeners();
      });
    new Setting(toolbarContainer)
      .setName(t("Toolbar Icon Size"))
      .setDesc(t("Set the size of the toolbar icon (px); default: 18px"))
      .addSlider((slider) => {
        const initialSize =
          appearanceBucket.toolbarIconSize ??
          this.plugin.settings.toolbarIconSize;
    
        slider
          .setValue(initialSize)
          .setLimits(12, 32, 1)
          .setDynamicTooltip()
          .onChange(async (value) => {
            const activeStyle = this.plugin.positionStyle;
            const style =
              (this.plugin.appearanceEditStyle) ||
              (this.plugin.settings.positionStyle as ToolbarStyleKey) ||
              "top";
            const bucket = this.getAppearanceBucket(style);
            // Per-style value
            bucket.toolbarIconSize = value;
            bucket.aestheticStyle = "custom";
            // Only touch the live toolbar when editing the active style
            if (activeStyle === style) {
              this.plugin.toolbarIconSize = value;
              document.documentElement.style.setProperty(
                "--toolbar-icon-size",
                `${value}px`
              );
            }
            await this.plugin.saveSettings();
            // Rebuild the settings UI and live toolbar so the preview
            // and the real toolbar both pick up the new size.
            this.display();
            this.triggerRefresh();
          });
      });
    this.createToolbarPreview(toolbarContainer, editingStyle);
  }

  private createToolbarPreview(containerEl: HTMLElement, editingStyle: ToolbarStyleKey): void {
    const appearanceBucket = this.getAppearanceBucket(editingStyle);
    const previewContainer = containerEl.createDiv('toolbar-preview-container');
    previewContainer.addClass('toolbar-preview-section');
    previewContainer.setCssStyles({ marginTop: '20px' });
    const previewLabel = new Setting(previewContainer).setName(t(`Toolbar Preview (With a hypothetical command configuration.)`)).setHeading().nameEl;
    previewLabel.setCssStyles({ marginBottom: '10px' });
    // 创建预览工具栏 - 使用类似 generateMenu 的方式
    const wrapper = previewContainer.createDiv();
    wrapper.classList.add("preview-toolbar-wrapper");
    wrapper.classList.add(`preview-${editingStyle}`);
    const editingToolbar = wrapper.createDiv();
    editingToolbar.classList.add("editing-toolbar-preview");
    editingToolbar.classList.add(`preview-${editingStyle}`);
    editingToolbar.setAttribute("id", "editingToolbarModalBar");
    // Use the per-style aesthetic if set; fall back to the global one
    const previewAestheticStyle =
      (appearanceBucket.aestheticStyle) ??
      this.plugin.settings.aestheticStyle ??
      "default";
    this.applyAestheticStyle(
      editingToolbar,
      previewAestheticStyle,
      editingStyle
    );
    // 根据当前美观风格设置类
    if (editingStyle === "fixed") {
      const icon = this.plugin.settings.toolbarIconSize || 18;
      const cols = this.plugin.settings.cMenuNumRows || 6;
      editingToolbar.setCssStyles({ display: "grid" });
      editingToolbar.style.gridTemplateColumns = `repeat(${cols}, ${icon + 10}px)`;
      editingToolbar.style.gap = `${Math.max((icon - 18) / 4, 2)}px`;
      editingToolbar.setCssStyles({ margin: "0 auto" });  // centers the grid like top/following
    }
    // 定义预览工具栏的命令
    const previewCommands = [
      { id: "bold", name: "Bold", icon: "bold" },
      { id: "italics", name: "Italics", icon: "italic" },
      { id: "trikethrough", name: "Strikethrough", icon: "strikethrough" },
      { id: "code", name: "Code", icon: "code" },
      { id: "blockquote", name: "Blockquote", icon: "quote-glyph" },
      { id: "insert-link", name: "Link", icon: "link" },
      { id: "left-sidebar", name: "Left sidebar", icon: "lucide-panel-left" },
      {
        id: "editor:insert-embed",
        name: "Add embed",
        icon: "note-glyph",
      },
      {
        id: "editor:insert-link",
        name: "Insert markdown link",
        icon: "link-glyph",
      },
      {
        id: "editor:insert-tag",
        name: "Add tag",
        icon: "price-tag-glyph",
      },
      {
        id: "editor:insert-wikilink",
        name: "Add internal link",
        icon: "bracket-glyph",
      },
      {
        id: "editor:toggle-code",
        name: "Code",
        icon: "code-glyph",
      },
      {
        id: "editor:toggle-blockquote",
        name: "Blockquote",
        icon: "lucide-text-quote",
      },
      {
        id: "editor:toggle-checklist-status",
        name: "Checklist status",
        icon: "checkbox-glyph",
      },
      {
        id: "editor:toggle-comments",
        name: "Comment",
        icon: "percent-sign-glyph",
      },

      {
        id: "editor:insert-callout",
        name: "Insert Callout",
        icon: "lucide-quote",
      },
      {
        id: "editor:insert-mathblock",
        name: "MathBlock",
        icon: "lucide-sigma-square",
      },
      {
        id: "editor:insert-table",
        name: "Insert Table",
        icon: "lucide-table",
      },
    ];
    // 为每个命令创建按钮
    previewCommands.forEach(item => {
      const button = new ButtonComponent(editingToolbar);
      button.setClass("editingToolbarCommandItem");
      button.buttonEl.classList.add("preview-button");
      button.setTooltip(t(item.name));

      // 设置图标
      if (item.icon) {
        setIcon(button.buttonEl, item.icon);
      }
    });
    // Apply the current style's colours and icon size directly to the preview.
    // Only override colours when we're using a custom theme; for the built-in
    // "default", "tiny" and "glass" styles we rely on the CSS classes instead.
    const usesCustomColours = previewAestheticStyle === "custom";
    const bg =
      appearanceBucket.toolbarBackgroundColor ??
      this.plugin.settings.toolbarBackgroundColor;
    const iconColor =
      appearanceBucket.toolbarIconColor ??
      this.plugin.settings.toolbarIconColor;
    const size =
      appearanceBucket.toolbarIconSize ??
      this.plugin.settings.toolbarIconSize ??
      18;
    if (usesCustomColours && bg) {
      editingToolbar.style.backgroundColor = bg;
    } else {
      editingToolbar.style.removeProperty("background-color");
    }
    const iconSvgs = editingToolbar.querySelectorAll<SVGElement>("svg");
    iconSvgs.forEach((svg) => {
      if (usesCustomColours && iconColor) {
        svg.style.color = iconColor;
      } else {
        svg.style.removeProperty("color");
      }
      svg.style.width = `${size}px`;
      svg.style.height = `${size}px`;
    });
  }
  private getCommandsToEdit(): Command[] {
    if (!this.plugin.settings.enableMultipleConfig) {
      return this.plugin.settings.menuCommands;
    }

    switch (this.currentEditingConfig) {
      case 'mobile':
        return this.plugin.settings.mobileCommands;
      case 'following':
        return this.plugin.settings.followingCommands;
      case 'top':
        return this.plugin.settings.topCommands;
      case 'fixed':
        return this.plugin.settings.fixedCommands;
      default:
        return this.plugin.settings.menuCommands;
    }
  }

  private createDeclarativeCommandListDefinition(): DeclarativeSettingsNode {
    const commands = this.getCommandsToEdit();

    return {
      type: 'list',
      heading: t('Editing Toolbar Commands'),
      cls: 'editingToolbarSettingsTabsContainer editing-toolbar-native-command-list',
      items: commands.map((command, index) => ({
        name: this.getCommandDefinitionName(command, index, commands),
        aliases: this.getCommandSearchAliases(command),
        render: (setting: Setting) => this.renderDeclarativeCommand(setting, command, index),
      })),
    };
  }

  private getCommandDefinitionName(
    command: Command,
    index: number,
    commands: Command[]
  ): string {
    const localizedName = this.getLocalizedCommandName(command.name);
    const hasDuplicateName = commands.some((candidate, candidateIndex) => (
      candidateIndex !== index
      && this.getLocalizedCommandName(candidate.name) === localizedName
    ));
    return hasDuplicateName ? `${localizedName} (${command.id})` : localizedName;
  }

  private getCommandSearchAliases(command: Command): string[] {
    const aliases = [command.id, this.getLocalizedCommandName(command.name)];
    if ('SubmenuCommands' in command) {
      (command.SubmenuCommands || []).forEach((subCommand) => {
        aliases.push(subCommand.id, this.getLocalizedCommandName(subCommand.name));
      });
    }
    return aliases.filter((alias): alias is string => Boolean(alias));
  }

  private createDeclarativeCommandPageDefinitions(): DeclarativeSettingsNode[] {
    const definitions: DeclarativeSettingsNode[] = [];

    if (this.plugin.settings.enableMultipleConfig) {
      definitions.push({
        name: t('Current Configuration'),
        aliases: [
          t('Toolbar Commands'),
          t('Top Style'),
          t('Fixed Style'),
          t('Following Style'),
          t('Mobile Style'),
        ],
        desc: t('Switch between different command configurations.'),
        render: (setting: Setting) => this.renderDeclarativeConfigurationSetting(setting),
      });
      definitions.push({
        name: t('Import From'),
        aliases: [t('Import'), t('Copy commands from another style configuration.')],
        desc: t('Copy commands from another style configuration.'),
        render: (setting: Setting) => this.renderDeclarativeImportSetting(setting),
      });
      definitions.push({
        name: t('One-click Clear'),
        aliases: [t('One-click Clear'), t('Remove all commands from this configuration.')],
        desc: t('Remove all commands from this configuration.'),
        render: (setting: Setting) => this.renderDeclarativeClearSetting(setting),
      });
    } else {
      definitions.push({
        name: t('One-click Clear'),
        aliases: [t('Clear'), t('Remove all commands from this configuration.')],
        desc: t('Remove all commands from this configuration.'),
        render: (setting: Setting) => this.renderDeclarativeClearSetting(setting),
      });
    }

    definitions.push({
      name: t('Editing Toolbar Commands'),
      aliases: [t('Add'), t('Toolbar Commands')],
      desc: t("Add a command onto Editing Toolbar from Obsidian's commands library. To reorder the commands, drag and drop the command items. To delete them, use the delete buttom to the right of the command item. Editing Toolbar will not automaticaly refresh after reordering commands. Use the refresh button above."),
      render: (setting: Setting) => {
        setting.addButton((button) => button
          .setIcon('plus')
          .setTooltip(t('Add'))
          .onClick(() => {
            new CommandPicker(this.plugin, this.currentEditingConfig).open();
            this.triggerRefresh();
          }));
      },
    });
    definitions.push(this.createDeclarativeCommandListDefinition());
    return definitions;
  }

  private renderDeclarativeConfigurationSetting(setting: Setting): void {
    setting.addDropdown((dropdown) => {
      dropdown.addOption('top', t('Top Style'));
      dropdown.addOption('fixed', t('Fixed Style'));
      dropdown.addOption('following', t('Following Style'));
      if (this.plugin.settings.isLoadOnMobile) {
        dropdown.addOption('mobile', t('Mobile Style'));
      }
      dropdown
        .setValue(this.currentEditingConfig)
        .onChange((value) => {
          this.currentEditingConfig = value;
          this.refreshSettings();
        });
    });
  }

  private renderDeclarativeImportSetting(setting: Setting): void {
    setting.addDropdown((dropdown) => {
      const options: Record<string, string> = {
        'Main menu': 'Main Menu Commands',
      };
      if (this.currentEditingConfig !== 'following') options.following = t('Following Style');
      if (this.currentEditingConfig !== 'top') options.top = t('Top Style');
      if (this.currentEditingConfig !== 'fixed') options.fixed = t('Fixed Style');
      if (this.currentEditingConfig !== 'mobile' && this.plugin.settings.isLoadOnMobile) {
        options.mobile = t('Mobile Style');
      }
      dropdown.addOptions(options);
      if (!(this.selectedImportSourceStyle in options)) {
        this.selectedImportSourceStyle = Object.keys(options)[0];
      }
      dropdown
        .setValue(this.selectedImportSourceStyle)
        .onChange((value) => { this.selectedImportSourceStyle = value; });
    });
    setting.addButton((button) => button
      .setIcon('arrow-right')
      .setTooltip(t('Copy commands from selected style.'))
      .onClick(() => this.importCommandsFromSelectedStyle()));
  }

  private async importCommandsFromSelectedStyle(): Promise<void> {
    const sourceCommands = this.getCommandsArrayByType(this.selectedImportSourceStyle);
    if (!sourceCommands || sourceCommands.length === 0) {
      new Notice('The selected style has no commands to import.');
      return;
    }

    const targetStyle = this.currentEditingConfig;
    ConfirmModal.show(this.app, {
      message: `Import commands from "${this.selectedImportSourceStyle}" to "${targetStyle}" ${t('configuration')}?`,
      onConfirm: async () => {
        this.plugin.updateCurrentCommands([...sourceCommands], targetStyle);
        await this.plugin.saveSettings();
        new Notice(`Commands imported successfully from "${this.selectedImportSourceStyle}" to "${targetStyle}" ${t('configuration')}`);
        this.refreshSettings();
      },
    });
  }

  private renderDeclarativeClearSetting(setting: Setting): void {
    setting.addButton((button) => button
      .setButtonText(t('Clear'))
      .setWarning()
      .setTooltip(t('Remove all commands from this configuration.'))
      .onClick(() => {
        ConfirmModal.show(this.app, {
          message: t('Are you sure you want to clear all commands under the current style?'),
          onConfirm: async () => {
            this.plugin.updateCurrentCommands([], this.currentEditingConfig);
            await this.plugin.saveSettings();
            new Notice(t('All commands have been removed.'));
            this.refreshSettings();
          },
        });
      }));
  }

  private renderDeclarativeCommand(
    setting: Setting,
    command: Command,
    commandIndex: number,
  ): () => void {
    const previousCleanup = this.declarativeCommandCleanups.get(setting.settingEl);
    previousCleanup?.();
    this.removeStaleDeclarativeSubmenus(setting.settingEl);

    const commands = this.getCommandsToEdit();
    this.removeTrackedSubmenuContainer(command);
    setting.setClass('editingToolbarCommandItem');
    this.setDeclarativeCommandName(
      setting,
      this.getLocalizedCommandName(command.name),
      this.getCommandSettingKey(command, commandIndex),
    );

    const listEl = setting.settingEl.parentElement;
    const cleanupListDrop = listEl
      ? this.setupCommandDropContainer(listEl, commands, false)
      : (): void => undefined;
    const cleanupDragRow = this.setupCommandDragRow(
      setting.settingEl,
      command,
      commands,
      false
    );
    let cleanupSubmenu: () => void = () => undefined;
    let submenuContainer: HTMLElement | null = null;

    setting.addButton((iconButton) => {
      iconButton
        .setClass('editingToolbarSettingsIcon')
        .onClick(() => {
          new ChooseFromIconList(this.plugin, command, false, null, this.currentEditingConfig).open();
        });
      checkHtml(command.icon)
        ? safeSetInnerHTML(iconButton.buttonEl, command.icon)
        : iconButton.setIcon(command.icon);
    });

    setting.addButton((changeNameButton) => {
      changeNameButton
        .setIcon('pencil')
        .setTooltip(t('Change Command Name'))
        .setClass('editingToolbarSettingsButton')
        .onClick(() => {
          new ChangeCmdname(this.app, this.plugin, command, false, this.currentEditingConfig).open();
        });
    });

    if ('SubmenuCommands' in command) {
      setting.setClass('editingToolbarCommandsubItem');
      setting.addDropdown((dropdown) => {
        dropdown
          .addOption('submenu', t('Button Submenu'))
          .addOption('dropdown', t('Dropdown Menu'))
          .setValue(command.menuType || 'submenu')
          .onChange(async (value: 'submenu' | 'dropdown') => {
            command.menuType = value;
            await this.plugin.saveSettings();
            this.triggerRefresh();
          });
        dropdown.selectEl.addClass('editingToolbarMenuTypeDropdown');
      });

      submenuContainer = setting.settingEl.createDiv({
        cls: 'editingToolbarSettingsTabsContainer_sub editing-toolbar-declarative-submenu',
      });
      this.declarativeSubmenuContainers.set(command, submenuContainer);
      cleanupSubmenu = this.renderDeclarativeSubmenu(submenuContainer, command);
    } else {
      if (command.id === 'editingToolbar-Divider-Line') {
        setting.setClass('editingToolbar-Divider-Line');
      }

      setting.addButton((addSubmenuButton) => {
        addSubmenuButton
          .setIcon('editingToolbarSub')
          .setTooltip(t('Add Submenu'))
          .setClass('editingToolbarSettingsButton')
          .setClass('editingToolbarSettingsButtonaddsub')
          .onClick(async () => {
            const index = commands.indexOf(command);
            const submenuCommand: SubmenuCommand = {
              id: 'SubmenuCommands-' + GenNonDuplicateID(1),
              name: 'submenu',
              icon: 'remix-Filter3Line',
              SubmenuCommands: [],
            };
            commands.splice(index + 1, 0, submenuCommand);
            this.plugin.updateCurrentCommands(commands, this.currentEditingConfig);
            await this.plugin.saveSettings();
            this.triggerRefresh();
            this.refreshSettings();
          });
      });

      setting.addButton((addSeparatorButton) => {
        addSeparatorButton
          .setIcon('vertical-split')
          .setTooltip(t('Add Separator'))
          .setClass('editingToolbarSettingsButton')
          .setClass('editingToolbarSettingsButtonaddsub')
          .onClick(async () => {
            const index = commands.indexOf(command);
            commands.splice(index + 1, 0, {
              id: 'editingToolbar-Divider-Line',
              name: t('Vertical Split'),
              icon: 'vertical-split',
            });
            this.plugin.updateCurrentCommands(commands, this.currentEditingConfig);
            await this.plugin.saveSettings();
            this.triggerRefresh();
            this.refreshSettings();
          });
      });
    }

    setting.addButton((deleteButton) => this.createDeleteButton(deleteButton, async () => {
      commands.remove(command);
      this.plugin.updateCurrentCommands(commands, this.currentEditingConfig);
      await this.plugin.saveSettings();
      this.triggerRefresh();
      this.refreshSettings();
    }));

    const cleanup = () => {
      cleanupSubmenu();
      cleanupDragRow();
      cleanupListDrop();
      submenuContainer?.remove();
      if (submenuContainer && this.declarativeSubmenuContainers.get(command) === submenuContainer) {
        this.declarativeSubmenuContainers.delete(command);
      }
      if (this.declarativeCommandCleanups.get(setting.settingEl) === cleanup) {
        this.declarativeCommandCleanups.delete(setting.settingEl);
      }
    };
    this.declarativeCommandCleanups.set(setting.settingEl, cleanup);
    return cleanup;
  }

  private renderDeclarativeSubmenu(containerEl: HTMLElement, submenu: Command): () => void {
    this.declarativeSubmenuCleanups.get(containerEl)?.();

    const submenuCommands = submenu.SubmenuCommands
      ?? (submenu.SubmenuCommands = []);
    const cleanups = [
      this.setupCommandDropContainer(containerEl, submenuCommands, true),
    ];
    const createdRows: HTMLElement[] = [];

    submenuCommands.forEach((subCommand: Command, subCommandIndex: number) => {
      const subSetting = new Setting(containerEl)
        .setClass('editingToolbarCommandItem')
        .addButton((iconButton) => {
          iconButton
            .setClass('editingToolbarSettingsIcon')
            .onClick(() => {
              new ChooseFromIconList(this.plugin, subCommand, true, null, this.currentEditingConfig).open();
            });
          checkHtml(subCommand.icon)
            ? safeSetInnerHTML(iconButton.buttonEl, subCommand.icon)
            : iconButton.setIcon(subCommand.icon);
        })
        .addButton((changeNameButton) => {
          changeNameButton
            .setIcon('pencil')
            .setTooltip(t('Change Command Name'))
            .setClass('editingToolbarSettingsButton')
            .onClick(() => {
              new ChangeCmdname(this.app, this.plugin, subCommand, true, this.currentEditingConfig).open();
            });
        })
        .addButton((deleteButton) => this.createDeleteButton(deleteButton, async () => {
          submenuCommands.remove(subCommand);
          await this.plugin.saveSettings();
          this.triggerRefresh();
          this.refreshSettings();
        }));
      this.setDeclarativeCommandName(
        subSetting,
        this.getLocalizedCommandName(subCommand.name),
        this.getCommandSettingKey(subCommand, subCommandIndex, submenu.id),
      );
      createdRows.push(subSetting.settingEl);
      cleanups.push(this.setupCommandDragRow(
        subSetting.settingEl,
        subCommand,
        submenuCommands,
        true
      ));
    });

    const cleanup = () => {
      cleanups.forEach((itemCleanup) => itemCleanup());
      createdRows.forEach((rowEl) => {
        if (rowEl.parentElement === containerEl) {
          rowEl.remove();
        }
        const dragController = this.commandDragControllers.get(rowEl);
        if (dragController) {
          this.abortCommandEventController(
            rowEl,
            dragController,
            this.commandDragControllers,
          );
        }
      });
      if (this.declarativeSubmenuCleanups.get(containerEl) === cleanup) {
        this.declarativeSubmenuCleanups.delete(containerEl);
      }
    };
    this.declarativeSubmenuCleanups.set(containerEl, cleanup);
    return cleanup;
  }

  private removeStaleDeclarativeSubmenus(settingEl: HTMLElement): void {
    settingEl
      .querySelectorAll<HTMLElement>('.editingToolbarSettingsTabsContainer_sub')
      .forEach((containerEl) => {
        this.declarativeSubmenuCleanups.get(containerEl)?.();
        const dropController = this.commandDropControllers.get(containerEl);
        if (dropController) {
          this.abortCommandEventController(
            containerEl,
            dropController,
            this.commandDropControllers,
          );
        }

        containerEl
          .querySelectorAll<HTMLElement>('.editingToolbarCommandItem')
          .forEach((rowEl) => {
            const dragController = this.commandDragControllers.get(rowEl);
            if (dragController) {
              this.abortCommandEventController(
                rowEl,
                dragController,
                this.commandDragControllers,
              );
            }
          });
        containerEl.remove();
      });
  }

  private removeTrackedSubmenuContainer(command: Command): void {
    const containerEl = this.declarativeSubmenuContainers.get(command);
    if (!containerEl) return;

    this.declarativeSubmenuCleanups.get(containerEl)?.();
    containerEl.remove();
    if (this.declarativeSubmenuContainers.get(command) === containerEl) {
      this.declarativeSubmenuContainers.delete(command);
    }
  }

  private setupCommandDragRow(
    rowEl: HTMLElement,
    command: Command,
    source: Command[],
    isSubmenuTarget: boolean
  ): () => void {
    const controller = this.createCommandEventController(
      rowEl,
      this.commandDragControllers
    );
    const listenerOptions = { signal: controller.signal };
    rowEl.draggable = true;

    rowEl.addEventListener('dragstart', (event) => {
      const target = event.target as HTMLElement | null;
      const isInteractive = target?.closest(
        'button, input, select, textarea, a, [contenteditable="true"]'
      );
      const isNestedArea = target?.closest('.editingToolbarSettingsTabsContainer_sub');
      if (isInteractive || (!isSubmenuTarget && isNestedArea)) {
        event.preventDefault();
        return;
      }

      event.stopPropagation();
      this.clearCommandDragState(rowEl.ownerDocument);
      this.commandDragState = { command, source, sourceEl: rowEl };
      rowEl.addClass('is-command-dragging');

      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', command.id);
      }
    }, listenerOptions);

    rowEl.addEventListener('dragover', (event) => {
      if (!this.canDropCommand(isSubmenuTarget)) return;

      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';

      this.clearCommandDropFeedback(rowEl.ownerDocument);
      const rect = rowEl.getBoundingClientRect();
      rowEl.addClass(event.clientY < rect.top + rect.height / 2
        ? 'is-command-drop-before'
        : 'is-command-drop-after');
    }, listenerOptions);

    rowEl.addEventListener('dragleave', (event) => {
      const nextTarget = event.relatedTarget as Node | null;
      if (!nextTarget || !rowEl.contains(nextTarget)) {
        rowEl.removeClass('is-command-drop-before', 'is-command-drop-after');
      }
    }, listenerOptions);

    rowEl.addEventListener('drop', (event) => {
      if (!this.canDropCommand(isSubmenuTarget)) return;

      event.preventDefault();
      event.stopPropagation();
      const rect = rowEl.getBoundingClientRect();
      const targetCommand = source.find((item) => item === command);
      if (!targetCommand) {
        this.clearCommandDragState(rowEl.ownerDocument);
        return;
      }

      const targetIndex = source.indexOf(targetCommand)
        + (event.clientY >= rect.top + rect.height / 2 ? 1 : 0);
      void this.completeCommandDrop(source, targetIndex, rowEl.ownerDocument);
    }, listenerOptions);

    rowEl.addEventListener('dragend', () => {
      this.clearCommandDragState(rowEl.ownerDocument);
    }, listenerOptions);

    return () => this.abortCommandEventController(
      rowEl,
      controller,
      this.commandDragControllers
    );
  }

  private setupCommandDropContainer(
    containerEl: HTMLElement,
    target: Command[],
    isSubmenuTarget: boolean
  ): () => void {
    const controller = this.createCommandEventController(
      containerEl,
      this.commandDropControllers
    );
    const listenerOptions = { signal: controller.signal };
    containerEl.toggleClass('editing-toolbar-command-drop-list', !isSubmenuTarget);

    containerEl.addEventListener('dragover', (event) => {
      if (!this.canDropCommand(isSubmenuTarget)) return;

      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      this.clearCommandDropFeedback(containerEl.ownerDocument);
      containerEl.addClass('is-command-drop-inside');
    }, listenerOptions);

    containerEl.addEventListener('dragleave', (event) => {
      const nextTarget = event.relatedTarget as Node | null;
      if (!nextTarget || !containerEl.contains(nextTarget)) {
        containerEl.removeClass('is-command-drop-inside');
      }
    }, listenerOptions);

    containerEl.addEventListener('drop', (event) => {
      if (!this.canDropCommand(isSubmenuTarget)) return;

      event.preventDefault();
      event.stopPropagation();
      void this.completeCommandDrop(target, target.length, containerEl.ownerDocument);
    }, listenerOptions);

    return () => this.abortCommandEventController(
      containerEl,
      controller,
      this.commandDropControllers
    );
  }

  private createCommandEventController(
    element: HTMLElement,
    controllers: WeakMap<HTMLElement, AbortController>
  ): AbortController {
    const previousController = controllers.get(element);
    if (previousController) {
      previousController.abort();
      this.commandEventControllers.delete(previousController);
    }

    const AbortControllerCtor = element.ownerDocument.defaultView?.AbortController
      ?? AbortController;
    const controller = new AbortControllerCtor();
    controllers.set(element, controller);
    this.commandEventControllers.add(controller);
    return controller;
  }

  private abortCommandEventController(
    element: HTMLElement,
    controller: AbortController,
    controllers: WeakMap<HTMLElement, AbortController>
  ): void {
    controller.abort();
    this.commandEventControllers.delete(controller);
    if (controllers.get(element) === controller) {
      controllers.delete(element);
    }
  }

  private canDropCommand(isSubmenuTarget: boolean): boolean {
    const draggedCommand = this.commandDragState?.command;
    if (!draggedCommand) return false;
    return !isSubmenuTarget || !('SubmenuCommands' in draggedCommand);
  }

  private async completeCommandDrop(
    target: Command[],
    targetIndex: number,
    ownerDocument: Document
  ): Promise<void> {
    const dragState = this.commandDragState;
    if (!dragState) return;

    const commands = this.getCommandsToEdit();
    const isSameList = dragState.source === target;
    let moved = false;

    if (isSameList) {
      moved = moveItemBetweenLists(dragState.source, target, dragState.command, targetIndex);
      if (moved && dragState.command.id !== 'editingToolbar-Divider-Line') {
        this.removeCommandReferences(commands, dragState.command.id, dragState.command);
      }
    } else {
      // Remove the exact dragged object first. This also supports dividers,
      // whose shared ID is intentionally allowed to occur more than once.
      const sourceIndex = dragState.source.indexOf(dragState.command);
      if (sourceIndex >= 0) {
        dragState.source.splice(sourceIndex, 1);
        moved = true;
      }

      if (moved && dragState.command.id !== 'editingToolbar-Divider-Line') {
        // Ordinary commands must be unique across the complete command tree.
        // Remove stale copies left by an earlier render before inserting the
        // current object into its new list.
        this.removeCommandReferences(commands, dragState.command.id);
      }

      if (moved) {
        const insertIndex = Math.max(0, Math.min(targetIndex, target.length));
        target.splice(insertIndex, 0, dragState.command);
      }
    }

    this.clearCommandDragState(ownerDocument);
    if (!moved) return;

    this.normalizeCommandTree(commands);
    this.plugin.updateCurrentCommands(commands, this.currentEditingConfig);
    await this.plugin.saveSettings();
    // The settings event refreshes both the declarative page and the live
    // toolbar. Avoid a second immediate render of the same list.
    this.triggerRefresh();
  }

  private removeCommandReferences(
    commands: Command[],
    commandId: string,
    keepCommand?: Command,
  ): number {
    if (!commandId || commandId === 'editingToolbar-Divider-Line') return 0;

    let removed = 0;
    for (let index = commands.length - 1; index >= 0; index -= 1) {
      const command = commands[index] as Command & { SubmenuCommands?: Command[] };
      if (command === keepCommand) continue;
      if (command.id === commandId) {
        commands.splice(index, 1);
        removed += 1;
        continue;
      }

      if (Array.isArray(command.SubmenuCommands)) {
        removed += this.removeCommandReferences(command.SubmenuCommands, commandId, keepCommand);
      }
    }
    return removed;
  }

  private normalizeCommandTree(commands: Command[]): void {
    const seen = new Set<string>();
    const normalizeList = (list: Command[]): void => {
      for (let index = 0; index < list.length;) {
        const command = list[index] as Command & { SubmenuCommands?: Command[] };
        // Divider entries are intentionally repeatable; all other command IDs
        // must occur exactly once in the current toolbar configuration.
        const isDivider = command.id === 'editingToolbar-Divider-Line';
        const isDuplicate = !isDivider && seen.has(command.id);
        if (isDuplicate) {
          list.splice(index, 1);
          continue;
        }

        if (!isDivider) seen.add(command.id);
        if (Array.isArray(command.SubmenuCommands)) {
          normalizeList(command.SubmenuCommands);
        }
        index += 1;
      }
    };

    normalizeList(commands);
  }

  private async refreshCustomGeminiModels(): Promise<void> {
    const baseUrl = this.plugin.settings.ai.customModel.baseUrl.trim();

    try {
      const models = await this.plugin.aiManager.listCustomGeminiModels();
      this.cachedCustomGeminiModels = models;
      this.cachedCustomGeminiModelsBaseUrl = baseUrl;
      this.cachedCustomGeminiModelsError = '';
      if (models.length === 0) new Notice(t('No models found at this endpoint.'));
    } catch (error) {
      this.cachedCustomGeminiModels = [];
      this.cachedCustomGeminiModelsBaseUrl = baseUrl;
      this.cachedCustomGeminiModelsError = getAIErrorMessage(error);
      new Notice(`${t('Failed to load models:')} ${this.cachedCustomGeminiModelsError}`);
    }

    this.refreshSettings();
  }

  private clearCommandDropFeedback(ownerDocument: Document): void {
    ownerDocument
      .querySelectorAll<HTMLElement>(
        '.editing-toolbar-native-command-list .is-command-drop-before, ' +
        '.editing-toolbar-native-command-list .is-command-drop-after, ' +
        '.editing-toolbar-native-command-list .is-command-drop-inside'
      )
      .forEach((element) => element.removeClass(
        'is-command-drop-before',
        'is-command-drop-after',
        'is-command-drop-inside'
      ));
  }

  private clearCommandDragState(ownerDocument?: Document): void {
    const dragDocument = ownerDocument || this.commandDragState?.sourceEl.ownerDocument;
    if (dragDocument) {
      this.clearCommandDropFeedback(dragDocument);
      dragDocument
        .querySelectorAll<HTMLElement>('.editing-toolbar-native-command-list .is-command-dragging')
        .forEach((element) => element.removeClass('is-command-dragging'));
    }
    this.commandDragState = null;
  }

  private createCommandList(containerEl: HTMLElement): void {
    const commandsToEdit = this.getCommandsToEdit();
    const editingToolbarCommandsContainer = containerEl.createDiv({
      cls: "editingToolbarSettingsTabsContainer",
    });
    let dragele = "";
    this.sortables.push(Sortable.create(editingToolbarCommandsContainer, {
      group: "item",
      animation: 500,
      draggable: ".setting-item",
      ghostClass: "sortable-ghost",
      chosenClass: "sortable-chosen",
      dragClass: "sortable-drag",
      dragoverBubble: false,
      forceFallback: true,
      // Settings can render in a separate window in Obsidian 1.13+. Keeping
      // the fallback clone in this list avoids attaching it to the main window.
      fallbackOnBody: false,
      swapThreshold: 0.7,
      fallbackClass: "sortable-fallback",
      easing: "cubic-bezier(1, 0, 0, 1)",
      delay: 800,
      delayOnTouchOnly: true,
      touchStartThreshold: 5,
      filter: ".setting-item-control button, .dropdown, .editingToolbarMenuTypeDropdown",
      preventOnFilter: false,
      onChoose: function (evt) {
        const item = evt.item;
        item.classList.add('sortable-chosen-feedback');
      },
      onUnchoose: function (evt) {
        const item = evt.item;
        item.classList.remove('sortable-chosen-feedback');
      },
      onSort: (command) => {
        if (command.from.className === command.to.className) {
          const arrayResult = commandsToEdit;
          const [removed] = arrayResult.splice(command.oldIndex, 1)
          arrayResult.splice(command.newIndex, 0, removed);
          // 根据当前编辑的配置更新对应的命令列表
          if (this.plugin.settings.enableMultipleConfig) {
            switch (this.currentEditingConfig) {
              case 'mobile':
                this.plugin.settings.mobileCommands = arrayResult;
                break;
              case 'following':
                this.plugin.settings.followingCommands = arrayResult;
                break;
              case 'top':
                this.plugin.settings.topCommands = arrayResult;
                break;
              case 'fixed':
                this.plugin.settings.fixedCommands = arrayResult;
                break;
            }
          } else {
            this.plugin.settings.menuCommands = arrayResult;
          }
          void this.plugin.saveSettings();
        }
        this.triggerRefresh();
      },
      onStart: function (evt) {
        dragele = evt.item.className;
      },
    }));
    // 使用getCurrentCommands获取当前命令配置
    const currentCommands = commandsToEdit;
    currentCommands.forEach((newCommand: Command, index: number) => {
      const setting = new Setting(editingToolbarCommandsContainer)
      if ("SubmenuCommands" in newCommand) {
        setting.settingEl.setAttribute("data-id", newCommand.id)
        setting
          .setClass("editingToolbarCommandItem")
          .setClass("editingToolbarCommandsubItem")
          .setName(this.getLocalizedCommandName(newCommand.name))
          .addButton((addicon) => {
            addicon
              .setClass("editingToolbarSettingsIcon")
              .onClick(async () => {
                new ChooseFromIconList(this.plugin, newCommand, false, null, this.currentEditingConfig).open();
              });
            checkHtml(newCommand.icon) ? safeSetInnerHTML(addicon.buttonEl, newCommand.icon) : addicon.setIcon(newCommand.icon)
          })
          .addButton((changename) => {
            changename
              .setIcon("pencil")
              .setTooltip(t("Change Submenu Name"))
              .setClass("editingToolbarSettingsButton")
              .onClick(async () => {
                new ChangeCmdname(this.app, this.plugin, newCommand, false, this.currentEditingConfig).open();
              });
          })
          .addDropdown((dropdown) => {
            dropdown
              .addOption("submenu", t("Button Submenu"))
              .addOption("dropdown", t("Dropdown Menu"))
              .setValue(newCommand.menuType || "submenu")
              .onChange(async (value: "submenu" | "dropdown") => {
                newCommand.menuType = value;
                this.plugin.updateCurrentCommands(currentCommands, this.currentEditingConfig);
                await this.plugin.saveSettings();
                this.triggerRefresh();
                new Notice(t("Menu type changed to") + ": " + (value === "dropdown" ? t("Dropdown Menu") : t("Button Submenu")));
              });
            dropdown.selectEl.addClass("editingToolbarMenuTypeDropdown");
          })
          .addButton((deleteButton) => this.createDeleteButton(deleteButton, async () => {
            currentCommands.remove(newCommand);
            this.plugin.updateCurrentCommands(currentCommands, this.currentEditingConfig);
            await this.plugin.saveSettings();
            this.display();
            this.triggerRefresh();
          }))

        if (newCommand.id == "editingToolbar-plugin:change-font-color") return;  //修改字体颜色指令单独处理
        if (newCommand.id == "editingToolbar-plugin:change-background-color") return;  //修改字体颜色指令单独处理

        const editingToolbarCommandsContainer_sub = setting.settingEl.createDiv({
          cls: "editingToolbarSettingsTabsContainer_sub",
        });
        this.sortables.push(Sortable.create(editingToolbarCommandsContainer_sub, {
          group: {
            name: "item",
            pull: true,
            put: function () {
              if (dragele.includes("editingToolbarCommandsubItem"))
                return false;
              else return true;
            }
          },
          draggable: ".setting-item",
          animation: 150,
          ghostClass: "sortable-ghost",
          chosenClass: "sortable-chosen",
          dragClass: "sortable-drag",
          dragoverBubble: false,
          // See the parent list: the fallback clone must stay in this window.
          fallbackOnBody: false,
          swapThreshold: 0.7,
          forceFallback: true,
          delay: 800,
          delayOnTouchOnly: true,
          touchStartThreshold: 5,
          fallbackClass: "sortable-fallback",
          easing: "cubic-bezier(1, 0, 0, 1)",
          onStart: function () { },
          onSort: (command) => {

            if (command.from.className === command.to.className) {
              // 使用getCurrentCommands获取当前命令配置
              const arrayResult = commandsToEdit;
              const subresult = arrayResult[index]?.SubmenuCommands;

              if (subresult) {
                const [removed] = subresult.splice(command.oldIndex, 1);
                subresult.splice(command.newIndex, 0, removed);
                // 使用updateCurrentCommands更新当前命令配置
                this.plugin.updateCurrentCommands(arrayResult, this.currentEditingConfig);
                void this.plugin.saveSettings();
              }
            } else if (command.to.className === "editingToolbarSettingsTabsContainer") {
              // 从子菜单拖动到父菜单的逻辑
              const arrayResult = commandsToEdit;
              const datasetId = command.target.parentElement?.dataset?.["id"];

              if (!datasetId) {
                console.error('Cannot find parent dataset id');
                return;
              }

              const cmdindex = getComandindex(datasetId, arrayResult);

              if (cmdindex === -1 || !arrayResult[cmdindex]) {
                console.error('Cannot find parent command:', datasetId);
                return;
              }

              const subresult = arrayResult[cmdindex].SubmenuCommands;

              if (!subresult || !Array.isArray(subresult) || command.oldIndex < 0 || command.oldIndex >= subresult.length) {
                console.error('Invalid drag operation');
                return;
              }

              const [removed] = subresult.splice(command.oldIndex, 1);
              arrayResult.splice(command.newIndex, 0, removed);
              this.plugin.updateCurrentCommands(arrayResult, this.currentEditingConfig);
              void this.plugin.saveSettings();
            } else if (command.from.className === "editingToolbarSettingsTabsContainer") {
              // 从父菜单拖动到子菜单的逻辑
              const arrayResult = commandsToEdit;
              const fromDatasetId = command.target.parentElement?.dataset?.["id"];

              if (!fromDatasetId) {
                console.error('Cannot find target dataset id');
                return;
              }

              const cmdindex = getComandindex(fromDatasetId, arrayResult);

              if (cmdindex === -1 || !arrayResult[cmdindex]) {
                console.error('Cannot find target command:', fromDatasetId);
                return;
              }

              const subresult = arrayResult[cmdindex].SubmenuCommands;

              if (!subresult || !Array.isArray(subresult) || command.oldIndex < 0 || command.oldIndex >= arrayResult.length) {
                console.error('Invalid drag operation');
                return;
              }

              const [removed] = arrayResult.splice(command.oldIndex, 1);
              subresult.splice(command.newIndex, 0, removed);
              this.plugin.updateCurrentCommands(arrayResult, this.currentEditingConfig);
              void this.plugin.saveSettings();
            }
            this.triggerRefresh();
          },
        }));
        newCommand.SubmenuCommands.forEach((subCommand: Command) => {
          const subsetting = new Setting(editingToolbarCommandsContainer_sub)
          subsetting
            .setClass("editingToolbarCommandItem")
            .addButton((addicon) => {
              addicon
                .setClass("editingToolbarSettingsIcon")
                .onClick(async () => {
                  new ChooseFromIconList(this.plugin, subCommand, true, null, this.currentEditingConfig).open();
                });
              checkHtml(subCommand?.icon) ? safeSetInnerHTML(addicon.buttonEl, subCommand.icon) : addicon.setIcon(subCommand.icon)
            })
            .setName(this.getLocalizedCommandName(subCommand.name))
            .addButton((changename) => {
              changename
                .setIcon("pencil")
                .setTooltip(t("Change Command Name"))
                .setClass("editingToolbarSettingsButton")
                .onClick(async () => {
                  new ChangeCmdname(this.app, this.plugin, subCommand, true, this.currentEditingConfig).open();
                });
            })
            .addButton((deleteButton) => this.createDeleteButton(deleteButton, async () => {
              newCommand.SubmenuCommands.remove(subCommand);
              await this.plugin.saveSettings();
              this.display();
              this.triggerRefresh();
            }))
        });
      } else {
        setting
          .addButton((addicon) => {
            addicon
              //    .setIcon(newCommand.icon)
              .setClass("editingToolbarSettingsIcon")
              .onClick(async () => {
                new ChooseFromIconList(this.plugin, newCommand, false, null, this.currentEditingConfig).open();
              });
            checkHtml(newCommand.icon) ? safeSetInnerHTML(addicon.buttonEl, newCommand.icon) : addicon.setIcon(newCommand.icon)
          })
        if (newCommand.id == "editingToolbar-Divider-Line") setting.setClass("editingToolbar-Divider-Line")
        setting
          .setClass("editingToolbarCommandItem")
          .setName(this.getLocalizedCommandName(newCommand.name))
          .addButton((changename) => {
            changename
              .setIcon("pencil")
              .setTooltip(t("Change Command Name"))
              .setClass("editingToolbarSettingsButton")
              .onClick(async () => {
                new ChangeCmdname(this.app, this.plugin, newCommand, false, this.currentEditingConfig).open();
              });
          })
          .addButton((addsubButton) => {
            addsubButton
              .setIcon("editingToolbarSub")
              .setTooltip(t("Add Submenu"))
              .setClass("editingToolbarSettingsButton")
              .setClass("editingToolbarSettingsButtonaddsub")
              .onClick(async () => {
                const submenuCommand: SubmenuCommand = {
                  id: "SubmenuCommands-" + GenNonDuplicateID(1),
                  name: "submenu",
                  icon: "remix-Filter3Line",
                  SubmenuCommands: []
                };
                // 使用getCurrentCommands获取当前命令配置
                const currentCommands = commandsToEdit;
                currentCommands.splice(index + 1, 0, submenuCommand);
                // 使用updateCurrentCommands更新当前命令配置
                this.plugin.updateCurrentCommands(currentCommands, this.currentEditingConfig);
                await this.plugin.saveSettings();
                this.display();
                this.triggerRefresh();
              });
          })
          .addButton((addsubButton) => {
            addsubButton
              .setIcon("vertical-split")
              .setTooltip(t("Add Separator"))
              .setClass("editingToolbarSettingsButton")
              .setClass("editingToolbarSettingsButtonaddsub")
              .onClick(async () => {
                const dividermenu =
                  { id: "editingToolbar-Divider-Line", name: t("Vertical Split"), icon: "vertical-split" };
                // 使用getCurrentCommands获取当前命令配置
                const currentCommands = commandsToEdit;
                currentCommands.splice(index + 1, 0, dividermenu);
                // 使用updateCurrentCommands更新当前命令配置
                this.plugin.updateCurrentCommands(currentCommands, this.currentEditingConfig);
                await this.plugin.saveSettings();
                this.display();
                this.triggerRefresh();
              });
          })
          .addButton((deleteButton) => this.createDeleteButton(deleteButton, async () => {
            currentCommands.remove(newCommand);
            this.plugin.updateCurrentCommands(currentCommands, this.currentEditingConfig);
            await this.plugin.saveSettings();
            this.display();
            this.triggerRefresh();
          }))
      }
    });
  }
  /**
   * Pickr binds its "click outside" and Escape handling to the document it was
   * loaded in. Since Obsidian 1.13 the settings can live in their own window,
   * where those listeners never fire, so the same dismissal is bound to the
   * document that actually hosts the settings UI.
   */
  private ensurePickrDismissListeners(): void {
    const doc = this.containerEl?.ownerDocument;
    if (!doc || this.pickrDismissListeners.has(doc)) return;

    const mousedown = (event: MouseEvent): void => {
      if (event.button !== 0) return;
      const target = (event.target ?? null) as Node | null;
      this.pickrs.forEach((pickr) => {
        if (!pickr.isOpen()) return;
        const root = pickr.getRoot() as { app?: HTMLElement; button?: HTMLElement } | null;
        const app = root?.app;
        const button = root?.button;
        if (!!app && !!target && app.contains(target)) return;
        if (!!button && !!target && button.contains(target)) return;
        pickr.hide();
      });
    };

    doc.addEventListener('mousedown', mousedown, true);
    this.pickrDismissListeners.set(doc, { mousedown });
  }

  private removePickrDismissListeners(): void {
    this.pickrDismissListeners.forEach((handlers, doc) => {
      doc.removeEventListener('mousedown', handlers.mousedown, true);
    });
    this.pickrDismissListeners.clear();
  }

  private setupPickrEvents(
    pickr: Pickr,
    settingKey: string,
    cssProperty: string
  ) {
    const closePickr = (): void => {
      // Hide first: saving a toolbar colour re-renders the tab and destroys the
      // pickr instance, and a destroyed instance cannot close its popup.
      if (this.pickrs.includes(pickr) && pickr.isOpen()) {
        pickr.hide();
      }
    };

    // Pickr only emits "cancel" without closing itself, and its save button
    // never closes when the colour is applied, so both are closed here.
    pickr.on("cancel", () => closePickr());

    pickr.on("save", (color: Pickr.HSVaColor) => {
      closePickr();
      // The picker's "Clear" button emits save without a colour.
      if (!color) return;
      const hexColor = color.toHEXA().toString();
  
      const activeStyle = this.plugin.positionStyle;
      const editingStyle =
        toToolbarStyleKey(this.plugin.appearanceEditStyle) ??
        toToolbarStyleKey(this.plugin.settings.positionStyle) ??
        toToolbarStyleKey(activeStyle) ??
        "top";
      // For the main toolbar colour fields, use the per-style bucket.
      if (
        settingKey === "toolbarBackgroundColor" ||
        settingKey === "toolbarIconColor"
      ) {
        const bucket = this.getAppearanceBucket(editingStyle);
        // pickr 在某些环境（如设置窗口不产帧）下会重放初始化流程并发出
        // 未改色的 save；无条件重渲染会陷入
        // save → display() → 重建 pickr → save 的死循环，把下拉框和整页
        // 设置每秒重建多次。颜色没变时直接忽略。
        const currentColor = (
          bucket[settingKey] ?? this.plugin.settings[settingKey] ?? ""
        ).toLowerCase();
        if (currentColor === hexColor.toLowerCase()) {
          return;
        }
        bucket[settingKey] = hexColor;
        // Only push CSS variables if we're editing the active style
        if (activeStyle === editingStyle) {
          document.documentElement.style.setProperty(
            `--editing-toolbar-${cssProperty}`,
            hexColor
          );
        }
        // Changing a colour implies a custom aesthetic for this style
        if (bucket.aestheticStyle !== "custom") {
          bucket.aestheticStyle = "custom";
        }
        // Immediately refresh the settings UI and live toolbar so the
        // preview and real toolbar both match the new colour.
        this.display();
        this.triggerRefresh();
      } else {
        // All other keys (custom_bgX/custom_fcX) stay as global settings
        (this.plugin.settings as unknown as Record<string, string>)[settingKey] = hexColor;
        // The toolbar palette bakes these five colours into its cells when the
        // toolbar is built, so the toolbar has to be rebuilt for the new colour
        // to show up in the colour picker. Rebuilding only the toolbar keeps the
        // settings page (and the pickers on it) untouched.
        selfDestruct(this.plugin);
        editingToolbarPopover(this.app, this.plugin);
      }
      void this.plugin.saveSettings();
    });
  }
  private destroyPickrs() {
    this.pickrs.forEach(pickr => {
      if (pickr) {
        pickr.destroyAndRemove();
      }
    });
    this.pickrs = [];
  }

  private destroySortables(): void {
    this.sortables.forEach((sortable) => sortable.destroy());
    this.sortables = [];
  }

  private destroySettingsResources(): void {
    this.clearCommandDragState();
    this.commandEventControllers.forEach((controller) => controller.abort());
    this.commandEventControllers.clear();
    this.removePickrDismissListeners();
    this.destroyPickrs();
    this.destroySortables();
  }

  hide(): void {
    this.destroySettingsResources();
    this.triggerRefresh();
    super.hide();
  }
  // 添加一个辅助方法用于从配置中删除命令
  private removeCommandFromConfig(commands: Command[], commandId: string) {
    if (!commands) return;
    // 删除主菜单中的命令
    for (let i = commands.length - 1; i >= 0; i--) {
      if (commands[i].id === commandId) {
        commands.splice(i, 1);
        continue;
      }
      // 检查并删除子菜单中的命令
      if (commands[i].SubmenuCommands) {
        this.removeCommandFromConfig(commands[i].SubmenuCommands, commandId);
      }
    }
  }

  private displayAISettings(containerEl: HTMLElement): void {
    const grid = containerEl.createDiv('editing-toolbar-ai-grid');
    const aiEnabled = this.plugin.settings.ai.enabled;
    const inlineCompletionEnabled = aiEnabled && this.plugin.settings.ai.enableInlineCompletion;
    const autoCompletionEnabled = inlineCompletionEnabled && this.plugin.settings.ai.completionTrigger === 'auto';
    const customModelEnabled = aiEnabled && this.plugin.settings.ai.enableCustomModel;
    const pkmerModelRoutingMode = this.plugin.settings.ai.pkmerModelRouting.mode;
    const getPkmerModelLabel = (model: string): string => {
      switch (model) {
        case '04-fast':
          return t('Light model');
        case '03-agent':
          return t('Reasoning model');
        default:
          return model;
      }
    };
    const addPkmerModelOptions = (dropdown: DropdownComponent) => {
      PKMER_MODEL_OPTIONS.forEach((option) => {
        dropdown.addOption(option.value, getPkmerModelLabel(option.value));
      });
      return dropdown;
    };
    const createCard = (options: {
      title: string;
      desc: string;
      badge?: string;
      toggle?: { value: boolean; onChange: (value: boolean) => void };
      headerDropdown?: { options: {value: string; label: string}[]; value: string; onChange: (value: string) => void };
      collapsible?: boolean;
      open?: boolean;
    }): HTMLElement => {
      const root = options.collapsible
        ? grid.createEl('details', { cls: 'editing-toolbar-ai-card editing-toolbar-ai-disclosure' })
        : grid.createDiv('editing-toolbar-ai-card');

      if (options.collapsible && options.open) {
        (root as HTMLDetailsElement).open = true;
      }

      const headerHost = options.collapsible
        ? root.createEl('summary', { cls: 'editing-toolbar-ai-card-summary' })
        : root.createDiv('editing-toolbar-ai-card-summary editing-toolbar-ai-card-summary-static');

      const header = headerHost.createDiv('editing-toolbar-ai-card-header');
      const copy = header.createDiv('editing-toolbar-ai-card-copy');
      copy.createDiv({ cls: 'editing-toolbar-ai-card-title', text: options.title });
      copy.createDiv({ cls: 'editing-toolbar-ai-card-desc', text: options.desc });

      if (options.toggle) {
        const { toggle } = options;
        const toggleEl = header.createDiv({ cls: 'editing-toolbar-ai-card-toggle checkbox-container' });
        if (toggle.value) toggleEl.addClass('is-enabled');
        toggleEl.addEventListener('click', (e) => {
          e.stopPropagation();
          const newVal = !toggleEl.hasClass('is-enabled');
          newVal ? toggleEl.addClass('is-enabled') : toggleEl.removeClass('is-enabled');
          toggle.onChange(newVal);
        });
      } else if (options.headerDropdown) {
        const { headerDropdown } = options;
        const sel = header.createEl('select', { cls: 'editing-toolbar-ai-card-header-select dropdown' });
        headerDropdown.options.forEach(opt => {
          const o = sel.createEl('option', { text: opt.label });
          o.value = opt.value;
          if (opt.value === headerDropdown.value) o.selected = true;
        });
        sel.addEventListener('click', (e) => e.stopPropagation());
        sel.addEventListener('change', (e) => {
          headerDropdown.onChange((e.target as HTMLSelectElement).value);
        });
      } else if (options.badge) {
        header.createDiv({ cls: 'editing-toolbar-ai-card-badge', text: options.badge });
      }

      if (options.collapsible) {
        const chevronEl = header.createDiv({ cls: 'editing-toolbar-ai-card-chevron', text: '▾' });
        chevronEl.setAttr('aria-hidden', 'true');
        chevronEl.setCssStyles({ flexShrink: '0' });
        chevronEl.setCssStyles({ width: '24px' });
        chevronEl.setCssStyles({ height: '24px' });
        chevronEl.setCssStyles({ borderRadius: '999px' });
        chevronEl.setCssStyles({ display: 'flex' });
        chevronEl.setCssStyles({ alignItems: 'center' });
        chevronEl.setCssStyles({ justifyContent: 'center' });
        chevronEl.setCssStyles({ color: 'var(--text-muted)' });
        chevronEl.setCssStyles({ background: 'var(--background-modifier-hover)' });
        chevronEl.setCssStyles({ fontSize: '18px' });
        chevronEl.setCssStyles({ fontWeight: '700' });
        chevronEl.setCssStyles({ lineHeight: '1' });
        chevronEl.setCssStyles({ transition: 'transform 0.16s ease, background-color 0.16s ease, color 0.16s ease' });

        const updateChevron = () => {
          chevronEl.style.transform = (root as HTMLDetailsElement).open ? 'rotate(180deg)' : 'rotate(0deg)';
        };
        updateChevron();
        root.addEventListener('toggle', updateChevron);
      }

      return root.createDiv('editing-toolbar-ai-card-body');
    };

    const basicBody = createCard({
      title: t('AI Editor'),
      desc: t('Enable AI editor features such as inline completion and selection rewrite.'),
      toggle: {
        value: this.plugin.settings.ai.enabled,
        onChange: async (value) => {  // eslint-disable-line @typescript-eslint/no-misused-promises -- intentional
          if (value) {
            await this.plugin.aiManager.requestEnableAIWithConsent('settings');
          } else {
            await this.plugin.aiManager.disableAI();
          }
          this.display();
        },
      },
    });

    new Setting(basicBody)
      .setName(t('Show AI Tools in Context Menu'))
      .setDesc(t('Show the AI Tools submenu in the editor right-click menu. Re-enabling AI Editor turns this on again.'))
      .addToggle((toggle) => toggle
        .setValue(this.plugin.settings.ai.showAIContextMenu !== false)
        .onChange(async (value) => {
          this.plugin.settings.ai.showAIContextMenu = value;
          await this.plugin.saveSettings();
          this.plugin.refreshAIAvailability();
          this.display();
        }));

    if (aiEnabled) {
      const accountBody = createCard({
        title: t('PKMer AI'),
        desc: t('Log in to PKMer AI to get free AI features without manual model setup.'),
        badge: this.plugin.settings.ai.pkmer.userInfo ? t('Logged in') : t('Not logged in'),
      });

      const pkmerAccountDesc = createFragment();
      pkmerAccountDesc.append(this.plugin.aiManager.getPKMerStatusText());
      if (this.plugin.settings.ai.pkmer.userInfo?.ai_quota?.quota !== undefined) {
        pkmerAccountDesc.append(' ');
        const quotaLink = createEl('a');
        quotaLink.textContent = t('More Quota');
        quotaLink.href = getPKMerAIQuotaUrl();
        quotaLink.target = '_blank';
        quotaLink.rel = 'noopener noreferrer';
        pkmerAccountDesc.appendChild(quotaLink);
      }

      new Setting(accountBody)
        .setDesc(pkmerAccountDesc)
        .addButton((button) => {
          if (this.plugin.settings.ai.pkmer.userInfo) {
            button.setButtonText(t('Logout')).onClick(async () => {
              await this.plugin.aiManager.logoutFromPKMer();
              this.display();
            });
            return;
          }

          button.setButtonText(t('Login')).setCta().onClick(async () => {
            await this.plugin.aiManager.loginWithPKMer();
            this.display();
          });
        })
        .addButton((button) => {
          if (!this.plugin.settings.ai.pkmer.userInfo) {
            button.buttonEl.setCssStyles({ display: 'none' });
            return;
          }

          button.setButtonText(t('Check Quota')).onClick(async () => {
            await this.plugin.aiManager.refreshPKMerQuota();
            this.display();
          });
        });

       

      if (!this.plugin.settings.ai.pkmer.userInfo) {
        const accountLinkNote = accountBody.createDiv({ cls: 'editing-toolbar-ai-note' });
        accountLinkNote.appendText(`${t('Need a PKMer AI account?')} `);
        const accountLink = accountLinkNote.createEl('a', { text: t('Open PKMer AI') });
        accountLink.href = getPKMerAIEntryUrl();
        accountLink.target = '_blank';
        accountLink.rel = 'noopener noreferrer';
      }

      const routeNote = accountBody.createDiv({
        cls: 'editing-toolbar-ai-note',
        text: t('Checking current AI route...'),
      });
      void this.plugin.aiManager.getProviderRouteStatusText().then((text) => {
        routeNote.setText(text);
      });
      const featuresBody = createCard({
        title: t('Editor Features'),
        desc: t('Configure inline completion and rewrite after your AI provider is ready.'),
        toggle: {
          value: this.plugin.settings.ai.enableInlineCompletion,
          onChange: async (value) => {  // eslint-disable-line @typescript-eslint/no-misused-promises -- intentional
            this.plugin.settings.ai.enableInlineCompletion = value;
            await this.plugin.saveSettings();
            this.display();
          },
        },
      });

      if (inlineCompletionEnabled) {
        new Setting(featuresBody)
          .setName(t('Completion Mode'))
          .setDesc(t('Choose whether completion is triggered manually or automatically after a short pause.'))
          .addDropdown((dropdown) => {
            dropdown
              .addOption('manual', t('Manual'))
              .addOption('auto', t('Auto'))
              .setValue(this.plugin.settings.ai.completionTrigger)
              .onChange(async (value) => {
                this.plugin.settings.ai.completionTrigger = value as 'manual' | 'auto';
                await this.plugin.saveSettings();
                this.display();
              });
          });

        if (this.plugin.settings.ai.completionTrigger === 'manual') {
          new Setting(featuresBody)
            .setName(t('Manual Completion Shortcut'))
            .setDesc(t('Default shortcut is Ctrl+J. You can customize it in Obsidian Hotkeys.'))
            .addButton((button) => {
              button.setButtonText(t('Open Hotkey Settings')).onClick(() => {
                this.app.setting.open();
                this.app.setting.openTabById('hotkeys');
              });
            });
        }

        if (autoCompletionEnabled) {
          new Setting(featuresBody)
            .setName(t('Completion Delay (ms)'))
            .setDesc(t('Delay before auto-triggering inline completion.'))
            .addText((text) => {
              text.setValue(String(this.plugin.settings.ai.completionDelay)).onChange(async (value) => {
                const parsed = Number.parseInt(value, 10);
                if (!Number.isNaN(parsed) && parsed >= 0) {
                  this.plugin.settings.ai.completionDelay = parsed;
                  await this.plugin.saveSettings();
                }
              });
            });
        }
      }




      const pkmerModelBody = createCard({
        title: t('PKMer Model'),
        desc: t('Choose models by task.'),
        headerDropdown: {
          options: [
            { value: 'smart', label: t('Default') },
            { value: 'manual', label: t('Manual') },
          ],
          value: pkmerModelRoutingMode,
          onChange: async (value) => {  // eslint-disable-line @typescript-eslint/no-misused-promises -- intentional
            this.plugin.settings.ai.pkmerModelRouting.mode = value as 'smart' | 'manual';
            await this.plugin.saveSettings();
            this.display();
          },
        },
        collapsible: true,
        open: pkmerModelRoutingMode === 'manual',
      });

      if (pkmerModelRoutingMode === 'smart') {
        const smartSummary = pkmerModelBody.createDiv({ cls: 'editing-toolbar-ai-note' });
        smartSummary.createDiv({ text: `${t('Completion')}: ${getPkmerModelLabel(resolvePKMerModelForScene(this.plugin.settings.ai, 'completion'))}` });
        smartSummary.createDiv({ text: `${t('Rewrite')}: ${getPkmerModelLabel(resolvePKMerModelForScene(this.plugin.settings.ai, 'rewrite'))}` });
        smartSummary.createDiv({ text: `${t('Reasoning')}: ${getPkmerModelLabel(resolvePKMerModelForScene(this.plugin.settings.ai, 'reasoning'))}` });
        smartSummary.createDiv({ text: `${t('Structured')}: ${getPkmerModelLabel(resolvePKMerModelForScene(this.plugin.settings.ai, 'artifact'))}` });
      } else {
        new Setting(pkmerModelBody)
          .setName(t('Completion'))
          .setDesc(t('Used for inline completion.'))
          .addDropdown((dropdown) => {
            addPkmerModelOptions(dropdown)
              .setValue(this.plugin.settings.ai.pkmerModelRouting.completion)
              .onChange(async (value: string) => {
                this.plugin.settings.ai.pkmerModelRouting.completion = value;
                await this.plugin.saveSettings();
              });
          });

        new Setting(pkmerModelBody)
          .setName(t('Rewrite'))
          .setDesc(t('Used for normal rewrite.'))
          .addDropdown((dropdown) => {
            addPkmerModelOptions(dropdown)
              .setValue(this.plugin.settings.ai.pkmerModelRouting.rewrite)
              .onChange(async (value: string) => {
                this.plugin.settings.ai.pkmerModelRouting.rewrite = value;
                await this.plugin.saveSettings();
              });
          });

        new Setting(pkmerModelBody)
          .setName(t('Reasoning'))
          .setDesc(t('Used for explain, summarize, and custom prompts.'))
          .addDropdown((dropdown) => {
            addPkmerModelOptions(dropdown)
              .setValue(this.plugin.settings.ai.pkmerModelRouting.reasoning)
              .onChange(async (value: string) => {
                this.plugin.settings.ai.pkmerModelRouting.reasoning = value;
                await this.plugin.saveSettings();
              });
          });

        new Setting(pkmerModelBody)
          .setName(t('Structured'))
          .setDesc(t('Used for frontmatter and canvas.'))
          .addDropdown((dropdown) => {
            addPkmerModelOptions(dropdown)
              .setValue(this.plugin.settings.ai.pkmerModelRouting.artifact)
              .onChange(async (value: string) => {
                this.plugin.settings.ai.pkmerModelRouting.artifact = value;
                await this.plugin.saveSettings();
              });
          });
      }

      pkmerModelBody.createDiv({
        cls: 'editing-toolbar-ai-note',
        text: t('PKMer route only.'),
      });
      const customBody = createCard({
        title: t('Custom Model (Optional)'),
        desc: t('Custom model is used automatically when PKMer AI is unavailable.'),
        toggle: {
          value: this.plugin.settings.ai.enableCustomModel,
          onChange: async (value) => {  // eslint-disable-line @typescript-eslint/no-misused-promises -- intentional
            this.plugin.settings.ai.enableCustomModel = value;
            await this.plugin.saveSettings();
            this.display();
          },
        },
      });

      if (customModelEnabled) {
        const customApiFormat = (this.plugin.settings.ai.customModel.apiFormat ?? 'openai-compatible');
        const isOllamaFormat = customApiFormat === 'ollama';
        const isGeminiFormat = customApiFormat === 'gemini';
        const customModelBaseUrl = this.plugin.settings.ai.customModel.baseUrl.trim();
        const cachedOllamaModels = isOllamaFormat && this.cachedCustomOllamaModelsBaseUrl === customModelBaseUrl
          ? this.cachedCustomOllamaModels
          : [];
        const cachedOllamaModelsError = isOllamaFormat && this.cachedCustomOllamaModelsBaseUrl === customModelBaseUrl
          ? this.cachedCustomOllamaModelsError
          : '';
        const secureStorageDesc = this.plugin.aiManager.hasSecureStorage()
          ? (this.plugin.aiManager.hasCustomModelApiKey()
            ? t('Stored securely in Obsidian secret storage.')
            : t('Will be stored securely in Obsidian secret storage.'))
          : t('Current Obsidian version does not support secure secret storage.');
        const apiKeyDesc = `${isGeminiFormat
          ? t('Required for the native Gemini API.')
          : t('Optional. Leave empty unless your server requires authentication.')} ${secureStorageDesc}`.trim();

        new Setting(customBody)
          .setName(t('Custom API Format'))
          .setDesc(t('Choose whether the custom model uses an OpenAI-compatible endpoint, the native Gemini API, or the native Ollama API.'))
          .addDropdown((dropdown) => {
            dropdown
              .addOption('openai-compatible', t('OpenAI-compatible'))
              .addOption('gemini', t('Gemini'))
              .addOption('ollama', t('Ollama'))
              .setValue(customApiFormat)
              .onChange(async (value) => {
                this.plugin.settings.ai.customModel.apiFormat = value as CustomModelApiFormat;
                await this.plugin.saveSettings();
                this.display();
              });
          });

        new Setting(customBody)
          .setName(t('Custom API Base URL'))
          .setDesc(isOllamaFormat
            ? t('Native Ollama endpoint. The root URL, /api, /api/chat, or /api/generate are all supported.')
            : isGeminiFormat
              ? t('Gemini API base URL. Example: https://generativelanguage.googleapis.com/v1beta')
              : `${t('OpenAI-compatible endpoint for your own provider.')} ${t('DeepSeek example: https://api.deepseek.com')} ${t('For DeepSeek, do not append /anthropic in OpenAI-compatible mode.')}`)
          .addText((text) => {
            const placeholder = isOllamaFormat
              ? 'http://127.0.0.1:11434'
              : isGeminiFormat
                ? 'https://generativelanguage.googleapis.com/v1beta'
                : 'https://api.deepseek.com';
            text.setPlaceholder(placeholder).setValue(this.plugin.settings.ai.customModel.baseUrl).onChange(async (value) => {
              this.plugin.settings.ai.customModel.baseUrl = value.trim();
              await this.plugin.saveSettings();
              this.updateUrlValidationNote(customBody, value.trim(), customApiFormat);
            });
            window.setTimeout(() => this.updateUrlValidationNote(customBody, customModelBaseUrl, customApiFormat), 50);
          });

        if (!isOllamaFormat) {
          const cachedModels = isGeminiFormat
            ? this.cachedCustomGeminiModels
            : this.cachedCustomOpenAIModels;
          const cachedModelsBaseUrl = isGeminiFormat
            ? this.cachedCustomGeminiModelsBaseUrl
            : this.cachedCustomOpenAIModelsBaseUrl;
          const cachedModelsError = isGeminiFormat
            ? this.cachedCustomGeminiModelsError
            : this.cachedCustomOpenAIModelsError;
          const modelsAreFresh = cachedModelsBaseUrl === customModelBaseUrl;

          const detectedModelsDesc = cachedModelsError
            ? `${t('Choose a detected model to fill the model field.')} ${cachedModelsError}`.trim()
            : t('Choose a detected model to fill the model field.');

          const baseUrlDesc = customModelBaseUrl
            ? `${t('Fetch available models from your server.')}`
            : `${t('Enter a valid API base URL first, then fetch available models.')}`;

          new Setting(customBody)
            .setName(`${t('Detected Models')} (${modelsAreFresh ? cachedModels.length : '?'})`)
            .setDesc(modelsAreFresh && cachedModels.length > 0 ? detectedModelsDesc : baseUrlDesc)
            .addDropdown((dropdown) => {
              dropdown.addOption('', t('Select a detected model'));

              if (modelsAreFresh) {
                cachedModels.forEach((modelName) => {
                  dropdown.addOption(modelName, modelName);
                });
              }

              const currentModel = this.plugin.settings.ai.customModel.model.trim();
              if (currentModel && !(modelsAreFresh && cachedModels.includes(currentModel))) {
                dropdown.addOption(currentModel, currentModel);
              }

              dropdown.setValue(modelsAreFresh && cachedModels.includes(currentModel) ? currentModel : '');
              dropdown.onChange(async (value) => {
                if (!value) {
                  return;
                }

                this.plugin.settings.ai.customModel.model = value;
                await this.plugin.saveSettings();
                this.display();
              });
            })
            .addButton((button) => {
              button.setButtonText(t('Get Models')).onClick(async () => {
                button.setDisabled(true);
                button.setButtonText(t('Loading...'));
                if (isGeminiFormat) {
                  await this.refreshCustomGeminiModels();
                } else {
                  await this.refreshCustomOpenAIModels();
                }
              });
            });
        }

        new Setting(customBody)
          .setName(t('Custom Model Name'))
          .setDesc(isGeminiFormat
            ? t('Gemini model example: gemini-2.5-flash')
            : isOllamaFormat
              ? t('Model identifier used for inline completion and rewrite requests.')
              : t('DeepSeek models: deepseek-v4-flash or deepseek-v4-pro'))
          .addText((text) => {
            const placeholder = isOllamaFormat
              ? 'qwen2.5:7b'
              : isGeminiFormat
                ? 'gemini-2.5-flash'
                : 'deepseek-v4-flash';
            text.setPlaceholder(placeholder).setValue(this.plugin.settings.ai.customModel.model).onChange(async (value) => {
              this.plugin.settings.ai.customModel.model = value.trim();
              await this.plugin.saveSettings();
            });
          });

        if (isOllamaFormat) {
          const detectedModelsDesc = cachedOllamaModelsError
            ? `${t('Choose a detected Ollama model to fill the model field.')} ${cachedOllamaModelsError}`.trim()
            : t('Choose a detected Ollama model to fill the model field.');

          new Setting(customBody)
            .setName(t('Detected Ollama Models'))
            .setDesc(cachedOllamaModels.length > 0 ? detectedModelsDesc : t('Fetch available models from your Ollama service.'))
            .addDropdown((dropdown) => {
              dropdown.addOption('', t('Select a detected model'));

              cachedOllamaModels.forEach((modelName) => {
                dropdown.addOption(modelName, modelName);
              });

              const currentModel = this.plugin.settings.ai.customModel.model.trim();
              if (currentModel && !cachedOllamaModels.includes(currentModel)) {
                dropdown.addOption(currentModel, currentModel);
              }

              dropdown.setValue(cachedOllamaModels.includes(currentModel) ? currentModel : '');
              dropdown.onChange(async (value) => {
                if (!value) {
                  return;
                }

                this.plugin.settings.ai.customModel.model = value;
                await this.plugin.saveSettings();
                this.display();
              });
            })
            .addButton((button) => {
              button.setButtonText(t('Refresh')).onClick(async () => {
                button.setDisabled(true);
                button.setButtonText(t('Loading...'));
                await this.refreshCustomOllamaModels();
              });
            });
        }

        new Setting(customBody)
          .setName(isGeminiFormat ? t('Gemini API Key') : t('Custom API Key'))
          .setDesc(apiKeyDesc)
          .addText((text) => {
            text.inputEl.type = 'password';
            text.setPlaceholder(this.plugin.aiManager.hasCustomModelApiKey()
              ? t('Stored securely')
              : isGeminiFormat ? t('Required') : t('Optional'))
            text.setValue('').onChange(async (value) => {
              if (value.trim()) {
                this.plugin.aiManager.saveCustomModelApiKey(value);
              } else {
                this.plugin.aiManager.clearCustomModelApiKey();
              }
              await this.plugin.saveSettings();
            });
          })
          .addButton((button) => {
            button.setButtonText(t('Clear')).onClick(async () => {
              this.plugin.aiManager.clearCustomModelApiKey();
              await this.plugin.saveSettings();
              this.display();
            });
          });

        new Setting(customBody)
          .setName(t('Test Connection'))
          .setDesc(t('Send a lightweight request to verify your custom model settings.'))
          .addButton((button) => {
            button.setButtonText(t('Test Connection')).onClick(async () => {
              button.setDisabled(true);
              button.setButtonText(t('Testing...'));
              try {
                await this.plugin.aiManager.testCustomModelConnection();
              } finally {
                button.setDisabled(false);
                button.setButtonText(t('Test Connection'));
              }
            });
          });

        const moreOptions = customBody.createEl('details', { cls: 'editing-toolbar-ai-inline-disclosure' });
        moreOptions.createEl('summary', { cls: 'editing-toolbar-ai-inline-summary', text: t('More Options') });
        const moreOptionsBody = moreOptions.createDiv('editing-toolbar-ai-inline-body');

        new Setting(moreOptionsBody)
          .setName(t('Temperature'))
          .setDesc(t('Lower values are more stable; higher values are more creative.'))
          .addText((text) => {
            text.setValue(String(this.plugin.settings.ai.customModel.temperature)).onChange(async (value) => {
              const parsed = Number.parseFloat(value);
              if (!Number.isNaN(parsed) && parsed >= 0) {
                this.plugin.settings.ai.customModel.temperature = parsed;
                await this.plugin.saveSettings();
              }
            });
          });
      }

      const frontmatterPrompt = this.plugin.settings.ai.frontmatterPrompt || createDefaultFrontmatterPromptSettings();
      this.plugin.settings.ai.frontmatterPrompt = frontmatterPrompt;
      const frontmatterBody = createCard({
        title: t('Frontmatter Generation'),
        desc: t('Choose whether frontmatter is generated automatically from folder patterns or with a custom prompt.'),
        collapsible: true,
        open: frontmatterPrompt.mode === 'custom',
      });

      new Setting(frontmatterBody)
        .setName(t('Frontmatter Mode'))
        .setDesc(t('Auto mode detects sibling-note frontmatter conventions. Custom mode applies your property list and prompt template.'))
        .addDropdown((dropdown) => {
          dropdown
            .addOption('auto', t('Auto detect from folder'))
            .addOption('custom', t('Custom prompt'))
            .setValue(frontmatterPrompt.mode || 'auto')
            .onChange(async (value) => {
              this.plugin.settings.ai.frontmatterPrompt.mode = value === 'custom' ? 'custom' : 'auto';
              await this.plugin.saveSettings();
              this.display();
            });
        });

      if (frontmatterPrompt.mode !== 'custom') {
        frontmatterBody.createDiv({
          cls: 'editing-toolbar-ai-note',
          text: t('Auto mode will follow frontmatter keys and examples from sibling notes in the same folder.'),
        });
      } else {
        const frontmatterVariablesInfo = frontmatterBody.createDiv({ cls: 'setting-item-description' });
        frontmatterVariablesInfo.setCssStyles({ marginBottom: '12px' });
        frontmatterVariablesInfo.setCssStyles({ padding: '8px 12px' });
        frontmatterVariablesInfo.setCssStyles({ background: 'var(--background-secondary)' });
        frontmatterVariablesInfo.setCssStyles({ borderRadius: '6px' });
        frontmatterVariablesInfo.setCssStyles({ fontSize: '12px' });
        safeSetInnerHTML(frontmatterVariablesInfo, [
          '<strong>' + t('Available Variables') + ':</strong><br>',
          '<code>{note}</code> - ' + t('Full document content') + ' | ',
          '<code>{properties}</code> - ' + t('Property List') + ' | ',
          '<code>{language}</code> - ' + t('Output Language'),
        ].join(''));

        new Setting(frontmatterBody)
          .setName(t('Property List'))
          .setDesc(t('One YAML property per line. Add a short instruction after a colon.'))
          .addTextArea((text) => {
            text
              .setValue(frontmatterPrompt.properties)
              .onChange(async (value) => {
                this.plugin.settings.ai.frontmatterPrompt.properties = value;
                await this.plugin.saveSettings();
              });
            text.inputEl.setCssStyles({ width: '100%' });
            text.inputEl.setCssStyles({ minHeight: '100px' });
          });

        new Setting(frontmatterBody)
          .setName(t('Output Language'))
          .setDesc(t('Use "auto" to follow the current note language, or enter a specific language.'))
          .addText((text) => {
            text
              .setPlaceholder('auto')
              .setValue(frontmatterPrompt.language)
              .onChange(async (value) => {
                this.plugin.settings.ai.frontmatterPrompt.language = value.trim() || 'auto';
                await this.plugin.saveSettings();
              });
          });

        new Setting(frontmatterBody)
          .setName(t('Prompt Template'))
          .setDesc(t('Available placeholders: {note}, {properties}, {language}.'))
          .addTextArea((text) => {
            text
              .setValue(frontmatterPrompt.prompt)
              .onChange(async (value) => {
                this.plugin.settings.ai.frontmatterPrompt.prompt = value;
                await this.plugin.saveSettings();
              });
            text.inputEl.setCssStyles({ width: '100%' });
            text.inputEl.setCssStyles({ minHeight: '180px' });
          });

        new Setting(frontmatterBody)
          .addButton((button) => {
            button
              .setButtonText(t('Reset Frontmatter Prompt'))
              .onClick(async () => {
                this.plugin.settings.ai.frontmatterPrompt = createDefaultFrontmatterPromptSettings();
                await this.plugin.saveSettings();
                new Notice(t('Frontmatter prompt reset to default'));
                this.display();
              });
          });
      }
      const templatesBody = createCard({
        title: t('Custom Prompt Templates'),
        desc: t('Manage quick-access templates for custom AI prompts'),
        collapsible: true,
        open: true,
      });

      const variablesInfo = templatesBody.createDiv({ cls: 'setting-item-description' });
      variablesInfo.setCssStyles({ marginBottom: '12px' });
      variablesInfo.setCssStyles({ padding: '8px 12px' });
      variablesInfo.setCssStyles({ background: 'var(--background-secondary)' });
      variablesInfo.setCssStyles({ borderRadius: '6px' });
      variablesInfo.setCssStyles({ fontSize: '12px' });
      safeSetInnerHTML(variablesInfo, `
        <strong>${t('Available Variables')}:</strong><br>
        <code>{{selection}}</code> - ${t('Selected text')} |
        <code>{{file:path}}</code> - ${t('Document path')} |
        <code>{{file:content}}</code> - ${t('Full document content')}<br>
        <code>{{date}}</code> - ${t('Date')} |
        <code>{{time}}</code> - ${t('Time')} |
        <code>{{datetime}}</code> - ${t('Date and time')} |
        <code>{{vault:name}}</code> - ${t('Vault name')}<br>
        <strong>${t('Linked note references')}:</strong> ${t('Use [[note name]] to reference the content of other notes.')}
      `);

      const templates = this.plugin.settings.ai.customPromptTemplates || [];
      templates.forEach((template, index) => {
        new Setting(templatesBody)
          .setName(template.name)
          .setDesc(template.prompt.length > 80 ? template.prompt.substring(0, 80) + '...' : template.prompt)
          .addButton((button) => {
            button
              .setButtonText(t('Edit'))
              .onClick(() => {
                this.openTemplateEditor(template, index);
              });
          })
          .addButton((button) => {
            button
              .setButtonText(t('Delete'))
              .setWarning()
              .onClick(async () => {
                this.plugin.settings.ai.customPromptTemplates.splice(index, 1);
                await this.plugin.saveSettings();
                this.display();
              });
          });
      });

      new Setting(templatesBody)
        .addButton((button) => {
          button
            .setButtonText(t('Reset Default Templates'))
            .setWarning()
            .onClick(() => {
              ConfirmModal.show(this.app, {
                title: t('Reset Default Templates'),
                message: t('Replace all custom prompt templates with the defaults for the current language? This cannot be undone.'),
                confirmText: t('Reset Default Templates'),
                onConfirm: async () => {
                  this.plugin.settings.ai.customPromptTemplates = getDefaultCustomPromptTemplates();
                  await this.plugin.saveSettings();
                  new Notice(t('Custom prompt templates reset to current language defaults.'));
                  this.display();
                },
              });
            });
        })
        .addButton((button) => {
          button
            .setButtonText(t('Add Template'))
            .setCta()
            .onClick(() => {
              this.openTemplateEditor(null, -1);
            });
        });
    }
  }

  private openTemplateEditor(template: CustomPromptTemplate | null, index: number): void {
    const modal = new Modal(this.app);
    modal.titleEl.setText(template ? t('Edit Template') : t('Add Template'));

    const { contentEl } = modal;
    let nameValue = template?.name || '';
    let promptValue = template?.prompt || '';

    new Setting(contentEl)
      .setName(t('Template Name'))
      .addText((text) => {
        text
          .setPlaceholder(t('Enter template name'))
          .setValue(nameValue)
          .onChange((value) => {
            nameValue = value;
          });
        text.inputEl.setCssStyles({ width: '100%' });
      });

    new Setting(contentEl)
      .setName(t('Prompt Content'))
      .addTextArea((text) => {
        text
          .setPlaceholder(t('Enter prompt content'))
          .setValue(promptValue)
          .onChange((value) => {
            promptValue = value;
          });
        text.inputEl.setCssStyles({ width: '100%' });
        text.inputEl.setCssStyles({ minHeight: '120px' });
      });

    new Setting(contentEl)
      .addButton((button) => {
        button
          .setButtonText(t('Cancel'))
          .onClick(() => {
            modal.close();
          });
      })
      .addButton((button) => {
        button
          .setButtonText(t('Save'))
          .setCta()
          .onClick(async () => {
            if (!nameValue.trim() || !promptValue.trim()) {
              new Notice(t('Template name and content cannot be empty'));
              return;
            }
        // 新增时检查上限
            if (index < 0 && this.plugin.settings.ai.customPromptTemplates.length >= 9) {
              new Notice(t('Maximum 10 templates allowed'));
              return;
            }
            const newTemplate = {
              id: template?.id || `template-${Date.now()}`,
              name: nameValue.trim(),
              prompt: promptValue.trim(),
              icon: template?.icon || 'lucide-sparkles',
            };

            if (index >= 0) {
              this.plugin.settings.ai.customPromptTemplates[index] = newTemplate;
            } else {
              this.plugin.settings.ai.customPromptTemplates.push(newTemplate);
            }

            await this.plugin.saveSettings();
            modal.close();
            this.display();
          });
      });

    modal.open();
  }

  // 添加导入导出设置显示方法
  private displayImportExportSettings(containerEl: HTMLElement): void {
    // 添加样式
    const importExportContainer = containerEl.createDiv('import-export-container');
    importExportContainer.setCssStyles({ padding: '16px' });
    importExportContainer.setCssStyles({ borderRadius: '8px' });
    importExportContainer.setCssStyles({ backgroundColor: 'var(--background-secondary)' });
    importExportContainer.setCssStyles({ marginBottom: '20px' });
    // 导出设置
    new Setting(importExportContainer)
      .setName(t('Export Configuration'))
      .setDesc(t('Export your toolbar configuration to share with others.'))
      .addButton(button => button
        .setButtonText(t('Export'))
        .setCta()
        .onClick(() => {
          new ImportExportModal(this.app, this.plugin, 'export').open();
        })
      );
    // 导入设置
    new Setting(importExportContainer)
      .setName(t('Import Configuration'))
      .setDesc(t('Import toolbar configuration from JSON.'))
      .addButton(button => button
        .setButtonText(t('Import'))
        .setCta()
        .onClick(() => {
          new ImportExportModal(this.app, this.plugin, 'import').open();
        })
      );
    // 添加说明
    const infoDiv = containerEl.createDiv('import-export-info');
    infoDiv.setCssStyles({ marginTop: '20px' });
    infoDiv.setCssStyles({ padding: '16px' });
    infoDiv.setCssStyles({ borderRadius: '8px' });
    infoDiv.setCssStyles({ backgroundColor: 'var(--background-secondary)' });
    const usageHeading = new Setting(infoDiv).setName(t('Usage Instructions')).setHeading();
    usageHeading.nameEl.addClass('import-export-heading');
    usageHeading.nameEl.setCssStyles({ marginTop: '0' });

    const ul = infoDiv.createEl('ul');
    ul.setCssStyles({ paddingLeft: '20px' });
    ul.createEl('li', { text: t('Export: Generate a JSON configuration that you can save or share.')});
    ul.createEl('li', { text: t('Import: Paste a previously exported JSON configuration.')});
    // 添加社区分享链接
    const communityDiv = containerEl.createDiv('community-share-container');
    communityDiv.setCssStyles({ marginTop: '20px' });
    communityDiv.setCssStyles({ padding: '16px' });
    communityDiv.setCssStyles({ borderRadius: '8px' });
    communityDiv.setCssStyles({ backgroundColor: 'rgba(var(--color-green-rgb), 0.1)' });
    communityDiv.setCssStyles({ border: '1px solid rgba(var(--color-green-rgb), 0.3)' });
    const communityHeading = new Setting(communityDiv).setName(t('Join the Community')).setHeading();
    communityHeading.nameEl.addClass('community-heading');
    communityHeading.nameEl.setCssStyles({ marginTop: '0' });

    const shareLink = communityDiv.createEl('p');
    safeSetInnerHTML(shareLink, t('Share your toolbar settings and styles in our') + ' <a href="https://github.com/PKM-er/obsidian-editing-toolbar/discussions/categories/show-and-tell" target="_blank" rel="noopener noreferrer">Show and Tell</a> ');
    communityDiv.createEl('p', {
      text: t('Get inspired by what others have created or showcase your own customizations.')
    });
    // 添加警告
    const warningDiv = containerEl.createDiv('import-export-warning');
    warningDiv.setCssStyles({ marginTop: '20px' });
    warningDiv.setCssStyles({ padding: '16px' });
    warningDiv.setCssStyles({ borderRadius: '8px' });
    warningDiv.setCssStyles({ backgroundColor: 'rgba(var(--color-red-rgb), 0.1)' });
    warningDiv.setCssStyles({ border: '1px solid rgba(var(--color-red-rgb), 0.3)' });
    warningDiv.createEl('p', {
      text: t('Warning: Importing configuration will overwrite your current settings. Consider exporting your current configuration first as a backup.'),
      cls: 'warning-text'
    }).setCssStyles({ margin: '0' });
  }
  private aestheticStyleMap: { [key: string]: string } = {
    default: "editingToolbarDefaultAesthetic",
    tiny: "editingToolbarTinyAesthetic",
    glass: "editingToolbarGlassAesthetic",
    custom: "editingToolbarCustomAesthetic",
    top: "top",
    following: "editingToolbarFlex",
    fixed: "fixed",
  };
  private applyAestheticStyle(element: HTMLElement, aestheticStyle: string, positionStyle: string) {
    // 移除所有美观风格类
    Object.values(this.aestheticStyleMap).forEach(className => {
      element.removeClass(className);
    });
    // 添加当前选择的美观风格类
    const selectedAestheticClass = this.aestheticStyleMap[aestheticStyle] || this.aestheticStyleMap.default;
    element.addClass(selectedAestheticClass);
    // 添加位置样式类
    const positionClass = this.aestheticStyleMap[positionStyle] || this.aestheticStyleMap.top; // 默认使用 top 样式
    element.addClass(positionClass);
  }
  // 辅助函数：根据类型获取命令数组
  private getCommandsArrayByType(type: string) {
    switch (type) {
      case 'following':
        return this.plugin.settings.followingCommands;
      case 'top':
        return this.plugin.settings.topCommands;
      case 'fixed':
        return this.plugin.settings.fixedCommands;
      case 'mobile':
        return this.plugin.settings.mobileCommands;
      default:
        return this.plugin.settings.menuCommands;
    }
  }
}
