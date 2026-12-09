# Changelog

## 4.1.16 (2026-12-09)
### 修复二级菜单项 hover 无高亮背景
.menu-item 的 background-color: transparent 规则（含 :not(.editingToolbar-Divider-Line)）
优先级高于通用的 button:hover 背景规则，导致 H1/H5 等二级菜单项悬停时始终透明。
将透明背景限定为 :not(:hover)，悬停时交还给 hover 规则。实测 Obsidian 1.15.1：
悬停 H1 背景变为主题的 --background-modifier-hover 色，未悬停时仍透明。
### 对齐折叠下拉项的 display 收起延迟到 300ms，修复色板在按钮与面板之间丢失 hover（#397/#399）
PR #400 给色板加了 300ms 的 visibility 宽限期，但 #379 的折叠项 display:none
延迟只有 150ms，面板会先塌缩成 0 尺寸、指针无法再 hover 回来。把延迟对齐到
300ms 后，慢速斜向移动进入色块时面板保持展开。实测 Obsidian 1.15.1：12 步
斜向移动全程 visible，色块可点击。
### 修复表格单元格选区时跟随工具栏定位错误（#401，感谢 @Zombiehamser）
### 修复顶部/跟随工具栏色板 hover 间隙导致面板消失（#399/#397，感谢 @Zombiehamser）
* fix: keep following toolbar color palettes open on hover
* fix: keep top toolbar color palettes open on hover


## 4.1.16 (2026-12-09)
### 修复顶部/跟随工具栏的色板在鼠标移向色块时提前关闭（issue #397、#399）
- 色板与触发按钮之间存在间隙，指针经过间隙时按钮丢失 :hover，面板随即收起。
  现在色板对齐按钮下沿、按钮位于工具栏两端时向内对齐，并保留 300ms 关闭宽限期
- 同时把折叠下拉项的 display:none 收起延迟从 150ms 对齐到 300ms：此前面板会先
  塌缩成 0 尺寸，300ms 的宽限期形同虚设，慢速斜向移动仍会失败
- 实测 Obsidian 1.15.1：12 步慢速斜向移动到色块，面板全程保持展开，色块可点击
- 感谢 @Zombiehamser（PR #400）
### 修复表格单元格内选中文本时跟随工具栏定位错误（issue #401）
- 表格单元格有独立的 CodeMirror 编辑器，主编辑器报告的是整个表格 widget 的
  边界，导致工具栏出现在远离选区的位置甚至越出窗口
- 现在对单元格内选区使用单元格视图的真实坐标，优先放在选区上方、空间不足时
  放到下方，并约束在编辑区/窗口范围内
- 感谢 @Zombiehamser（PR #402）
### 修复二级菜单项悬停时没有高亮背景
- `.menu-item` 的 `background-color: transparent` 规则优先级高于通用的
  `button:hover` 背景规则，H1/H5 等子菜单项悬停时始终透明
- 透明背景现在只作用于未悬停状态，悬停时恢复主题的 hover 高亮色

## 4.1.15 (2026-12-03)
### 修复失焦隐藏工具栏引发的正文跳动（#391）与 popout 工具栏消失（#393）
- 取消窗口 blur 时隐藏工具栏：顶部工具栏是流内元素，display:none 会移除其
  占位高度，导致正文上移/回落（#391）；且 blur 作用于所有文档，popout 窗口
  的工具栏会被隐藏且等不到主窗口的 focus 事件恢复（#393）
- 失焦时改为仅内联隐藏下拉菜单内容（绝对定位、不影响工具栏占位），聚焦时
  移除内联样式交还 :hover；只操作主文档，popout 不受影响
- 保留 beforeunload 隐藏作为退出路径的兜底，并增加退出被取消时 5 秒后恢复
  显示的保险
- 配合已合并的 #379（折叠下拉项 display:none），快照即使包含工具栏也能被
  正确解析，不再散落（#377）
### 修复启动快照解析导致的工具栏散落：折叠下拉菜单项移出布局（#377，感谢 @hamzamrtn）
合并 PR #379：折叠状态的下拉菜单项使用 display:none（延迟 0.15s），避免 <button> 内嵌 <button> 的非法结构进入 Obsidian 1.15 启动快照，从而修复'禁用状态启动→中途启用→重启'路径下的按钮散落。


## 4.1.15 (2026-12-03)
### 修复窗口失焦时顶部工具栏隐藏导致的正文跳动（issue #391）
- 顶部工具栏是流内元素，失焦时 `display:none` 会移除它占用的高度，正文随之上移、
  聚焦后又回落。现在失焦不再隐藏工具栏本身，只内联隐藏绝对定位的下拉菜单内容
  （不影响工具栏占位），聚焦时移除内联样式交还 `:hover`
### 修复 popout 窗口的工具栏在切回主窗口后消失（issue #393）
- 原失焦处理器会隐藏所有文档（含 popout）的工具栏，而 focus 监听只注册在主窗口，
  popout 永远等不到恢复。现在失焦不隐藏工具栏，且只操作主文档；popout 不受影响
### 采纳 #379：折叠下拉项移出布局，修复启动快照解析导致的按钮散落（issue #377）
- 折叠的下拉菜单此前保留布局盒，序列化后 `<button class="menu-item">` 内嵌在
  外层 `<button>` 中（非法 HTML），快照 iframe 重新解析时结构崩坏、按钮散落到
  各工作区容器，即"禁用状态启动→中途启用→重启"仍复现的路径
- 折叠状态下拉项改为 `display:none`（延迟 0.15s），序列化时被跳过，快照可正确
  解析；感谢 @hamzamrtn 的根因分析与修复
- beforeunload 隐藏保留为退出路径兜底，并增加"退出被取消时 5 秒后恢复显示"的保险

## 4.1.14 (2026-11-20)
### 修复禁用→重新启用插件后首次重启仍出现快照按钮散落（issue #376 跟进）
- 会话中途禁用再重新启用插件，会把重新注册的 beforeunload 隐藏监听排到
  Obsidian 快照保存监听之后：退出时快照先序列化（工具栏仍可见），隐藏随后
  才执行，导致首次重启的启动画面再次出现按钮散落；之后的会话在启动时注册、
  顺序恢复正确，所以不再复现
- 修复：beforeunload 钩子按窗口只注册一次（__editingToolbarSnapshotHook
  标记），跨禁用/启用周期保留、不随插件卸载移除，保证始终先于快照序列化；
  钩子为纯 DOM 操作，插件禁用状态下触发为无害空操作
- 生产构建不再内联 sourcemap：base64 映射约占产物一半（1.67MB→834KB），
  降低每次插件加载（启动/重新启用）时渲染进程的解析成本


## 4.1.14 (2026-11-20)
### 修复"禁用并重新启用插件"后首次重启仍出现启动画面按钮散落（issue #376 跟进）
- 会话中途禁用再重新启用插件，会把重新注册的 beforeunload 隐藏监听排到
  Obsidian 快照保存监听之后：退出时快照先序列化（工具栏仍可见），隐藏随后才
  执行，导致首次重启的启动画面再次出现按钮散落；之后的会话在启动时注册、
  顺序恢复正确，所以不再复现
- 修复：beforeunload 钩子按窗口只注册一次，跨禁用/启用周期保留、不随插件
  卸载移除，保证始终先于快照序列化；插件禁用状态下触发为无害空操作
### 生产构建移除内联 sourcemap
- base64 内联映射约占产物一半（1.67MB → 834KB），降低每次插件加载
  （启动/重新启用）时渲染进程的解析成本

## 4.1.13 (2026-11-19)
### 修复 Obsidian 1.15.1 启动画面中工具栏按钮散落错位（issue #376）
- 1.15.1 移除启动画面后，改为在退出/失焦时把当前 DOM 序列化为启动快照，
  下次启动以冻结 iframe 先行展示。快照序列化器只保留有布局盒的元素，且
  iframe 解析序列化 DOM 时会破坏工具栏的嵌套结构：按钮被重新挂载到各工作区
  容器、脱离 bar 的 visibility 继承，冻结画面上按钮散落错位，启动完成后恢复
- 修复：beforeunload（插件监听注册早于 Obsidian 的快照保存监听）与窗口 blur
  时将工具栏设为 display:none——序列化器跳过无布局盒的整棵子树，工具栏不再
  进入快照；focus 时恢复布局盒与可见性
- 工具栏创建延后到工作区真正揭示（app-container 移除 mod-starting）之后，
  避免在启动揭示窗口内改动视图 DOM
- 溢出分割（自动收缩第二排）改用按钮真实渲染宽度计算，创建后绘制前复核一次：
  首帧即正确分割，个别按钮不再先挤在主栏尾部
- 启动时不再无条件派发 editingToolbar-NewCommand；设置页仅在真正打开时重建 UI
- 实测（Obsidian 1.15.1 + CDP 冷启动）：快照 iframe 中工具栏元素为 0，揭示后
  工具栏首帧即正确分割；失焦/聚焦与最小化/恢复正常
### 整理 4.1.12 发布说明并修正发布流水线的提交过滤
- CHANGELOG 的 4.1.12 段去掉混入的上一次 CI 回推提交条目
- release.yml 的过滤规则补上 "### " 前缀（git log 输出带该前缀，原有规则从未命中，
  导致每次发布说明都会多一条 "Update manifest.json and CHANGELOG.md for version x"）
- 同时覆盖 "Update manifest.json, package.json and versions.json" 这种写法


## 4.1.13 (2026-11-20)
### 修复 Obsidian 1.15.1 启动画面中工具栏按钮散落错位（issue #376）
- 1.15.1 移除启动画面后，改为在退出/失焦时把当前 DOM 序列化为启动快照，
  下次启动以冻结 iframe 先行展示。快照序列化器只保留有布局盒的元素，且
  iframe 解析序列化 DOM 时会破坏工具栏的嵌套结构：按钮被重新挂载到各工作区
  容器、脱离 bar 的 visibility 继承，冻结画面上按钮散落错位，启动完成后恢复
- 修复：beforeunload（插件监听注册早于 Obsidian 的快照保存监听）与窗口 blur
  时将工具栏设为 display:none——序列化器跳过无布局盒的整棵子树，工具栏不再
  进入快照；focus 时恢复布局盒与可见性
- 工具栏创建延后到工作区真正揭示（app-container 移除 mod-starting）之后，
  避免在启动揭示窗口内改动视图 DOM
- 溢出分割（自动收缩第二排）改用按钮真实渲染宽度计算，创建后绘制前复核一次：
  首帧即正确分割，个别按钮不再先挤在主栏尾部
- 启动时不再无条件派发 editingToolbar-NewCommand；设置页仅在真正打开时重建 UI
- 实测（Obsidian 1.15.1 + CDP 冷启动）：快照 iframe 中工具栏元素为 0，揭示后
  工具栏首帧即正确分割；失焦/聚焦与最小化/恢复正常

## 4.1.12 (2026-11-05)
### Update manifest.json, package.json and versions.json for version 4.1.12
### 移动端可点按接受 AI 行内补全
- 手机/平板没有 Tab 键，此前提示只有"按 Tab 接受补全"，移动端实际无法接受补全
- 提示现在可点击/点按：pointerdown 与 touchend 两条路径均可接受补全（捕获阶段 +
  preventDefault，避免 CodeMirror 移动光标导致补全被清空）
- 移动端提示常驻显示（不再受"已学会"标记影响——它是移动端唯一入口），文案改为
  "点按接受补全" / "Tap to accept"，并加大点击区域（min-height 28px、4px 10px 内边距）
- .cm-ai-ghost-text 保持 pointer-events: none（避免幽灵文本挡住输入），仅提示自身恢复 auto
- 桌面行为不变：Tab 仍可接受、提示在首次接受后隐藏；提示显示时同样可以点击
- 实测（Obsidian 1.14.5）：桌面点击提示成功插入补全、Tab 路径正常；移动端分支
  （沙盒强制 isMobileApp）文案/常驻/样式正确，点按可接受
### 修复安卓上 AI 自定义改写面板发送按钮点按无效（issue #344）
- 面板为 position:fixed 且监听 scroll/resize 重定位；安卓软键盘 pan 会触发
  scroll，若重定位恰好落在 touchstart 与合成 click 之间，这次点按会被系统
  取消——用户只看到 hover 高亮，不发送（issue 报告的现象）
- touch 事件的 target 固定在 touchstart 的元素上，不受面板移动影响；现在
  发送按钮增加 touchend 直发（preventDefault 防止合成 click 重复提交）
- 桌面 click 路径保持不变
- 实测（CDP 模拟点按序列）：面板在按下与抬起之间移位 120px 时，click 路径
  点按丢失（无任何信号），touchend 路径正常到达提交；不移动时桌面 click 正常
### 修复设置页标题头部贴顶错位（issue #373）
- 1.13+ 声明式根节点把 settingEl 的内联 padding 设为 0（旧版设置界面需要），
  但新版设置每行都是带内边距的卡片，导致插件标题贴着卡片上边缘、没有上内边距
- 现在保留渲染器自带的行内边距，标题与新设置界面的其它行对齐
- 已在 Obsidian 1.14.5 实测：标题垂直居中、卡片间距与原生设置行一致


## 4.1.11 (2026-10-24)
### Update manifest.json, package.json and versions.json for version 4.1.11
### 修复 #371/#372 设置页主题下拉与取色器循环崩溃、#367 清除格式残留彩色高亮 emoji、#365 更新日志按语言显示
- Toolbar Theme 下拉按存储颜色反查预设名，不再跳回禁用的 Custom Theme；
  Default/Tiny/Glass 清除颜色覆盖并还原 CSS 变量
- pickr save 颜色未变时忽略，打断 save→display→重建 死循环；
  取消初始化动画帧时同时覆盖主窗口与设置窗口；实例方法销毁后 no-op
- 清除格式 / 复制纯文本一并去掉 == 后的 1.14 颜色 emoji
- 更新弹窗与完整日志链接：中文读 CHANGELOG.md，其他语言读 CHANGELOG-en.md
### 整理 4.1.10 CHANGELOG：只保留本次发布条目
### Update manifest.json and CHANGELOG.md for version 4.1.10


## 4.1.11 (2026-10-24)
### 修复外观设置"Toolbar Theme"下拉框跳回禁用的 Custom Theme（issue #371、#372）
- 预设主题（┌ Light ~ └ Elegant）存储时写的是 aestheticStyle='custom'+具体颜色，
  下拉框直接回读就会落在被禁用的 "Custom Theme" 上；现在显示时按存储的颜色反查回预设名，
  只有颜色对不上任何预设（用户手动改过色）才显示 Custom Theme
- 选择 Default / Tiny / Glass 时清除 bucket 里的自定义颜色覆盖，并把
  --editing-toolbar-background-color / --editing-toolbar-icon-color 两个 CSS 变量还原为
  styles.css 默认值，预览和取色器不再停留在上一次的自定义颜色
### 修复设置页取色器报错刷屏与无限重渲染循环（issue #371、#372）
- 取色器 save 事件此前无条件重渲染整个设置页；设置窗口不产帧（遮挡的独立窗口）时
  pickr 会重放初始化并发未改色的 save，重建取色器又触发 save，陷入死循环
  （每秒重建页面十余次，下拉框无法点击）。现在颜色未变化时直接忽略 save
- 取消待处理动画帧时同时覆盖主窗口与设置窗口：pickr 打包产物是裸 requestAnimationFrame，
  回调固定排在主窗口，只取消设置窗口会留下残留回调
- pickr 实例销毁后（字段全部置 null）残留回调每帧抛
  "Cannot read properties of null (reading 'interaction')"；现在实例方法统一加防护，
  销毁后一律 no-op，destroy/destroyAndRemove 幂等
### 清除格式支持 Obsidian 1.14 彩色高亮的颜色 emoji（issue #367）
- 1.14 的高亮颜色以 == 后的颜色 emoji 承载（如 ==🟠文字==），清除格式此前留下
  🟠文字；现在一并去掉颜色 emoji，结果为 文字
- "复制为纯文本"同样处理
### 更新日志按 Obsidian 语言显示（issue #365）
- 更新弹窗与"查看完整更新日志"按钮：中文读 CHANGELOG.md，其他语言读新增的
  CHANGELOG-en.md（英文版），英文版加载失败自动回退中文版

## 4.1.10 (2026-10-09)
### Update manifest.json and versions.json for version 4.1.10
### 修复背景色调色板"半透明色"一行有两个相同的绿色（issue #358）
- rgba(3, 135, 102, 0.2) 连续出现两次（自初版就存在），第 6 格改为
  rgba(0, 176, 80, 0.2)，与字体色板的绿色 / 青色序列对齐
### 修复工具栏色板跳转设置项失效（含 AI 面板的设置按钮）
- 旧实现点的是插件自带标签条 .editing-toolbar-tabs，1.13 改版后该标签条已不存在，
  所以既不切页也不高亮
- 改用 1.13 的页面跳转（getElementForDefinition + 点击页面项），旧版标签条保留为回退；
  跳转后把目标行滚动到可视区并加 toolbar-cta 高亮
- 同一问题也影响 AI 提示面板右上角的"设置"按钮（原来也去点旧标签条的 AI 页），一并修复
- 已在 1.13.4 实测：背景色板 → 常规页「🎨 设置自定义背景」高亮；字体色板 →
  「🖌️ 设置自定义字体颜色」高亮；AI 面板 → AI 页
### 修复设置页颜色弹窗无法关闭 + 自定义色不同步（含 pickr 初始化）
- 颜色选择弹窗点 Save / Cancel 关不掉：插件用的 pickr 分支自身在 Save 时不会关闭
  （!this.applyColor() 永远为假，hide() 不可达），Cancel 只派发事件不关闭；而它
  "点击外部关闭"的监听绑在主窗口 document 上，1.13 设置是独立窗口时该兜底也失效。
  现在 Save / Cancel 都显式关闭弹窗，并把"点击弹窗外关闭"补绑到设置窗口
- 自定义背景色 / 字体色改完工具栏调色板不同步：工具栏调色板是构建时把
  custom_bg1..5 / custom_fc1..5 写进色块 HTML 的，改完没有重建工具栏，所以一直是
  旧色。现在保存后直接重建工具栏（不重渲染设置页，实测同步耗时约 8ms）
- 1.13 声明式渲染路径下 .custom_bg / .custom_font 类从没被加上：5 个色块竖着堆叠、
  布局 CSS 失效（顶部工具栏"自定义字体颜色"的跳转高亮也依赖该类）；render 里显式补类名
- pickr 初始化依赖 requestAnimationFrame，窗口被遮挡 / 不产生帧时该帧永不到来，
  pickr 会一直处于"初始化中"并吞掉所有 save/change 事件——表现为选完颜色（色块看起来
  变了）但设置没保存、其他位置也不更新；现在建实例时直接完成初始化（取消待处理帧 →
  应用默认色 → 定位 → 置位 → 派发 init）
### 修复 1.13 设置页命令无法拖动排序的问题
- 根因：saveSettings() 里的 syncAIToolbarCommandVisibility() 每次都把 AI 命令
  从列表里删掉再 unshift 回第 0 位，于是"拖 AI 按钮"或"把别的命令拖到 AI 前面"
  都会被静默还原，用户看到的就是拖了没反应
- 改为已存在就保留原对象与原位置，只在缺失时补到最前；顺带修好了 AI 按钮
  改名 / 换图标会被覆盖的问题
- 已在 Obsidian 1.13.4 设置窗口实测：把 AI 工具行拖到第 3 位，界面与 data.json
  都保持新顺序，重载插件后依然保持

## 4.1.9 (2026-10-07)
### Update manifest.json and versions.json for version 4.1.9
### 修复 AI 自定义改写面板无法打开的问题
- 面板类操作（自定义改写 / Canvas 提示）不再受 provider 登录态检查拦截，直接打开；
  provider 检查仅保留给真正发起 AI 请求的操作（行内补全、改写指令等），未登录时在发送环节提示
- 面板渲染增加陈旧引用自愈：面板 DOM 被外部移除时（全屏模式的 body 节点搬移观察器、
  工作区重建、其他插件清理 body 节点），管理器引用会脱离 DOM，导致后续打开跳过创建、
  点击无任何反应；现在检测到引用脱离 DOM 即丢弃并重建
- 覆盖 AI 菜单项与 AI 主按钮两条点击路径
### AI 自定义改写面板外观改为 Obsidian 原生风格
- 面板改用 Obsidian 设计变量：prompt 系列（--prompt-radius/-border-color/-background/-shadow）、
  表单域（--background-modifier-form-field）、交互态（--interactive-normal/-hover/-accent）、
  字体/间距/圆角/阴影令牌，随主题与用户外观设置自适应；输入框 hover/focus 采用原生表单域反馈
### 修复 AI 菜单被 PKMer 网络检查阻塞 + 刷新超时保护
- AI 下拉菜单不再在弹出前等待网络检查（此前 PKMer 服务慢时菜单弹不出来）；
  登录状态改为点击菜单项时动态检查，并后台预热
- token 刷新加 3 秒超时上限，网络挂起不再阻塞交互
### 主题动画防御去掉 !important，改用 id 双写超高特异性
- animation/transition 的 none 恢复为普通声明；防御选择器特异性增强至 (2,x,x) 级，
  实测可压制普通高特异性及带 !important 的主题图标动画
### 修复 4.1.8 回归：AI 按钮无法点击 + 工具栏闪烁
- 删除 AI busy 规则中的孤儿选择器行（曾导致 AI 按钮常驻 pointer-events: none 与循环动画）
- 主题动画防御恢复生效（防主题 svg 循环动画导致的工具栏闪烁）
### AI 自定义改写面板：修复 1.14 下创建失败 + 外观优化
- 面板构建改用原生 createElement（24 处）：Obsidian 1.14 的 enhance.js 会 patch
  HTMLDocument 的 createDiv/createEl/createSpan 帮助函数，导致面板创建失败、输入框不出现
- 外观改简约精致风：实色背景 + 细边框 + 双层柔和阴影，去除毛玻璃
- 拖动手柄改横向圆角胶囊（hover 加宽提亮）；标题栏加分隔线
## 4.1.8 (2026-10-07)
### styles.css :has 与 !important 全部清零（官方性能与样式建议）
:has 23 → 0：
- AI 加载状态 15 处删除冗余 :has 路径（body[data-editing-toolbar-ai-busy]
  状态属性选择器已覆盖，属性由 AIEditorManager 维护）
- hide-toolbar 2 处：新增 MutationObserver 同步 editing-toolbar-force-hidden
  类（setTimeout 防抖，替代 :has 跨级条件）
- 手机端 4 处 + thino 3 处：工具栏挂载时给宿主容器加 has-editing-toolbar
  标记类，CSS 改用标记类
!important 12 → 0：
- following 过渡/gap/拖拽把手：特异性增强或确认无对手后移除
- font-size initial：body 前缀 + 双写类至 (1,3,0)
- AI 内联面板按钮 ×4：双写类增强
- 主题动画防御 ×2：4 支选择器加 body 前缀
- 格式刷高亮：hover 规则 :not 排除 Format Brush 按钮
- hide-toolbar 旧规则并入 force-hidden 类方案
其他：
- d.ts Menu 增强声明 addItem/onHide 回调 any → void
- Obsidian 1.14.4 实测回归：hide-toolbar 隐藏/恢复、AI busy 状态、调色板
  颜色加固、AI 按钮 padding、设置页预览、跟随工具栏全部正常，零错误
### 调色板色块颜色加固为内联 !important（issue #88）
主题/插件样式表的 !important 会把调色板色块覆盖成纯色（用户环境
computed 全部变 #232323）。createTablecell 渲染时把 HTML style 属性里的
background-color 提升为内联 !important，样式表无法再覆盖。
已在注入覆盖 CSS 的环境下实测：75 个色块颜色全部保持正确。
### Update manifest.json and CHANGELOG.md for version 4.1.7
### 修复 1.13.x 设置子页面兼容性 + setFontcolor 崩溃 + 清理 27 处 !important
- 修复 Obsidian 1.13+/1.14+ 设置子页面无法进入：声明式渲染器把 render()
  返回值当 cleanup 调用，表达式回调返回 Setting 组件导致核心抛
  "t is not a function"；getSettingDefinitions 出口统一规范化返回值
- 修复无选区点击调色板色块的 TypeError：setFontcolor 模块级函数误用
  this.plugin，签名新增 plugin 参数并传入全部调用点
- styles.css 清理 27 处 !important（39→12，经 CDP computed-style 逐条实测
  确认无视觉变化；3 处承重的以选择器增强/删除死代码替代；保留 12 处必要的
  主题防御并注释说明）；删除标准 mask-image 行消除 css-masks 兼容警告
- scorecard 清理：d.ts any 4 处、不必要断言、enabledPlugins 改 Set 类型
- Obsidian 1.14.4 实测回归：工具栏/调色板/AI 按钮/设置页预览/跟随工具栏
  全部正常，控制台零错误
### Update manifest.json and CHANGELOG.md for version 4.1.6


### styles.css :has 全部清零（23 → 0，官方性能建议）
- AI 加载状态 15 处：:has(.cm-ai-loading / .cm-ai-result-panel[data-phase=streaming])
  冗余路径删除，保留已有的 body[data-editing-toolbar-ai-busy] 状态属性选择器
  （AIEditorManager 一直在维护该属性）
- hide-toolbar 2 处：新增 MutationObserver 监听编辑器 hide-toolbar 类
  （class 变化 + setTimeout 100ms 防抖），同步为工具栏
  editing-toolbar-force-hidden 类，CSS 改为 #id.类 双条件（特异性高于基础规则）
- 手机端 4 处：工具栏挂载时给宿主容器加 has-editing-toolbar 标记类
  （view-content / workspace-leaf-content），CSS 改用标记类
- thino 3 处：同理给 memo-editor-wrapper / common-editor-inputer 加标记类
### styles.css !important 全部清零（39 → 0，含此前保留的 12 处）
- following 过渡禁用、CustomAesthetic gap：选择器特异性本已足够，直接移除
- 工具栏按钮字体（font-size: initial）：加 body 前缀 + 双写类至 (1,3,0)
- 设置页拖拽把手：加 .modal.mod-settings 前缀
- hide-toolbar 旧规则：并入 force-hidden 类方案
- AI 内联面板按钮（padding/box-shadow ×4）：双写类增强
- 主题动画防御（transition none ×2）：4 支选择器加 body 前缀
- 格式刷高亮：hover 规则排除 Format Brush 按钮，专属高亮无冲突生效
### 其他
- d.ts：Menu 增强声明的 addItem/onHide 回调 any → void
- Obsidian 1.14.4 实测回归：hide-toolbar 隐藏/恢复、AI busy 状态、调色板
  （含颜色加固）、AI 按钮、设置页预览、跟随工具栏全部正常，控制台零错误
### 修复无选区点击调色板色块时的 TypeError
- setFontcolor() 是模块级函数却在内部使用 this.plugin，无选中文本时点击
  字体颜色色块（或执行 Change Font Color 命令）必抛
  "TypeError: Cannot read properties of undefined (reading 'plugin')"，
  中断后续的图标颜色更新与设置保存
- 签名新增可选 plugin 参数并传入全部 3 个调用点（main.ts / commands.ts /
  editingToolbarModal.ts），改用 plugin?.setLastExecutedCommand
### styles.css 清理 27 处 !important（39 → 12，经 CDP computed-style 逐条实测）
- 经 CDP computed-style 逐条实测：27 处移除后渲染无任何变化，安全删除；
  3 处真实承重的以选择器增强替代（AI 按钮 padding 双写类、跟随栏 height
  改为删除 JS 侧从未生效的内联 height:0 死代码）
- 删除标准 mask-image 行保留 -webkit- 回退（消除 css-masks 兼容性警告）
### 修复 Obsidian 1.13.x/1.14.x 设置子页面无法进入的兼容性问题
- 根因：1.13 原生声明式渲染器把每个条目 render() 的返回值存为 cleanup，
  在页面切换（openPage → G2 清理）时作为函数调用。本插件大量表达式形式的
  回调（render: (setting) => setting.addDropdown(...)）返回 Setting 组件这类
  "真值但非函数"的对象，导致核心抛 "TypeError: t is not a function"，
  且六个设置子页面（常规/外观/自定义命令/工具栏命令/AI/导入导出）全部无法进入
- 修复：getSettingDefinitions() 出口新增 normalizeDefinitionRenders 深度遍历，
  将 render 返回值规范化——只有真正的清理函数（如 pickr 销毁回调）才保留，
  其余丢弃；保留 1.13 声明式渲染路径，无需退回 display() 兼容模式
- Obsidian 1.13.7/1.14.4 实测（含独立设置窗口）：六个子页面全部正常打开
  （常规页 10 个取色器、工具栏命令页 78 项、AI/导入导出页分享链接锚点正确
  渲染），零报错
### Scorecard 清理第十批：no-explicit-any 132 → 0
- Obsidian API 兼容断言：vault.on/metadataCache.on/getMarkdownFiles/getFileCache
  等直接使用 0.15.9 类型包已有 API，去掉 as any；secretStorage 已有类型声明，直接使用
- Editor.cm 相关（getToolbarHostDocument/getCoords/getEditorView）：运行时是
  CodeMirror 6 视图而类型包声明为 CM5 Editor，改为 unknown 中转 + 结构化类型收窄
- 命令数组统一使用 obsidian Command 类型（settingsData 已做 SubmenuCommands 模块增强）
- AI 响应解析（AIService/errorHandling）：payload 参数改为结构化接口 + unknown 收窄
- PKMerAuthService：callbackServer 使用 node:http Server 类型，window.require
  返回值 as typeof import("http")，错误回调参数改 Error & { code?: string }
- 颜色选择器（settingsTab）：pickr 参数使用 Pickr/Pickr.HSVaColor 类型；
  动态键写入设置改用 Record 视图断言（避免联合键写入 never）
- 声明式设置页框架：新增 DeclarativeSettingsNode 接口替换 any/any[]
- main.ts 设置外观迁移：APPEARANCE_KEYS 已是 keyof StyleAppearanceSettings，
  去掉 as any 直接索引；throttle 改泛型；isTopToolbarActive 探测改结构化断言
- util.ts：findmenuID/colorpicker/backcolorpicker 参数 any → 具体类型
- viewUtils：window.app 为 obsidian 官方声明的全局 App 类型，去掉 as any
- 本地 eslint 队列：266 → 41（全部为官方扫描不包含的 sentence-case）。
  tsc 0 错误，构建通过。
### Scorecard 清理第九批：未使用变量 72 → 0 + 正则转义 8 → 0 + 断言/app/SVG样式/innerHTML 清零
- no-unused-vars 72 处：删除无用导入与死代码、构建语句去掉无用变量名、
  未使用回调参数改 _ 前缀、catch (e) 改可选 catch 绑定
- no-useless-escape 8 处：字符类内多余转义清理
- 全局 app 2 处：fullscreenMode(app) → fullscreenMode(this.plugin.app)
- no-static-styles-assignment 2 处：自定义 SVG 内联样式迁移为 CSS 类
- @microsoft/sdl/no-inner-html 1 处：safeSetInnerHTML 改用 DOMParser 解析后
  adoptNode 移入节点（惰性文档不加载资源，比 innerHTML 更安全）
### 发布流程修复（scorecard Other 项）
- release.yml：zip 改用 -j 将三个官方允许文件放到压缩包根层级
- release.yml：新增 actions/attest-build-provenance 生成构建来源证明

## 4.1.7 (2026-10-06)
### 修复 1.13.x 设置子页面兼容性 + setFontcolor 崩溃 + 清理 27 处 !important
- 修复 Obsidian 1.13+/1.14+ 设置子页面无法进入：声明式渲染器把 render()
  返回值当 cleanup 调用，表达式回调返回 Setting 组件导致核心抛
  "t is not a function"；getSettingDefinitions 出口统一规范化返回值
- 修复无选区点击调色板色块的 TypeError：setFontcolor 模块级函数误用
  this.plugin，签名新增 plugin 参数并传入全部调用点
- styles.css 清理 27 处 !important（39→12，经 CDP computed-style 逐条实测
  确认无视觉变化；3 处承重的以选择器增强/删除死代码替代；保留 12 处必要的
  主题防御并注释说明）；删除标准 mask-image 行消除 css-masks 兼容警告
- scorecard 清理：d.ts any 4 处、不必要断言、enabledPlugins 改 Set 类型
- Obsidian 1.14.4 实测回归：工具栏/调色板/AI 按钮/设置页预览/跟随工具栏
  全部正常，控制台零错误
### Update manifest.json and CHANGELOG.md for version 4.1.6


## 4.1.6 (2026-10-05)
### Update manifest.json and versions.json for version 4.1.6
### chore: 发布 zip 根层级化并生成构建来源证明
- zip 改用 -j 使 main.js/manifest.json/styles.css 位于压缩包根层级
  （对应官方 scorecard 的 Release contains extra unsupported files）
- 新增 actions/attest-build-provenance 为发布资产生成来源证明
  （对应 Missing GitHub artifact attestations for release assets）
### Scorecard 清理第九批+第十批 + 修复 Obsidian 1.13.x 设置子页面兼容性
Scorecard 官方扫描问题从 288 清到约 60：
- no-unused-vars 72→0、no-useless-escape 8→0、不必要断言/app 全局/SVG 内联样式/
  innerHTML 全部清零；safeSetInnerHTML 改 DOMParser 解析后移入节点
- no-explicit-any 132→0：Obsidian API/命令数组/AI 响应/声明式设置框架等
  全部替换为真实类型
- 修复 Obsidian 1.13.x 设置子页面无法进入：1.13 声明式渲染器把 render() 返回值
  当 cleanup 函数调用，表达式回调返回 Setting 组件导致核心抛
  "t is not a function"；getSettingDefinitions 出口统一规范化返回值
- 修复全屏 Reflect.get 未绑定接收者的 Illegal invocation；isFull 增加 null 守卫
本地 eslint 队列 266→41（均为官方不扫描的 sentence-case）。tsc 0 错误，构建通过。
Obsidian 1.13.7 实测：六个子页面全部正常、工具栏/命令/弹窗/全屏/跟随模式正常。
### 修复 Obsidian 1.13.x/1.14.x 设置子页面无法进入的兼容性问题
- 根因：1.13 原生声明式渲染器把每个条目 render() 的返回值存为 cleanup，
  在页面切换（openPage → G2 清理）时作为函数调用。本插件大量表达式形式的
  回调（render: (setting) => setting.addDropdown(...)）返回 Setting 组件这类
  "真值但非函数"的对象，导致核心抛 "TypeError: t is not a function"，
  且六个设置子页面（常规/外观/自定义命令/工具栏命令/AI/导入导出）全部无法进入
- 修复：getSettingDefinitions() 出口新增 normalizeDefinitionRenders 深度遍历，
  将 render 返回值规范化——只有真正的清理函数（如 pickr 销毁回调）才保留，
  其余丢弃；保留 1.13 声明式渲染路径，无需退回 display() 兼容模式
- Obsidian 1.13.7/1.14.4 实测（含独立设置窗口）：六个子页面全部正常打开
  （常规页 10 个取色器、工具栏命令页 78 项、AI/导入导出页分享链接锚点正确
  渲染），零报错
### 修复无选区点击调色板色块时的 TypeError
- setFontcolor() 是模块级函数却在内部使用 this.plugin，无选中文本时点击
  字体颜色色块（或执行 Change Font Color 命令）必抛
  "TypeError: Cannot read properties of undefined (reading 'plugin')"，
  中断后续的图标颜色更新与设置保存
- 签名新增可选 plugin 参数并传入全部 3 个调用点（main.ts / commands.ts /
  editingToolbarModal.ts），改用 plugin?.setLastExecutedCommand
### styles.css 清理 27 处 !important（39 → 12，其余为必要的主题防御）
- 经 CDP computed-style 逐条实测：27 处移除后渲染无任何变化，安全删除；
  3 处真实承重的以选择器增强替代（AI 按钮 padding 双写类、跟随栏 height
  改为删除 JS 侧从未生效的内联 height:0 死代码）
- 保留 12 处必要用例：对抗主题动画/内联样式/自身高特异性规则，已在源码注释
- 删除标准 mask-image 行保留 -webkit- 回退（消除 css-masks 兼容性警告）
- 全流程在 Obsidian 1.14.4 实测回归：工具栏布局、调色板渲染、AI 按钮、
  设置页预览可见性、跟随工具栏均正常，控制台零错误
### Scorecard 清理第十批：no-explicit-any 132 → 0
- Obsidian API 兼容断言：vault.on/metadataCache.on/getMarkdownFiles/getFileCache
  等直接使用 0.15.9 类型包已有 API，去掉 as any；secretStorage 已有类型声明，直接使用
- Editor.cm 相关（getToolbarHostDocument/getCoords/getEditorView）：运行时是
  CodeMirror 6 视图而类型包声明为 CM5 Editor，改为 unknown 中转 + 结构化类型收窄
- 命令数组统一使用 obsidian Command 类型（settingsData 已做 SubmenuCommands 模块增强）
- AI 响应解析（AIService/errorHandling）：payload 参数改为结构化接口 + unknown 收窄
- PKMerAuthService：callbackServer 使用 node:http Server 类型，window.require
  返回值 as typeof import("http")，错误回调参数改 Error & { code?: string }
- 颜色选择器（settingsTab）：pickr 参数使用 Pickr/Pickr.HSVaColor 类型；
  动态键写入设置改用 Record 视图断言（避免联合键写入 never）
- 声明式设置页框架：新增 DeclarativeSettingsNode 接口替换 any/any[]
- fullscreen：HTMLElementWithFullscreen 索引签名 any → unknown，动态全屏 API
  键访问改用 Reflect.get 并绑定接收者调用（修复 Illegal invocation）；
  isFull 增加 null 守卫（修复 modroot 为 null 时误判为全屏的隐患）
- main.ts 设置外观迁移：APPEARANCE_KEYS 已是 keyof StyleAppearanceSettings，
  去掉 as any 直接索引；throttle 改泛型；isTopToolbarActive 探测改结构化断言
- util.ts：findmenuID/colorpicker/backcolorpicker 参数 any → 具体类型
- viewUtils：window.app 为 obsidian 官方声明的全局 App 类型，去掉 as any
- 本地 eslint 队列：266 → 41（全部为官方扫描不包含的 sentence-case）。
  tsc 0 错误，构建通过。
### Scorecard 清理第九批：未使用变量 72 → 0 + 正则转义 8 → 0 + 断言/app/SVG样式/innerHTML 清零
- no-unused-vars 72 处：删除无用导入（Command/setIcon/ToggleComponent/View/
  MarkdownView/TextAreaComponent/Plugin/AdmonitionDefinition/App 等）、删除从未
  使用的局部变量（currentVer/registeredTypes/typesSource/positionAISubmenu/
  toggleFull/requestCompletion/TYPE_ON_FULL_SCREEN_CHANGE/AdmonitionPluginPublic
  接口及 exports.beFull 遗留语句等）、Setting/createDiv/createEl 构建语句去掉
  无用变量名、未使用回调参数改 _ 前缀或直接删除、catch (e) 改可选 catch 绑定
- no-useless-escape 8 处：字符类内多余转义清理（类内 \[ \( \) 为字面量无需转义，
  类内 \] 属必要转义保留）
- no-unnecessary-type-assertion 2 处：document as DocumentWithFullscreen 改
  Reflect.get 访问动态全屏 API 键
- 全局 app 2 处：fullscreenMode(app) → fullscreenMode(this.plugin.app)
- no-static-styles-assignment 2 处：insertCalloutModal 自定义 SVG 的 width/height
  内联样式迁移为 styles.css 的 .custom-admonition-icon 类（fill 为动态值保留）
- @microsoft/sdl/no-inner-html 1 处：safeSetInnerHTML 改用 DOMParser 解析后
  adoptNode 移入节点（惰性文档不加载资源，比 innerHTML 更安全；官方配置禁止
  disable 该规则）
- 本地 eslint 队列：321 → 266 warnings。tsc 0 错误，构建通过。
### 发布流程修复（scorecard Other 项）
- release.yml：zip 改用 -j 将 main.js/manifest.json/styles.css 放到压缩包根层级
  （原 zip -r 产生嵌套目录，对应官方 "Release contains extra unsupported files"）
- release.yml：新增 actions/attest-build-provenance 步骤为 4 个发布资产生成
  构建来源证明，并补充 id-token/attestations 权限（对应官方
  "Missing GitHub artifact attestations for release assets"）

## 4.1.5 (2026-10-03)