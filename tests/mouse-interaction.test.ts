import assert from "node:assert/strict";
import test from "node:test";

import { existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";

import { ToolExecutionComponent, initTheme } from "@earendil-works/pi-coding-agent";
import { Container, visibleWidth, type Component } from "@earendil-works/pi-tui";
import { createJiti } from "jiti";
import { CONFIG_PATH } from "../extensions/config/config.ts";
import claudeCodeStyleExtension, {
	ExpandedToolIoView,
	installToolMouseInteraction,
	SHOW_MORE_LABEL,
} from "../extensions/renderer/index.ts";
import { installToolGrouping, ToolGroupComponent } from "../extensions/renderer/tool/grouping.ts";
import {
	scheduleSessionRender,
	teardownToolMouseInteraction,
	TOOL_MOUSE_DISABLE,
} from "../extensions/renderer/mouse/interaction.ts";
import { sharedToolHoverState } from "../extensions/renderer/mouse/hover.ts";
import {
	getScrollButtonVisible,
	getScrollButtonWidget,
	getToolMouseTui,
} from "../extensions/renderer/mouse/scroll.ts";
import {
	renderRichToolResult,
	DEFAULT_TOOL_DISPLAY_CONFIG,
} from "../extensions/renderer/tool/diff/index.ts";
import { WriteExecutionMetadataStore } from "../extensions/renderer/tool/diff/write-execution.ts";
import { formatToolInputBody } from "../extensions/renderer/tool/tool-io.ts";
import { insetComponent } from "../extensions/renderer/tool/result.ts";

initTheme("dark");

test("tool groups expand from their hint and collapse from any expanded group row", async () => {
	const grouping = installToolGrouping(() => true);
	grouping.setTheme({
		fg: (color: string, text: string) => (color === "text" ? `\x1b[37m${text}\x1b[39m` : text),
	});
	let inputHandler: ((data: string) => { consume?: boolean } | undefined) | undefined;
	try {
		const ui = { theme: { fg: (_color: string, text: string) => text }, requestRender() {} } as any;
		const parent = new Container() as any;
		for (const [name, id] of [
			["read", "one"],
			["bash", "two"],
		] as const) {
			const component = new ToolExecutionComponent(
				name,
				id,
				{},
				{},
				undefined,
				ui,
				process.cwd(),
			) as any;
			component.updateResult({ content: [{ type: "text", text: "one\ntwo" }], isError: false });
			parent.addChild(component);
		}
		const group = parent.children[0] as any;
		assert.ok(group instanceof ToolGroupComponent);
		const tui = {
			terminal: { columns: 100, write() {} },
			children: [parent],
			previousLines: group.render(100),
			previousViewportTop: 0,
			requestRender() {},
			doRender() {
				this.previousLines = group.render(100);
			},
		};
		installToolMouseInteraction({
			mode: "tui",
			hasUI: true,
			ui: {
				setWidget(_key: string, factory: any) {
					factory?.(tui, ui.theme);
				},
				onTerminalInput(handler: typeof inputHandler) {
					inputHandler = handler;
					return () => undefined;
				},
			},
		});
		tui.doRender();
		// regular 模式不启用鼠标上报，提示文本为默认展开快捷键。
		const headerRow = tui.previousLines.findIndex((line: string) => line.includes("to show more"));
		assert.ok(headerRow >= 0);
		const hintColumn = tui.previousLines[headerRow].indexOf("to show more") + 1;
		inputHandler?.(`\x1b[<35;${hintColumn};${headerRow + 1}M`);
		const hoveredHeader = group.render(100)[headerRow];
		assert.match(hoveredHeader, /· \x1b\[37m[^\x1b]*to show more\x1b\[39m/);
		assert.doesNotMatch(hoveredHeader, /\x1b\[37m·/);
		assert.equal(inputHandler?.(`\x1b[<0;${hintColumn};${headerRow + 1}M`)?.consume, true);
		assert.equal(group.expanded, true);
		assert.match(
			group.render(100)[headerRow],
			/collapse/,
			"expanded group offers the collapse hint",
		);

		tui.doRender();
		// 展开态提示同样可 hover 高亮（圆点保持 dim，只亮文字）。
		const collapseCol = group.render(100)[1].indexOf("to collapse") + 1;
		assert.ok(collapseCol > 0, "expanded group renders the collapse hint");
		inputHandler?.(`\x1b[<35;${collapseCol};2M`);
		assert.equal((group as any).hintHovered, true, "expanded collapse hint hovers");
		assert.match(
			group.render(100)[1],
			/\x1b\[37m[^\x1b]*to collapse/,
			"hover highlights the text only",
		);
		inputHandler?.(`\x1b[<35;1;2M`);
		assert.equal(
			(group as any).hintHovered,
			false,
			"moving outside clears the collapse hint hover",
		);
		const bottomPaddingRow = tui.previousLines.length - 1;
		assert.equal(tui.previousLines[bottomPaddingRow].trim(), "");
		// 按下只记账，松手位置不变才算单击；拖动（松手位置不同）保持展开。
		assert.equal(inputHandler?.(`\x1b[<0;100;${bottomPaddingRow + 1}M`)?.consume, true);
		assert.equal(group.expanded, true, "press alone does not collapse");
		inputHandler?.(`\x1b[<0;100;${bottomPaddingRow + 4}m`);
		assert.equal(group.expanded, true, "drag release keeps the group expanded");
		inputHandler?.(`\x1b[<0;100;${bottomPaddingRow + 1}M`);
		inputHandler?.(`\x1b[<0;100;${bottomPaddingRow + 1}m`);
		assert.equal(group.expanded, false, "single click collapses the group");
	} finally {
		installToolMouseInteraction({});
		grouping.shutdown();
	}
});

test("truncated tool summary remains clickable and highlights on hover", async () => {
	let inputHandler: ((data: string) => { consume?: boolean } | undefined) | undefined;
	const writes: string[] = [];
	let renderRequests = 0;
	let toolRenderCalls = 0;
	const tool = {
		toolCallId: "tool-truncated",
		expanded: false,
		setExpanded(value: boolean) {
			this.expanded = value;
		},
		invalidate() {},
		render() {
			toolRenderCalls++;
			return ["✓ Agent(task)", "  └ output (23 more lines / click)"];
		},
	};
	const tui = {
		terminal: { columns: 40, write: (value: string) => writes.push(value) },
		children: [tool],
		previousLines: tool.render(),
		previousViewportTop: 0,
		handleInput() {},
		requestRender() {
			renderRequests++;
		},
		doRender() {
			this.previousLines = tool.render();
		},
	};
	installToolMouseInteraction({
		mode: "tui",
		hasUI: true,
		ui: {
			setWidget(_key: string, factory: any) {
				if (typeof factory === "function") factory(tui, { fg: (_c: string, text: string) => text });
			},
			onTerminalInput(handler: typeof inputHandler) {
				inputHandler = handler;
				return () => undefined;
			},
		},
	});
	tui.doRender();

	toolRenderCalls = 0;
	inputHandler?.("\x1b[<35;20;2M");
	await new Promise<void>((resolve) => process.nextTick(resolve));
	assert.equal(renderRequests, 1, "hover invalidates the summary renderer");
	assert.equal(toolRenderCalls, 0);

	tui.previousLines = ["ordinary transcript row"];
	inputHandler?.("\x1b[<35;20;1M");
	assert.equal(toolRenderCalls, 0, "input hit-testing does not render the tool tree");
	assert.equal(renderRequests, 2, "ordinary motion clears the old hover");

	tui.previousLines = ["✓ Agent(task)", "\x1b[31m  └ output (23 more lines / click)\x1b[0m"];
	inputHandler?.("\x1b[<35;20;2M");
	assert.equal(renderRequests, 3, "ANSI summary hints remain hoverable");
	assert.equal(inputHandler?.("\x1b[<0;5;2M"), undefined);
	assert.equal(tool.expanded, false, "summary text and row padding are not clickable");
	assert.deepEqual(inputHandler?.("\x1b[<0;30;2M"), { consume: true });
	assert.equal(tool.expanded, true);

	installToolMouseInteraction({});
});

test("native collapsed tool expands only from its trailing expand hint", async () => {
	let inputHandler: ((data: string) => { consume?: boolean } | undefined) | undefined;
	// pi 0.87+ 原生 grep/find/ls/read/bash 折叠卡的末行是 `... (N more lines, ctrl+o to expand)`。
	const tool = {
		toolCallId: "native-grep",
		expanded: false,
		setExpanded(value: boolean) {
			this.expanded = value;
		},
		invalidate() {},
		render() {
			return [
				"✓ grep /thinking/ in src/",
				"src/a.ts:1: thinking",
				"src/b.ts:2: thinking",
				"... (195 more lines, ctrl+o to expand)",
			];
		},
	};
	const tui = {
		terminal: { columns: 80, write() {} },
		children: [tool],
		previousLines: tool.render(),
		previousViewportTop: 0,
		handleInput() {},
		requestRender() {},
		doRender() {
			this.previousLines = tool.render();
		},
	};
	installToolMouseInteraction({
		mode: "tui",
		hasUI: true,
		ui: {
			setWidget(_key: string, factory: any) {
				if (typeof factory === "function") factory(tui, { fg: (_c: string, t: string) => t });
			},
			onTerminalInput(handler: typeof inputHandler) {
				inputHandler = handler;
				return () => undefined;
			},
		},
	});
	try {
		tui.doRender();
		const hintRow = tui.previousLines.findIndex((l: string) => l.includes("to expand"));
		assert.ok(hintRow >= 0);
		const hintCol = tui.previousLines[hintRow].indexOf("to expand") + 1;
		// 提示列上单击展开。
		assert.equal(inputHandler?.(`\x1b[<0;${hintCol};${hintRow + 1}M`)?.consume, true);
		assert.equal(tool.expanded, true);
	} finally {
		installToolMouseInteraction({});
	}
});

test("rich diff hint highlights and expands on click", async () => {
	let inputHandler: ((data: string) => { consume?: boolean } | undefined) | undefined;
	let renderRequests = 0;
	const tool = {
		toolCallId: "edit-diff",
		expanded: false,
		setExpanded(value: boolean) {
			this.expanded = value;
		},
		invalidate() {},
		render() {
			return ["✓ Edit sample.ts", " … 29 more diff lines · click to show more"];
		},
	};
	const tui = {
		terminal: { columns: 80, write() {} },
		children: [tool],
		previousLines: tool.render(),
		previousViewportTop: 0,
		handleInput() {},
		requestRender() {
			renderRequests++;
		},
		doRender() {
			this.previousLines = tool.render();
		},
	};
	installToolMouseInteraction({
		mode: "tui",
		hasUI: true,
		ui: {
			setWidget(_key: string, factory: any) {
				if (typeof factory === "function")
					factory(tui, { fg: (_color: string, text: string) => text });
			},
			onTerminalInput(handler: typeof inputHandler) {
				inputHandler = handler;
				return () => undefined;
			},
		},
	});
	try {
		tui.doRender();
		inputHandler?.("\x1b[<35;35;2M");
		await new Promise<void>((resolve) => process.nextTick(resolve));
		assert.equal(renderRequests, 1, "hover requests a repaint for white hint text");
		assert.deepEqual(inputHandler?.("\x1b[<0;35;2M"), { consume: true });
		assert.equal(tool.expanded, true);
	} finally {
		installToolMouseInteraction({});
	}
});

test("show-more hover targets the view rendered in the current frame after compact", () => {
	let inputHandler: ((data: string) => { consume?: boolean } | undefined) | undefined;
	const theme = {
		fg: (color: string, text: string) => (color === "text" ? `\x1b[97m${text}\x1b[0m` : text),
		bold: (text: string) => text,
	};
	const staleView = new ExpandedToolIoView(theme, "old\ninput", "old\noutput", false, 1, 1);
	const currentView = new ExpandedToolIoView(
		theme,
		"current\ninput",
		"current\noutput",
		false,
		1,
		1,
	);
	const tool = {
		toolCallId: "tool-after-compact",
		expanded: true,
		state: { ccstyleIoView: staleView },
		setExpanded(value: boolean) {
			this.expanded = value;
		},
		invalidate() {},
		render() {
			return ["✓ Tool", ...currentView.render(78)];
		},
	};
	const terminalPrototype = {
		get rows() {
			return 30;
		},
		write() {},
	};
	const terminal = Object.assign(Object.create(terminalPrototype), { columns: 80 });
	Object.defineProperty(terminal, "rows", { configurable: true, get: () => 25 });
	const tui: any = {
		terminal,
		children: [tool],
		previousLines: [] as string[],
		previousViewportTop: 0,
		handleInput(data: string) {
			inputHandler?.(data);
		},
		requestRender() {},
		doRender() {
			this.previousLines = tool.render();
		},
	};
	const interactionCtx = {
		mode: "tui",
		hasUI: true,
		ui: {
			setWidget(_key: string, factory: any) {
				if (typeof factory === "function") factory(tui, theme);
			},
			onTerminalInput(handler: typeof inputHandler) {
				inputHandler = handler;
				return () => undefined;
			},
		},
	};
	installToolMouseInteraction(interactionCtx);
	// 外部替换 doRender 后重装 wrapper；compact 安装新 wrapper 时不叠加。
	const retainedRender = tui.doRender;
	tui.doRender = function (this: any, ...args: any[]) {
		return Reflect.apply(retainedRender, this, args);
	};
	installToolMouseInteraction(interactionCtx);
	try {
		tui.doRender();
		const footerRow = tui.previousLines.findIndex(
			(line: string) => line.includes("more lines") && line.includes("to show more"),
		);
		assert.ok(footerRow >= 0, "truncated body paints a show-more footer");
		const col = tui.previousLines[footerRow].indexOf("to show more") + 1;
		tui.handleInput(`\x1b[<35;${col};${footerRow + 1}M`);
		assert.match(
			currentView.render(78).find((line) => line.includes("more lines")) ?? "",
			/\x1b\[97m/,
		);
		assert.doesNotMatch(
			staleView.render(78).find((line) => line.includes("more lines")) ?? "",
			/\x1b\[97m/,
		);
	} finally {
		installToolMouseInteraction({});
	}
});

test("expanded tool group show-more opens preview instead of collapsing the group", () => {
	const grouping = installToolGrouping(() => true);
	grouping.setTheme({
		fg: (color: string, text: string) => text,
		bold: (text: string) => text,
		bg: (_slot: string, text: string) => text,
	});
	let inputHandler: ((data: string) => { consume?: boolean } | undefined) | undefined;
	let previewOpened = false;
	try {
		const theme = {
			fg: (_color: string, text: string) => text,
			bold: (text: string) => text,
			bg: (_slot: string, text: string) => text,
		};
		const ui = {
			theme,
			requestRender() {},
			custom: async (factory: any) => {
				previewOpened = true;
				factory?.(
					{
						requestRender() {},
						rows: 40,
						columns: 100,
					},
					theme,
					{},
					() => {},
				);
				return undefined;
			},
			notify() {},
		} as any;
		const parent = new Container() as any;
		for (const [name, id, body] of [
			["read", "g1", "line1\nline2\nline3\nline4\nline5\nline6"],
			["bash", "g2", "out1\nout2\nout3\nout4\nout5\nout6"],
		] as const) {
			const component = new ToolExecutionComponent(
				name,
				id,
				{},
				{},
				undefined,
				ui,
				process.cwd(),
			) as any;
			component.updateResult({ content: [{ type: "text", text: body }], isError: false });
			parent.addChild(component);
		}
		const group = parent.children[0] as any;
		assert.ok(group instanceof ToolGroupComponent);
		group.setExpanded(true);
		const longOut = "x\n".repeat(30);
		const ioView = new ExpandedToolIoView(theme, "a\nb\nc\nd\ne", longOut, false, 2, 2);
		const childTool = group.children[0] as Component & {
			setExpanded: (value: boolean) => void;
			expanded: boolean;
		};
		childTool.render = (width: number) => [`✓ child`, ...ioView.render(Math.max(1, width - 2))];
		childTool.setExpanded = (value: boolean) => {
			childTool.expanded = value;
		};
		childTool.expanded = true;
		const tui = {
			terminal: { columns: 100, write() {} },
			children: [parent],
			previousLines: [] as string[],
			previousViewportTop: 0,
			requestRender() {},
			doRender() {
				this.previousLines = group.render(100);
			},
		};
		installToolMouseInteraction({
			mode: "tui",
			hasUI: true,
			ui: {
				...ui,
				setWidget(_key: string, factory: any) {
					factory?.(tui, theme);
				},
				onTerminalInput(handler: typeof inputHandler) {
					inputHandler = handler;
					return () => undefined;
				},
			},
		});
		tui.doRender();
		const showMoreRow = tui.previousLines.findIndex(
			(line: string) => line.includes("more lines") && line.includes("to show more"),
		);
		assert.ok(showMoreRow >= 0, "expanded group must paint a show-more affordance");
		const col = tui.previousLines[showMoreRow].indexOf("to show more") + 1;
		inputHandler?.(`\x1b[<35;${col};${showMoreRow + 1}M`);
		const beforeExpanded = group.expanded;
		assert.equal(inputHandler?.(`\x1b[<0;${col};${showMoreRow + 1}M`)?.consume, true);
		assert.equal(group.expanded, beforeExpanded, "show-more must not collapse the group");
		assert.equal(previewOpened, true, "show-more opens the text preview");
	} finally {
		installToolMouseInteraction({});
		grouping.shutdown();
	}
});

test("codemode Input show-more 预览带 js 围栏（弹框按 Markdown 着色）", () => {
	const grouping = installToolGrouping(() => true);
	grouping.setTheme({
		fg: (_color: string, text: string) => text,
		bold: (text: string) => text,
		bg: (_slot: string, text: string) => text,
	});
	let inputHandler: ((data: string) => { consume?: boolean } | undefined) | undefined;
	const opened: string[] = [];
	try {
		const theme = {
			fg: (_color: string, text: string) => text,
			bold: (text: string) => text,
			bg: (_slot: string, text: string) => text,
		};
		const ui = {
			theme,
			requestRender() {},
			notify() {},
			async custom(factory: any) {
				const host = { requestRender() {}, terminal: { rows: 40, columns: 100 } };
				const view = factory?.(host, theme, {}, () => {});
				if (view && typeof view.render === "function") {
					opened.push(view.render(100).join("\n"));
				}
				return undefined;
			},
		} as any;
		const parent = new Container() as any;
		for (const [name, id] of [
			["read", "fence-a"],
			["bash", "fence-b"],
		] as const) {
			const component = new ToolExecutionComponent(
				name,
				id,
				{},
				{},
				undefined,
				ui,
				process.cwd(),
			) as any;
			component.updateResult({ content: [{ type: "text", text: "out" }], isError: false });
			parent.addChild(component);
		}
		const group = parent.children[0] as any;
		assert.ok(group instanceof ToolGroupComponent);
		group.setExpanded(true);

		// 第一段 Input 就是 codemode 脚本（无 code: 标签），行数限制调小让 Input 出现 show-more
		const { text, codeBlock } = formatToolInputBody({
			code: 'const a = await tools.bash({ command: "ls" })\nconsole.log(a)',
		});
		const ioView = new ExpandedToolIoView(theme, text, "out", false, 5, 1);
		ioView.setInputCode(codeBlock);
		const childTool = group.children[0] as Component & {
			setExpanded: (value: boolean) => void;
			expanded: boolean;
		};
		childTool.render = (width: number) => ["✓ Codemode", ...ioView.render(Math.max(1, width - 2))];
		childTool.setExpanded = () => {};
		childTool.expanded = true;

		const tui = {
			terminal: { columns: 100, write() {} },
			children: [parent],
			previousLines: [] as string[],
			previousViewportTop: 0,
			requestRender() {},
			doRender() {
				this.previousLines = group.render(100);
			},
		};
		installToolMouseInteraction({
			mode: "tui",
			hasUI: true,
			ui: {
				...ui,
				setWidget(_key: string, factory: any) {
					factory?.(tui, theme);
				},
				onTerminalInput(handler: typeof inputHandler) {
					inputHandler = handler;
					return () => undefined;
				},
			},
		});
		tui.doRender();
		const showMoreRow = tui.previousLines.findIndex(
			(line: string) => line.includes("more lines") && line.includes("to show more"),
		);
		assert.ok(showMoreRow >= 0, "Input 截断后应有 show-more 入口");
		const col = tui.previousLines[showMoreRow].indexOf("to show more") + 1;
		assert.equal(inputHandler?.(`\x1b[<0;${col};${showMoreRow + 1}M`)?.consume, true);
		// pi 的 Markdown 用完整语言名渲染围栏，并用 highlightCode 给代码行上色
		const fenced = opened.find((body) => body.includes("```javascript"));
		assert.ok(fenced, `Input 预览应带 javascript 围栏，实际: ${JSON.stringify(opened)}`);
		assert.match(fenced!, /\x1b\[38;2;\d+;\d+;\d+mconst\x1b\[39m a =/, "围栏内代码着语法色");
		assert.ok(!fenced!.includes("code:"), "预览正文不带 code: 标签");
	} finally {
		installToolMouseInteraction({});
		grouping.shutdown();
	}
});

test("collapsed diff card swallows card-wide clicks outside its remainder row", () => {
	// 伪造 pi 0.87 的结果区 MouseRegion：左键 click 整卡 setExpanded。
	const prototype = (ToolExecutionComponent as any).prototype;
	const originalHandleMouse = prototype.handleMouse;
	const delegated: Array<Record<string, unknown>> = [];
	prototype.handleMouse = function (event: any) {
		delegated.push({ type: event?.type, button: event?.button, y: event?.y });
		return { handled: true };
	};
	const plainTheme = {
		fg: (_color: string, text: string) => text,
		bg: (_color: string, text: string) => text,
		bold: (text: string) => text,
	};
	const diff = ["@@ -1,6 +1,6 @@"];
	// 正文里出现与 remainder 同款的文案，不能变成展开入口。
	diff.push("+   ↳ 2 lines returned · click to show more");
	for (let index = 2; index <= 6; index++) diff.push(`+code line ${index}`);
	const inner: any = renderRichToolResult(
		"edit",
		{ details: { diff: diff.join("\n") }, content: [] },
		{ expanded: false },
		plainTheme,
		{ args: { path: "a.ts" } },
		new WriteExecutionMetadataStore(),
		{ ...DEFAULT_TOOL_DISPLAY_CONFIG, editDiffCollapsedLines: 2 },
	);
	const result = insetComponent(inner);
	const card: any = {
		toolName: "edit",
		expanded: false,
		resultRendererComponent: result,
		render: (width: number) => ["✓ Edit a.ts", ...result.render(width)],
	};
	const strip = (line: string) => line.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
	const rows = (card.render(80) as string[]).map(strip);
	const bodyRow = rows.findIndex((line: string) => line.includes("2 lines returned"));
	const hintRow = rows.findIndex((line: string) => line.includes("more diff lines"));
	assert.ok(bodyRow >= 0 && hintRow >= 0, "collapsed diff renders body and remainder");
	const tui = {
		terminal: { columns: 80, write() {} },
		mode: "tui",
		requestRender() {},
	};
	try {
		installToolMouseInteraction({
			mode: "tui",
			hasUI: true,
			ui: {
				setWidget(_key: string, factory: any) {
					if (typeof factory === "function") factory(tui, plainTheme);
				},
				onTerminalInput() {
					return () => undefined;
				},
			},
		} as any);

		prototype.handleMouse.call(card, { type: "click", button: "left", y: bodyRow, width: 80 });
		assert.deepEqual(delegated, [], "正文行不能交给官方整卡 toggle");

		prototype.handleMouse.call(card, { type: "click", button: "left", y: hintRow, width: 80 });
		assert.equal(delegated.length, 1, "remainder 行仍走官方 toggle");
		assert.deepEqual(delegated[0], { type: "click", button: "left", y: hintRow });

		prototype.handleMouse.call(card, { type: "wheel", button: "none", y: bodyRow, width: 80 });
		const expandedCard: any = {
			...card,
			expanded: true,
			setExpanded(value: boolean) {
				this.expanded = value;
			},
			invalidate() {},
		};
		prototype.handleMouse.call(expandedCard, {
			type: "click",
			button: "left",
			y: bodyRow,
			width: 80,
		});
		assert.equal(delegated.length, 2, "wheel 仍走官方；展开卡 click 由扩展接管收起");
		assert.equal(expandedCard.expanded, false, "展开卡单击收起");
	} finally {
		installToolMouseInteraction({});
		prototype.handleMouse = originalHandleMouse;
	}
});

test("native mode hits the visible identical tool, not the offscreen duplicate", () => {
	let expanded: string | null = null;
	let inputHandler: ((data: string) => { consume?: boolean } | undefined) | undefined;
	const createTool = (id: string) => ({
		toolCallId: id,
		expanded: false,
		setExpanded(value: boolean) {
			this.expanded = value;
			if (value) expanded = id;
		},
		invalidate() {},
		render: () => ["✓ Bash(same)", "  └ same output (1 more line / click)"],
	});
	const offscreen = createTool("native-offscreen");
	const visible = createTool("native-visible");
	const tui = {
		terminal: { columns: 80, rows: 4, write() {} },
		children: [offscreen, visible],
		previousLines: [] as string[],
		previousViewportTop: 0,
		handleInput() {},
		requestRender() {},
		render(width: number) {
			return this.children.flatMap((child: any) => child.render(width));
		},
		doRender() {
			this.previousLines = this.render(80);
			// Native TUI keeps the full buffer; viewport top selects the on-screen window.
			this.previousViewportTop = 2;
		},
	};
	installToolMouseInteraction({
		mode: "tui",
		hasUI: true,
		ui: {
			setWidget(_key: string, factory: any) {
				factory?.(tui, { fg: (_c: string, text: string) => text });
			},
			onTerminalInput(handler: typeof inputHandler) {
				inputHandler = handler;
				return () => undefined;
			},
		},
	});
	try {
		tui.doRender();
		// Screen row 2 = buffer index 3 (visible tool hint): 3 - 2 + 1 = 2.
		const hintCol = tui.previousLines[3].indexOf("/ click") + 1;
		assert.deepEqual(inputHandler?.(`\x1b[<0;${hintCol};2M`), { consume: true });
		assert.equal(expanded, "native-visible");
		assert.equal(offscreen.expanded, false);
	} finally {
		installToolMouseInteraction({});
	}
});

test("native mode hits offset columns after parent layout prefix", async () => {
	let inputHandler: ((data: string) => { consume?: boolean } | undefined) | undefined;
	let renderRequests = 0;
	const PREFIX = "    ";
	const toolLines = ["✓ Bash(echo ok)", "  └ 1 line output (ctrl+o expand / click)"];
	const tool = {
		toolCallId: "prefixed-tool",
		expanded: false,
		setExpanded(value: boolean) {
			this.expanded = value;
		},
		invalidate() {},
		render: () => toolLines.slice(),
	};
	const tui = {
		terminal: { columns: 80, rows: 10, write() {} },
		children: [tool],
		previousLines: [] as string[],
		previousViewportTop: 0,
		handleInput() {},
		requestRender() {
			renderRequests++;
		},
		render() {
			// Parent layout adds a visible indent after the tool paints its own lines.
			return this.children.flatMap((child: any) =>
				child.render().map((line: string) => PREFIX + line),
			);
		},
		doRender() {
			this.previousLines = this.render();
		},
	};
	installToolMouseInteraction({
		mode: "tui",
		hasUI: true,
		ui: {
			setWidget(_key: string, factory: any) {
				factory?.(tui, { fg: (_c: string, text: string) => text });
			},
			onTerminalInput(handler: typeof inputHandler) {
				inputHandler = handler;
				return () => undefined;
			},
		},
	});
	try {
		tui.doRender();
		const finalHint = tui.previousLines[1];
		assert.equal(finalHint, PREFIX + toolLines[1]);
		assert.doesNotMatch(finalHint, /\x1b_cc:t/);
		assert.ok(tui.previousLines.every((line) => !/\x1b_cc:t/.test(line)));

		const oldCol = toolLines[1].indexOf("(ctrl+o expand / click)") + 1;
		const offsetCol = finalHint.indexOf("(ctrl+o expand / click)") + 1;
		assert.notEqual(oldCol, offsetCol);

		// Pre-prefix columns must miss; only the final painted columns hit.
		assert.equal(inputHandler?.(`\x1b[<35;${oldCol};2M`), undefined);
		await new Promise<void>((resolve) => process.nextTick(resolve));
		assert.equal(renderRequests, 0, "old columns do not hover the offset hint");
		assert.equal(tool.expanded, false);
		assert.equal(inputHandler?.(`\x1b[<0;${oldCol};2M`), undefined);
		assert.equal(tool.expanded, false);

		inputHandler?.(`\x1b[<35;${offsetCol};2M`);
		await new Promise<void>((resolve) => process.nextTick(resolve));
		assert.equal(renderRequests, 1, "offset columns hover the final painted hint");
		assert.deepEqual(inputHandler?.(`\x1b[<0;${offsetCol};2M`), { consume: true });
		assert.equal(tool.expanded, true);
	} finally {
		installToolMouseInteraction({});
	}
});

test("expanded group identical show-more labels open their own content", () => {
	const grouping = installToolGrouping(() => true);
	grouping.setTheme({
		fg: (_color: string, text: string) => text,
		bold: (text: string) => text,
		bg: (_slot: string, text: string) => text,
	});
	let inputHandler: ((data: string) => { consume?: boolean } | undefined) | undefined;
	const opened: string[] = [];
	try {
		const theme = {
			fg: (_color: string, text: string) => text,
			bold: (text: string) => text,
			bg: (_slot: string, text: string) => text,
		};
		const ui = {
			theme,
			requestRender() {},
			notify() {},
			async custom(factory: any) {
				const host = {
					requestRender() {},
					terminal: { rows: 40, columns: 100 },
				};
				const view = factory?.(host, theme, {}, () => {});
				if (view && typeof view.render === "function") {
					opened.push(view.render(100).join("\n"));
				}
				return undefined;
			},
		} as any;
		const parent = new Container() as any;
		// Three tools so A/B share the same branch prefix (not the last-child └).
		for (const [name, id] of [
			["read", "dup-a"],
			["bash", "dup-b"],
			["grep", "dup-c"],
		] as const) {
			const component = new ToolExecutionComponent(
				name,
				id,
				{},
				{},
				undefined,
				ui,
				process.cwd(),
			) as any;
			component.updateResult({
				content: [{ type: "text", text: "placeholder" }],
				isError: false,
			});
			parent.addChild(component);
		}
		const group = parent.children[0] as any;
		assert.ok(group instanceof ToolGroupComponent);
		group.setExpanded(true);

		const longOut = (tag: string) => `${tag}\n${"line\n".repeat(20)}`;
		const viewA = new ExpandedToolIoView(theme, "", longOut("UNIQUE_A_CONTENT"), false, 2, 2);
		const viewB = new ExpandedToolIoView(theme, "", longOut("UNIQUE_B_CONTENT"), false, 2, 2);
		const childA = group.children[0] as Component & { expanded: boolean };
		const childB = group.children[1] as Component & { expanded: boolean };
		const childC = group.children[2] as Component & { expanded: boolean };
		childA.expanded = true;
		childB.expanded = true;
		childC.expanded = true;
		childA.render = (width: number) => [`✓ child A`, ...viewA.render(Math.max(1, width - 2))];
		childB.render = (width: number) => [`✓ child B`, ...viewB.render(Math.max(1, width - 2))];
		childC.render = () => ["✓ child C", "  └ short"];

		const tui = {
			terminal: { columns: 100, write() {} },
			children: [parent],
			previousLines: [] as string[],
			previousViewportTop: 0,
			requestRender() {},
			doRender() {
				this.previousLines = group.render(100);
			},
		};
		installToolMouseInteraction({
			mode: "tui",
			hasUI: true,
			ui: {
				...ui,
				setWidget(_key: string, factory: any) {
					factory?.(tui, theme);
				},
				onTerminalInput(handler: typeof inputHandler) {
					inputHandler = handler;
					return () => undefined;
				},
			},
		});
		tui.doRender();
		assert.ok(
			tui.previousLines.every((line) => !/\x1b_cc:[tv]/.test(line)),
			"markers must not leak into previousLines",
		);
		const showMoreRows = tui.previousLines
			.map((line, index) =>
				line.includes("more lines") && line.includes("to show more") ? index : -1,
			)
			.filter((index) => index >= 0);
		assert.ok(showMoreRows.length >= 2, "need two identical show-more footers");
		const plainLabels = showMoreRows.map((row) =>
			tui.previousLines[row]
				.replace(/\x1b\[[0-9;]*m/g, "")
				.replace(/\s+/g, " ")
				.trim(),
		);
		assert.equal(plainLabels[0], plainLabels[1], "labels must be text-identical");

		const secondRow = showMoreRows[1];
		const col = tui.previousLines[secondRow].indexOf("to show more") + 1;
		assert.equal(inputHandler?.(`\x1b[<0;${col};${secondRow + 1}M`)?.consume, true);
		assert.ok(
			opened.some((text) => text.includes("UNIQUE_B_CONTENT")),
			`second show-more must open second body, got ${JSON.stringify(opened)}`,
		);
		assert.ok(
			!opened.some((text) => text.includes("UNIQUE_A_CONTENT")),
			"second show-more must not open first body",
		);
	} finally {
		installToolMouseInteraction({});
		grouping.shutdown();
	}
});

test("ccstyle mode off restores native mouse input: no hover/click, wheel still scrolls", async () => {
	const inputListeners = new Set<(data: string) => { consume?: boolean } | undefined>();
	const terminalWrites: string[] = [];
	let renderRequests = 0;
	let expandedToolId: string | null = null;
	const contentBox = {
		render() {
			return ["  └ expanded card body"];
		},
	};
	const tool = {
		toolCallId: "tool-1",
		expanded: false,
		contentBox,
		children: [contentBox],
		setExpanded(value: boolean) {
			this.expanded = value;
			if (value) expandedToolId = "tool-1";
			else expandedToolId = null;
		},
		invalidate() {},
		render() {
			return this.expanded
				? ["✓ Bash(echo ok)", ...this.contentBox.render()]
				: ["✓ Bash(echo ok)", "  └ 1 line output (ctrl+o expand / click)"];
		},
	};
	const terminal = {
		columns: 80,
		rows: 24,
		write(data: string) {
			terminalWrites.push(data);
		},
	};
	const tui = {
		terminal,
		children: [tool],
		previousLines: [] as string[],
		previousViewportTop: 0,
		focusedComponent: null as { handleInput(data: string): void } | null,
		requestRender() {
			renderRequests++;
		},
		render(width: number) {
			return this.children.flatMap((child: any) => child.render(width));
		},
		doRender() {
			this.previousLines = this.render(80);
		},
		handleInput(data: string) {
			for (const listener of inputListeners) {
				if (listener(data)?.consume) return;
			}
			this.focusedComponent?.handleInput?.(data);
		},
	};
	const ctx = {
		mode: "tui",
		hasUI: true,
		ui: {
			notify() {},
			setStatus() {},
			setWidget(_key: string, factory: any) {
				factory?.(tui, { fg: (_color: string, text: string) => text });
			},
			onTerminalInput(handler: (data: string) => { consume?: boolean } | undefined) {
				inputListeners.add(handler);
				return () => inputListeners.delete(handler);
			},
		},
	};
	const commands = new Map<string, any>();
	const events = new Map<string, Function>();
	const pi = {
		registerCommand(name: string, options: any) {
			commands.set(name, options);
		},
		registerShortcut() {},
		registerEntryRenderer() {},
		on(name: string, handler: Function) {
			events.set(name, handler);
		},
	};
	try {
		claudeCodeStyleExtension(pi as any);
		const command = commands.get("ccstyle");
		// /ccstyle writes the user's real config; back it up and restore it.
		const savedConfig = existsSync(CONFIG_PATH) ? readFileSync(CONFIG_PATH, "utf8") : null;
		try {
			await events.get("session_start")?.({}, ctx);
			await new Promise<void>((resolve) => setTimeout(resolve, 0));
			tui.doRender();

			const hintLine = tui.previousLines.find((line: string) => line.includes("/ click"));
			assert.ok(hintLine);
			const row = tui.previousLines.indexOf(hintLine) + 1;
			const col = hintLine.indexOf("/ click") + 1;

			// Baseline in on mode: press records, matching release collapses, hover repaints.
			tui.handleInput(`\x1b[<0;${col};${row}M`);
			assert.equal(expandedToolId, "tool-1");
			tui.doRender();
			tui.handleInput(`\x1b[<0;${col};${row}M`);
			assert.equal(expandedToolId, "tool-1", "press alone does not collapse");
			// 松手位置不同视为拖动选择，保持展开。
			tui.handleInput(`\x1b[<0;${col + 4};${row}m`);
			assert.equal(expandedToolId, "tool-1", "drag release keeps the card expanded");
			tui.handleInput(`\x1b[<0;${col};${row}M`);
			tui.handleInput(`\x1b[<0;${col};${row}m`);
			assert.equal(expandedToolId, null, "single click collapses the expanded card");
			tui.doRender();
			const rendersBeforeHover = renderRequests;
			tui.handleInput(`\x1b[<35;${col};${row}M`);
			assert.ok(renderRequests > rendersBeforeHover, "hover repaints in on mode");

			// /ccstyle off: hover/click go native, motion reporting stops.
			await command.handler("off", ctx);
			assert.ok(
				terminalWrites.includes("\x1b[?1006l\x1b[?1003l\x1b[?1000l"),
				"off mode fully disables mouse reporting so terminal scrollback wheel scrolling resumes",
			);
			const rendersAfterOff = renderRequests;
			tui.handleInput(`\x1b[<35;${col};${row}M`);
			assert.equal(renderRequests, rendersAfterOff, "off mode: hover has no effect");
			tui.handleInput(`\x1b[<0;${col};${row}M`);
			assert.equal(expandedToolId, null, "off mode: tool click does not expand");
			assert.equal(tool.expanded, false, "off mode: tool stays collapsed");
			let editorInputs = 0;
			tui.focusedComponent = {
				handleInput(data: string) {
					if (data === "\x1b[<65;20;3M") editorInputs++;
				},
			};
			tui.handleInput("\x1b[<65;20;3M");
			assert.equal(editorInputs, 1, "off mode: wheel passes through to native scrolling");
			// No motion re-enable on subsequent paints while off.
			terminalWrites.length = 0;
			tui.doRender();
			assert.ok(
				!terminalWrites.some((write) => write.includes("?1003h")),
				"off mode: paints do not re-enable motion",
			);

			// Back to on: click affordances return.
			await command.handler("on", ctx);
			tui.handleInput(`\x1b[<0;${col};${row}M`);
			assert.equal(expandedToolId, "tool-1", "on mode: tool click expands again");
		} finally {
			if (savedConfig === null) rmSync(CONFIG_PATH, { force: true });
			else writeFileSync(CONFIG_PATH, savedConfig);
		}
	} finally {
		installToolMouseInteraction({});
	}
});

test("pointer drag between press and release cancels the collapse", () => {
	let inputHandler: ((data: string) => { consume?: boolean } | undefined) | undefined;
	// expanded-card 命中要求卡有内容框：行数决定可点击区域。
	const contentBox = { render: () => ["line a", "line b"] };
	const card = {
		toolCallId: "card-1",
		expanded: true,
		children: [contentBox],
		contentBox,
		setExpanded(value: boolean) {
			this.expanded = value;
		},
		invalidate() {},
		render() {
			return this.expanded
				? ["✓ bash", ...contentBox.render()]
				: ["✓ bash", "... (3 more lines, ctrl+o to expand)"];
		},
	};
	const tui = {
		terminal: { columns: 40, write() {} },
		children: [card],
		previousLines: card.render(),
		previousViewportTop: 0,
		requestRender() {},
		doRender() {
			this.previousLines = card.render();
		},
	};
	installToolMouseInteraction({
		mode: "tui",
		hasUI: true,
		ui: {
			setWidget(_key: string, factory: any) {
				if (typeof factory === "function") factory(tui, { fg: (_c: string, t: string) => t });
			},
			onTerminalInput(handler: typeof inputHandler) {
				inputHandler = handler;
				return () => undefined;
			},
		},
	});
	try {
		tui.doRender();
		// 卡内按下后拖过容差（1 格）再松手：不算单击。
		inputHandler?.("\x1b[<0;5;2M");
		inputHandler?.("\x1b[<32;5;4M");
		inputHandler?.("\x1b[<0;5;2m");
		assert.equal(card.expanded, true, "拖动后松开不收起卡");

		// 按下后未移动就滚轮：待结算的按下直接作废。
		inputHandler?.("\x1b[<0;5;2M");
		inputHandler?.("\x1b[<64;5;2M");
		inputHandler?.("\x1b[<0;5;2m");
		assert.equal(card.expanded, true, "滚轮打断后的松手不收起卡");

		// 同一格按下与松开仍是一次单击。
		inputHandler?.("\x1b[<0;5;2M");
		inputHandler?.("\x1b[<0;5;2m");
		assert.equal(card.expanded, false, "同格单击收起卡");
	} finally {
		installToolMouseInteraction({});
	}
});

/** 惰性 Proxy fullscreen：requestRender 每次 get 返回新函数（isLazyProxyTui 判定）。 */
class FakeFullscreenTui {
	mode = "fullscreen";
	official: string[] = [];
	previousLines: string[] = [];
	previousViewportTop = 0;
	currentLayout: any = null;
	focusedComponent: any;
	renderedOverlayLayouts: any[] | undefined;
	scrollToEndIndicatorRect: any;
	terminal: any;

	constructor(written: string[]) {
		this.terminal = { columns: 80, rows: 24, write: (data: string) => written.push(data) };
	}

	get requestRender() {
		return (_value?: boolean) => undefined;
	}

	hasOverlay() {
		return false;
	}

	handleViewportInput(data: string) {
		this.official.push(data);
		return "official";
	}
}

function fullscreenToolFixture() {
	const collapsedLines = ["✓ bash", "line a", "... (5 more lines, ctrl+o to expand)"];
	const expandedLines = ["✓ bash", "line a", "line b"];
	const tool: any = {
		toolCallId: "fs-1",
		expanded: false,
		setExpanded(value: boolean) {
			this.expanded = value;
		},
		invalidate() {},
		render() {
			return this.expanded ? expandedLines : collapsedLines;
		},
	};
	return { tool, collapsedLines, expandedLines };
}

function fullscreenLayout(lines: string[], component: any) {
	return {
		root: {
			clip: { x: 0, y: 0, width: 80, height: 24 },
			rect: { x: 0, y: 0, width: 80, height: lines.length },
			lines,
			component,
			children: [],
		},
	};
}

/** 带滚动视口的布局：线索行 leaf 挂在 scroll box 下，点击要能回溯到视口。 */
function scrollableLayout(lines: string[], component: any, top: number) {
	const leaf: any = {
		component,
		rect: { x: 0, y: top, width: 80, height: lines.length },
		clip: { x: 0, y: top, width: 80, height: lines.length },
		lines,
		children: [],
	};
	const scrollBox: any = {
		rect: { x: 0, y: 0, width: 80, height: 20 },
		clip: { x: 0, y: 0, width: 80, height: 20 },
		children: [leaf],
		scrollContentLines: [],
		scrollView: { scrollTop: 7, isFollowingEnd: true, scrollTo() {} },
	};
	leaf.parent = scrollBox;
	const root: any = {
		rect: { x: 0, y: 0, width: 80, height: 24 },
		clip: { x: 0, y: 0, width: 80, height: 24 },
		children: [scrollBox],
	};
	scrollBox.parent = root;
	return { layout: { root }, view: scrollBox.scrollView };
}

test("fullscreen install patches viewport input and expands a collapsed tool from its hint", () => {
	const written: string[] = [];
	const tui = new FakeFullscreenTui(written);
	const { tool, collapsedLines } = fullscreenToolFixture();
	tui.currentLayout = fullscreenLayout(collapsedLines, tool);
	const theme = { fg: (_color: string, text: string) => text };
	try {
		installToolMouseInteraction({
			mode: "tui",
			hasUI: true,
			ui: {
				setWidget(_key: string, factory: any) {
					if (typeof factory === "function") factory(tui, theme);
				},
				onTerminalInput() {
					return () => undefined;
				},
			},
		});
		assert.ok(written.includes("\x1b[?1003h\x1b[?1006h"), "fullscreen 下补开无按键 hover 上报");

		// 提示文本以外的正文行不是展开入口，包照旧交给官方链。
		assert.equal(tui.handleViewportInput("\x1b[<0;2;2M"), "official");
		assert.equal(tool.expanded, false, "正文行不展开折叠卡");

		// 布局外的坐标没有命中任何 leaf，照旧放行官方。
		assert.equal(tui.handleViewportInput("\x1b[<0;2;20M"), "official");

		// widget 每次绘制都要复核 patch 与回底同步；渲染结果仍是可绘制的行。
		const widget = getScrollButtonWidget();
		assert.ok(Array.isArray(widget?.render(80)), "回到底部 widget 可渲染");

		// 展开时停在当前滚动位置，脱离底部跟随由官方回底按钮接手。
		const scrollCalls: Array<[number, any]> = [];
		(tui as any).getPrimaryScrollView = () => ({
			scrollTop: 7,
			isFollowingEnd: true,
			scrollTo: (top: number, options: any) => scrollCalls.push([top, options]),
		});
		const hintCol = collapsedLines[2]!.indexOf("(") + 2;
		assert.deepEqual(tui.handleViewportInput(`\x1b[<0;${hintCol};3M`), { consume: true });
		assert.equal(tool.expanded, true, "点击提示文本展开卡");
		assert.deepEqual(scrollCalls, [[7, { disableFollow: true }]], "展开时关掉底部跟随");
	} finally {
		installToolMouseInteraction({});
	}
});

test("展开时按点击行在视口里的位置决定冻结还是继续跟随", () => {
	const written: string[] = [];
	const tui = new FakeFullscreenTui(written);
	const scrollCalls: Array<[number, any]> = [];
	try {
		installToolMouseInteraction({
			mode: "tui",
			hasUI: true,
			ui: {
				setWidget(_key: string, factory: any) {
					if (typeof factory === "function") factory(tui, { fg: (_c: string, t: string) => t });
				},
				onTerminalInput() {
					return () => undefined;
				},
			},
		});
		const clickHint = (top: number) => {
			const { tool, collapsedLines } = fullscreenToolFixture();
			const fixture = scrollableLayout(collapsedLines, tool, top);
			tui.currentLayout = fixture.layout;
			(tui as any).getPrimaryScrollView = () => ({
				scrollTop: 7,
				isFollowingEnd: true,
				scrollTo: (value: number, options: any) => scrollCalls.push([value, options]),
			});
			const hintCol = collapsedLines[2]!.indexOf("(") + 2;
			assert.deepEqual(tui.handleViewportInput(`\x1b[<0;${hintCol};${top + 3}M`), {
				consume: true,
			});
			assert.equal(tool.expanded, true, "点击提示文本展开卡");
			return scrollCalls.length;
		};

		// 点击行在视口上半屏：冻结，展开时点击行留在原处。
		assert.equal(clickHint(2), 1, "上半屏展开时冻结视口");
		assert.deepEqual(scrollCalls[0], [7, { disableFollow: true }]);

		// 点击行贴着视口底部：冻结只会把展开的内容全推到屏幕外，继续跟随。
		assert.equal(clickHint(14), 1, "下半屏展开时不冻结视口");
		assert.equal(getScrollButtonVisible(), false, "继续跟随时不亮回到底部按钮");
	} finally {
		installToolMouseInteraction({});
	}
});

test("fullscreen wheel motion cancels a pending collapse and re-enables motion only once", () => {
	const written: string[] = [];
	const tui = new FakeFullscreenTui(written);
	const { tool, collapsedLines } = fullscreenToolFixture();
	tui.currentLayout = fullscreenLayout(collapsedLines, tool);
	const theme = { fg: (_color: string, text: string) => text };
	let widgetFactory: any;
	const ctx = {
		mode: "tui",
		hasUI: true,
		ui: {
			setWidget(_key: string, factory: any) {
				widgetFactory = factory;
				if (typeof factory === "function") factory(tui, theme);
			},
			onTerminalInput() {
				return () => undefined;
			},
		},
	};
	try {
		installToolMouseInteraction(ctx);
		assert.equal(
			written.filter((chunk) => chunk.includes("?1003h")).length,
			1,
			"首帧补开一次 DECSET 1003",
		);
		// widget 每次重绘都会重跑一次补开逻辑：已开启时必须早退。
		widgetFactory(tui, theme);
		assert.equal(
			written.filter((chunk) => chunk.includes("?1003h")).length,
			1,
			"已开启就不再重复写 DECSET 1003",
		);

		const hintCol = collapsedLines[2]!.indexOf("(") + 2;
		assert.equal(tui.handleViewportInput(`\x1b[<35;${hintCol};3M`), "official");
		assert.equal(sharedToolHoverState().toolCallId, "fs-1", "hover 落到折叠卡提示上");
		assert.equal(tui.handleViewportInput("\x1b[<35;2;2M"), "official");
		assert.equal(sharedToolHoverState().toolCallId ?? null, null, "移出提示就清高亮");
	} finally {
		installToolMouseInteraction({});
	}
});

test("fullscreen install keeps the official chain for the viewport input it cannot judge", () => {
	const written: string[] = [];
	const tui = new FakeFullscreenTui(written);
	const { tool, collapsedLines } = fullscreenToolFixture();
	tui.currentLayout = fullscreenLayout(collapsedLines, tool);
	const theme = { fg: (_color: string, text: string) => text };
	try {
		installToolMouseInteraction({
			mode: "tui",
			hasUI: true,
			ui: {
				setWidget(_key: string, factory: any) {
					if (typeof factory === "function") factory(tui, theme);
				},
				onTerminalInput() {
					return () => undefined;
				},
			},
		});

		// 无 overlay：包直接走官方链。
		assert.equal(tui.handleViewportInput("\x1b[<0;2;9M"), "official");
		assert.equal(tui.official.length, 1);

		// 落在 overlay 矩形内：交给官方 dispatchMouseToOverlay。
		tui.hasOverlay = () => true;
		tui.renderedOverlayLayouts = [
			{ col: 0, row: 0, width: 80, height: 24, entry: { component: {} } },
		];
		assert.equal(tui.handleViewportInput("\x1b[<0;10;5M"), "official");

		// overlay 还没画出布局：本帧无法判断命中，返回 undefined 让 overlay 自己处理。
		tui.renderedOverlayLayouts = [];
		assert.equal(tui.handleViewportInput("\x1b[<0;10;5M"), undefined);

		// 焦点 overlay 不在上一帧的矩形列表里：同样不能拿旧布局判点击。
		tui.renderedOverlayLayouts = [
			{ col: 0, row: 0, width: 80, height: 24, entry: { component: { stale: true } } },
		];
		tui.focusedComponent = { fresh: true };
		(tui as any).isOverlayFocused = () => true;
		assert.equal(tui.handleViewportInput("\x1b[<0;10;5M"), undefined);

		// 官方滚动条列：点击交给官方拖动，扩展不接手。
		tui.hasOverlay = () => false;
		tui.currentLayout.root.scrollView = { isScrollbarVisible: true, getContentWidth: () => 79 };
		assert.equal(tui.handleViewportInput("\x1b[<0;80;2M"), "official");

		// 官方回到底部指示器优先于工具卡。
		tui.scrollToEndIndicatorRect = { row: 0, column: 0, width: 10 };
		assert.equal(tui.handleViewportInput("\x1b[<0;3;1M"), "official");
	} finally {
		installToolMouseInteraction({});
		assert.equal(
			tui.handleViewportInput("\x1b[<0;2;9M"),
			"official",
			"teardown 还原官方的 handleViewportInput",
		);
	}
});

test("frozen headless tui survives repeated install and teardown across sessions", () => {
	const makeFrozenTui = () =>
		Object.freeze({
			terminal: Object.freeze({ columns: 92, rows: 40, kittyProtocolActive: false }),
			requestRender() {},
		});
	const theme = { fg: (_color: string, text: string) => text };
	const makeCtx = (tui: unknown) => ({
		mode: "tui",
		hasUI: true,
		ui: {
			setWidget(_key: string, factory: any) {
				if (typeof factory === "function") factory(tui, theme);
			},
			onTerminalInput() {
				return () => undefined;
			},
		},
	});
	const ownerA = {};
	const ownerB = {};
	const tuiA = makeFrozenTui();
	const tuiB = makeFrozenTui();
	try {
		assert.doesNotThrow(() => installToolMouseInteraction(makeCtx(tuiA), ownerA));
		assert.equal(getToolMouseTui(), tuiA);

		// 模拟同进程内加载第二个会话：teardown 上一个冻结 tui 后安装新的。
		assert.doesNotThrow(() => installToolMouseInteraction(makeCtx(tuiB), ownerB));
		assert.equal(getToolMouseTui(), tuiB);

		assert.doesNotThrow(() => teardownToolMouseInteraction(ownerB));
		assert.equal(getToolMouseTui(), null, "teardown 必须清空缓存的 tui 引用");
	} finally {
		teardownToolMouseInteraction();
	}
});
