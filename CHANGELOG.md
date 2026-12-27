# Changelog

## [1.0.28]

### 体验优化 / Improvements

- 折叠后的 codemode 与 ask_user_question 输出改为缓存，渲染更流畅。（#117，by @Piotr-Adamm）
  Collapsed codemode and ask_user_question output is now cached, so rendering stays smooth. (#117, by @Piotr-Adamm)

### 修复 / Fixed

- 修复 Pi-Bolt 下紧凑模式因重入导致的栈溢出崩溃。（#118，by @unclejobs-ai）
  Fixed a stack-overflow crash in compact mode under Pi-Bolt caused by re-entry. (#118, by @unclejobs-ai)

## [1.0.27]

### 修复 / Fixed

- Windows 下底栏 Git 查询超时后残留的扫描进程不再堆积：超时与取消都会整树终止子进程。（#115，by @zfh18）
  On Windows, scans left behind by a timed-out footer Git query no longer pile up: timeouts and aborts now terminate the whole process tree. (#115, by @zfh18)
- 底栏 Git 轮询按查询耗时退避并加抖动，working 模式下干净工作区跳过内容 diff，多会话不再同步重扫、持续占用 CPU。（#115，by @zfh18）
  Footer Git polling backs off with query cost and jitter, a clean worktree in working mode skips the content diff, and multiple sessions stop rescanning in lockstep and burning CPU. (#115, by @zfh18)
- 底栏 Git 慢查询后自动刷新索引缓存，后续轮询恢复流畅；status 超时不再追加 diff 扫描。（#115，by @zfh18）
  After a slow footer Git query, the index cache refreshes automatically so later polls stay fast; a status timeout no longer triggers a follow-up diff scan. (#115, by @zfh18)

## [1.0.26]

### 修复 / Fixed

- 底栏订阅标记只在订阅登录时显示，API Key 不再误带 `sub`。（#114，by @tonybro233）
  Footer subscription mark now shows only for subscription sign-ins; API keys no longer carry a stray `sub`. (#114, by @tonybro233)
- 修复 Pi 1.6.0 下工具渲染因懒挂载重入导致的栈溢出崩溃。（#107，by @nshekhawat）
  Fixed a stack-overflow crash in tool rendering on Pi 1.6.0 caused by lazy-shell re-entry. (#107, by @nshekhawat)

## [1.0.25]

### 修复 / Fixed

- Web 宿主里切换会话不再反复弹出扩展错误。（#112，by @naivetoby）
  Switching sessions in a web host no longer throws repeated extension errors. (#112, by @naivetoby)

## [1.0.24]

### 修复 / Fixed

- 底栏的 Git 统计不再刷新或锁定索引，与并行的 git 命令不再抢锁。（#111，by @Moraxyc）
  Footer git stats no longer refresh or lock the index, so they stop fighting concurrent git commands. (#111, by @Moraxyc)
- 全屏启用 ❯ 前缀后，点击输入框落在正确字符上，不再偏后两列。（#110，by @laoshu133）
  With the ❯ prefix on in fullscreen, clicking in the prompt lands on the right character instead of two columns late. (#110, by @laoshu133)

## [1.0.23]

### 修复 / Fixed

- 表格复制的点击、选区与悬停更稳：缩放或拖动取消手势不再复制错格式，失焦后按钮立即熄灭。（#105，by @tarnish233）
  Table copy clicks, selections and hover are steadier: a resize or a cancelled gesture no longer copies the wrong format, and a button goes dark right after focus loss. (#105, by @tarnish233)
- 回合收尾后立即刷新画面，上一帧的工具块不再残留到下一次输入。（#108，by @chenyn273）
  A finished round repaints at once, so the previous frame's tool block no longer lingers until the next input. (#108, by @chenyn273)

## [1.0.22]

### 体验优化 / Improvements

- 状态栏去掉费用币种与倍率选项，配置面板相应收缩。
  The status bar drops the cost currency and rate options, and the config panel shrinks accordingly.

### 修复 / Fixed

- 隐藏的工具不再计入上下文占用，`codemode` 只挂模式下的统计不再虚高。（#106，by @jhartum）
  Hidden tools no longer count toward context usage, so the figures stop over-reporting in codemode's only mode. (#106, by @jhartum)
- 系统提示预览同步过滤隐藏工具，与工具统计口径一致。
  The system prompt preview filters hidden tools too, matching the tool figures.

### 变更 / Changed

- 中英文 README 的配置说明与功能表更紧凑。
  The Chinese and English READMEs condense the configuration notes and the feature table.

## [1.0.21]

### 新增功能 / New Features

- Markdown 表格可整表复制为 TSV、CSV 或 Markdown，只在全屏助手正文里出现；默认关闭。（#102，by @tarnish233）
  Markdown tables can be copied whole as TSV, CSV or Markdown in the fullscreen assistant body; off by default. (#102, by @tarnish233)

### 修复 / Fixed

- 表格复制的边界交互与悬停绘制收紧，复制范围不再越界。（#102，by @tarnish233）
  Table copy edges and hover drawing are tightened, so the copy range no longer overflows. (#102, by @tarnish233)

## [1.0.20]

### 新增功能 / New Features

- 回合摘要的完成时刻带上日期，跨天也分得清。
  Round summaries now show the date with the completion time, so days stay distinguishable.

### 修复 / Fixed

- 展开卡的底色面板里滚动不再掉帧：内容没变时复用上一帧的行。
  Scrolling inside an expanded card no longer stutters: unchanged rows are reused.
- 回合里冒出外层工具时摘要立即封口，计数不再跨 ask 累加。
  A round summary now seals as soon as an outer tool appears, so counts no longer span an ask command.

## [1.0.19]

### 新增功能 / New Features

- 回合摘要末尾追加完成时刻，显示为 `done 6:51 PM`；重新打开会话仍是当时的时间。（#82，by @tarnish233）
  Round summaries now end with the completion time as `done 6:51 PM`, and keep the original time when the session is reopened. (#82, by @tarnish233)
- 回合摘要把 write 并入 edit 计数，同一文件先写再改只算一次。
  Round summaries count writes together with edits, so writing and then editing one file counts once.

### 体验优化 / Improvements

- 展开卡里工具之间留一行空行，各段贴得更清楚。
  Tool blocks in expanded cards get a blank row between them, so each section stands out.

### 修复 / Fixed

- `/new`、`/reload` 重置输入框后不再写回旧编辑器，前缀等设置按重置后的状态生效。
  After `/new` or `/reload` resets the editor, the old editor is no longer written back, so the prompt prefix and other settings follow the reset state.

## [1.0.18]

### 变更 / Changed

- 展开卡里 Input 与 Output 之间的空 rail 行去掉，两段内容贴得更近。
  The empty rail row between Input and Output in expanded cards is gone, so the two sections sit closer.

### 修复 / Fixed

- 分组展开卡里的内联图片补齐底色、树线和缩进，图片与 Output 正文对齐；图片上方的空行不再残留。（#101，by @zfh18）
  Inline images in expanded group cards now get the background, tree line and indent, aligned with the Output body, and the blank rows above them no longer linger. (#101, by @zfh18)

## [1.0.17]

适配 pi 1.5.x。
Pi 1.5.x compatibility.

### 变更 / Changed

- `Ctrl+O` 让位：对话区有可展开的 `!` / `!!` 命令输出时，展开键交回 pi 收起或展开命令行输出；其余情况仍打开会话浏览层。
  `Ctrl+O` yields: when the conversation has an expandable `!` / `!!` command output, the expand key goes back to pi to collapse or expand that output; otherwise it still opens the transcript browser.
- 标准 ```mermaid 交给 pi 内置渲染器（1.5.1 起支持饼图、自定义样式、可点击标签，并会画在展开的 summary 里）。插件只接管 `statediagram`、`classdiagram`、`erdiagram`、`sequencediagram` 这类方言 fence。
  Plain ```mermaid blocks go back to pi's built-in renderer, which draws pie charts, custom styles and clickable labels since 1.5.1, and also draws inside expanded summaries. The plugin only takes dialect fences such as `statediagram`, `classdiagram`, `erdiagram` and `sequencediagram`.
- Markdown 转换新增 `custom` 与 `summary` 两个作用面：自定义消息和展开的 summary 里，圈数字与方言图不再变回原样。
  Markdown conversion also runs on `custom` and `summary`: circled numbers and dialect diagrams no longer revert to raw text there.
- 按键提示改用 pi 注入的按键管理器与 `keyText()`：`keybindings.json` 里的自定义绑定在启动头、工具卡提示和浏览层里都能正确显示。
  Key hints now read pi's injected keybinding manager and `keyText()`, so bindings from `keybindings.json` show up correctly in the startup header, tool-card hints and the transcript browser.
- `/ccstyle` 面板与 `/context` 弹层报告「等待用户输入」（OSC 7501）；面板内切换 ❯ 前缀立即生效，不再等面板关闭。
  The `/ccstyle` panel and the `/context` overlay report "waiting for user input" (OSC 7501), and switching the ❯ prefix inside the panel takes effect at once instead of after it closes.
- 开发依赖对齐 pi 1.5.2，`typecheck` 与测试不再对着 1.1.0 的类型运行。
  Dev dependencies align with pi 1.5.2, so `typecheck` and the tests no longer run against 1.1.0 types.
- 新增 `footerContextLimit`：上下文芯片分母可选完整窗口（`window`，默认）、Pi 的自动压缩触发点（`compaction`）或两者兼显（`both`）。
  New `footerContextLimit`: the context chip denominator can be the full window (`window`, default), Pi's auto-compaction point (`compaction`), or both (`both`).

### 修复 / Fixed

- 方言 fence 的正文自带类型头时不再重复补 fence 名：重复头会让 grok-mermaid 解析失败退成源码框，或把类型头画成一个节点。
  A dialect fence body that already carries its type header no longer gets a second one: the duplicate made grok-mermaid fail and fall back to a source box, or drew the header as a node.
- README 的兼容性与全屏启动方式更正为 Pi `^1.5.1` 和 `--tui-mode fullscreen`。
  README compatibility and fullscreen launch corrected to Pi `^1.5.1` and `--tui-mode fullscreen`.
