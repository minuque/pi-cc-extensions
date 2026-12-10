import assert from "node:assert/strict";
import test from "node:test";
import {
	config,
	formatConfigStatus,
	normalizeConfig,
	setConfig,
} from "../extensions/config/config.ts";
import {
	FOOTER_NERD_ICON_CACHE,
	FOOTER_NERD_ICON_GIT,
	FOOTER_NERD_ICON_MCP,
	FOOTER_NERD_ICON_TOKENS,
	applyCustomFooter,
	clearCustomFooter,
	colorGitStatus,
	footerGlyphs,
	formatXaiFooterChip,
	isUsingSubscription,
	modelChip,
	parseGitStats,
} from "../extensions/feature/shell/footer.ts";
import {
	DEFAULT_FOOTER_CHIP_LAYOUT,
	DEFAULT_FOOTER_LINE1_KEYS,
	DEFAULT_FOOTER_LINE2_KEYS,
	FOOTER_COST_KEY,
	FOOTER_GIT_KEY,
	FOOTER_TOKENS_KEY,
	isBuiltinFooterKey,
	PI_USAGE_KEY,
	PI_USAGE_SOURCE,
	defaultFooterLine,
	footerChipDescription,
	isSkippedFooterStatusKey,
	moveFooterKeyToLine,
	normalizeFooterChipLayout,
	reorderFooterKey,
	resolveFooterChipLayout,
	shiftFooterKeyLine,
	toggleFooterKeyHidden,
	visibleFooterPluginTexts,
} from "../extensions/feature/shell/footer-layout.ts";

test("normalizeConfig defaults enableCustomFooter on and honors explicit off", () => {
	assert.equal(normalizeConfig({}).enableCustomFooter, true);
	assert.equal(normalizeConfig({ enableCustomFooter: false }).enableCustomFooter, false);
	assert.match(formatConfigStatus(normalizeConfig({})), /footer=on/);
	assert.match(formatConfigStatus(normalizeConfig({ enableCustomFooter: false })), /footer=off/);
	assert.equal(normalizeConfig({}).footerNerdIcons, true);
	assert.equal(normalizeConfig({ footerNerdIcons: false }).footerNerdIcons, false);
	assert.match(formatConfigStatus(normalizeConfig({})), /footerIcons=nerd/);
	assert.match(
		formatConfigStatus(normalizeConfig({ footerNerdIcons: false })),
		/footerIcons=plain/,
	);
	assert.equal(normalizeConfig({}).footerTokenRate, true);
	assert.equal(normalizeConfig({ footerTokenRate: false }).footerTokenRate, false);
	assert.equal(normalizeConfig({}).footerTokenRateMode, "average");
	assert.equal(normalizeConfig({ footerTokenRateMode: "live" }).footerTokenRateMode, "live");
	assert.equal(normalizeConfig({ footerTokenRateMode: "instant" }).footerTokenRateMode, "average");
	assert.match(formatConfigStatus(normalizeConfig({})), /footerTokenRate=on/);
	assert.match(formatConfigStatus(normalizeConfig({})), /footerTokenRateMode=average/);
	assert.equal(normalizeConfig({}).footerTokenRateTtft, true);
	assert.equal(normalizeConfig({ footerTokenRateTtft: false }).footerTokenRateTtft, false);
	assert.match(formatConfigStatus(normalizeConfig({})), /footerTokenRateTtft=on/);
	assert.match(
		formatConfigStatus(normalizeConfig({ footerTokenRateTtft: false })),
		/footerTokenRateTtft=off/,
	);
	assert.equal(normalizeConfig({}).footerSessionTokens, false);
	assert.equal(normalizeConfig({ footerSessionTokens: true }).footerSessionTokens, true);
	assert.match(formatConfigStatus(normalizeConfig({})), /footerSessionTokens=off/);
});

test("footerGitStatsMode defaults to working and accepts only known modes", () => {
	assert.equal(normalizeConfig({}).footerGitStatsMode, "working");
	assert.equal(normalizeConfig({ footerGitStatsMode: "working" }).footerGitStatsMode, "working");
	assert.equal(normalizeConfig({ footerGitStatsMode: "branch" }).footerGitStatsMode, "branch");
	for (const value of ["invalid", "", true, 42, null]) {
		assert.equal(normalizeConfig({ footerGitStatsMode: value }).footerGitStatsMode, "working");
	}
	assert.match(formatConfigStatus(normalizeConfig({})), /footerGitStats=working/);
	assert.match(
		formatConfigStatus(normalizeConfig({ footerGitStatsMode: "branch" })),
		/footerGitStats=branch/,
	);
});

test("model chip joins effort with a circle instead of a separator dot", () => {
	const theme = {
		fg: (color: string, text: string) => `{${color}}${text}{/}`,
	};
	const color = (text: string) => `{think}${text}{/}`;
	assert.equal(
		modelChip(theme, "claude-sonnet", "high", color),
		"{accent}claude-sonnet{/} {think}\u25d5 high{/}",
	);
	assert.equal(modelChip(theme, "claude-sonnet", "off", color), "{accent}claude-sonnet{/}");
});

test("git status symbols take a color by role", () => {
	const theme = {
		fg: (color: string, text: string) => `{${color}}${text}{/}`,
	};
	assert.equal(
		colorGitStatus(theme, "=!\u21e12\u21e33"),
		"{error}={/}{warning}!{/}{success}\u21e1{/}{success}2{/}{error}\u21e3{/}{error}3{/}",
	);
	assert.equal(colorGitStatus(theme, "?"), "{muted}?{/}");
});

test("isUsingSubscription follows OAuth subscription metadata, not the provider name", () => {
	assert.equal(isUsingSubscription("openai", true, true), true);
	assert.equal(isUsingSubscription("openai", false, true), false);
	assert.equal(isUsingSubscription("xai", false, true), false);
	assert.equal(isUsingSubscription("anthropic", true, true), true);
	assert.equal(isUsingSubscription("anthropic", true, false), false);
	assert.equal(isUsingSubscription("anthropic", false, undefined), false);
	assert.equal(isUsingSubscription("kimi-coding", false, undefined), true);
	assert.equal(isUsingSubscription(undefined, false, undefined), false);
});

test("custom footer marks cost as subscription only for OAuth subscription auth", () => {
	const previous = { ...config };
	const renderLine = ({
		provider,
		usingOAuth,
		oauthIsSubscription,
		cost,
	}: {
		provider: string;
		usingOAuth: boolean;
		oauthIsSubscription?: boolean;
		cost: number;
	}) => {
		let footer!: { render: (width: number) => string[]; dispose: () => void };
		const ctx = {
			cwd: process.cwd(),
			hasUI: true,
			model: { provider, id: "gpt-x", contextWindow: 200_000, reasoning: false },
			thinkingLevel: "off",
			getContextUsage: () => undefined,
			modelRegistry: {
				isUsingOAuth: () => usingOAuth,
				getProvider: () => ({ auth: { oauth: { isSubscription: oauthIsSubscription } } }),
			},
			sessionManager: {
				getBranch: () => [],
				getEntries: () =>
					cost > 0
						? [
								{
									type: "message",
									message: {
										role: "assistant",
										usage: { cost: { total: cost }, totalTokens: 10 },
									},
								},
							]
						: [],
				getLeafId: () => null,
				getSessionName: () => undefined,
			},
			ui: {
				setFooter: (factory: (tui: unknown, theme: unknown, data: unknown) => typeof footer) => {
					footer = factory(
						{ requestRender: () => {} },
						{
							fg: (_color: string, text: string) => text,
							getThinkingBorderColor: () => (text: string) => text,
						},
						{
							getGitBranch: () => undefined,
							getExtensionStatuses: () => new Map(),
							onBranchChange: () => () => {},
						},
					);
				},
			},
		};
		applyCustomFooter(ctx as never);
		try {
			return footer.render(200).join("\n");
		} finally {
			footer.dispose();
		}
	};
	try {
		setConfig(normalizeConfig({ ...config, enableCustomFooter: true }));
		const apiKey = renderLine({
			provider: "openai",
			usingOAuth: false,
			oauthIsSubscription: true,
			cost: 0.5,
		});
		assert.match(apiKey, /\$0\.50/);
		assert.doesNotMatch(apiKey, /\bsub\b/);
		const oauth = renderLine({
			provider: "openai",
			usingOAuth: true,
			oauthIsSubscription: true,
			cost: 0.5,
		});
		assert.match(oauth, /\$0\.50 sub/);
		const nonSubscriptionOAuth = renderLine({
			provider: "anthropic",
			usingOAuth: true,
			oauthIsSubscription: false,
			cost: 0.5,
		});
		assert.doesNotMatch(nonSubscriptionOAuth, /\bsub\b/);
		const kimiApiKey = renderLine({
			provider: "kimi-coding",
			usingOAuth: false,
			cost: 0,
		});
		assert.match(kimiApiKey, /\$0\.00 sub/);
		const freeApiKey = renderLine({
			provider: "openai",
			usingOAuth: false,
			oauthIsSubscription: true,
			cost: 0,
		});
		assert.doesNotMatch(freeApiKey, /\$0\.00/);
	} finally {
		setConfig(previous);
	}
});

test("footerGlyphs drops Nerd Font icons when disabled", () => {
	assert.deepEqual(footerGlyphs(true), {
		git: FOOTER_NERD_ICON_GIT,
		cache: FOOTER_NERD_ICON_CACHE,
		mcp: FOOTER_NERD_ICON_MCP,
		tokens: FOOTER_NERD_ICON_TOKENS,
	});
	// token 芯片不能只剩数字：纯文本模式退回 Σ。
	assert.deepEqual(footerGlyphs(false), { git: "", cache: "", mcp: "", tokens: "Σ" });
});

test("normalizeConfig defaults builtin chips on their original lines", () => {
	const next = normalizeConfig({});
	assert.deepEqual(next.footerHiddenKeys, []);
	assert.deepEqual(next.footerLine1Keys, [...DEFAULT_FOOTER_LINE1_KEYS]);
	assert.deepEqual(next.footerLine2Keys, [...DEFAULT_FOOTER_LINE2_KEYS]);
	assert.deepEqual(next.footerLine3Keys, []);
	assert.match(formatConfigStatus(next), /hidden=0/);
});

test("normalizeConfig keeps explicit empty hiddenKeys and inserts builtins around pi-usage", () => {
	const next = normalizeConfig({
		footerHiddenKeys: [],
		footerLine1Keys: [PI_USAGE_KEY],
	});
	assert.deepEqual(next.footerHiddenKeys, []);
	assert.deepEqual(next.footerLine1Keys, [...DEFAULT_FOOTER_LINE1_KEYS]);
	assert.deepEqual(next.footerLine2Keys, [...DEFAULT_FOOTER_LINE2_KEYS]);
});

test("normalizeFooterChipLayout migrates old plugin-only lines and keeps an explicit model slot", () => {
	const migrated = normalizeFooterChipLayout({
		footerHiddenKeys: ["ponytail", "ponytail"],
		footerLine1Keys: ["usage", "ponytail"],
		footerLine2Keys: ["ponytail", "lsp"],
	});
	assert.deepEqual(migrated.footerLine1Keys, [
		"model",
		"context",
		"cache",
		"rate",
		"cost",
		"tokens",
		"usage",
		"ponytail",
	]);
	assert.deepEqual(migrated.footerLine2Keys, ["cwd", "git", "lsp"]);
	assert.deepEqual(migrated.footerHiddenKeys, ["ponytail"]);

	const explicit = normalizeFooterChipLayout({
		footerLine1Keys: ["usage"],
		footerLine3Keys: ["model", "git"],
	});
	// cost 被移走后 tokens 落到默认行末尾，芯片仍在布局里
	assert.deepEqual(explicit.footerLine1Keys, ["usage", "tokens"]);
	assert.deepEqual(explicit.footerLine2Keys, []);
	assert.deepEqual(explicit.footerLine3Keys, ["model", "git"]);
});

test("normalizeFooterChipLayout inserts tokens next to cost on whichever line cost lives", () => {
	const onLine1 = normalizeFooterChipLayout({
		footerLine1Keys: ["model", FOOTER_COST_KEY, "ponytail"],
		footerLine2Keys: [FOOTER_GIT_KEY],
	});
	assert.deepEqual(onLine1.footerLine1Keys, [
		"model",
		FOOTER_COST_KEY,
		FOOTER_TOKENS_KEY,
		"ponytail",
	]);

	const onLine2 = normalizeFooterChipLayout({
		footerLine1Keys: ["model"],
		footerLine2Keys: ["cwd", FOOTER_COST_KEY, FOOTER_GIT_KEY],
	});
	assert.deepEqual(onLine2.footerLine1Keys, ["model"]);
	assert.deepEqual(onLine2.footerLine2Keys, [
		"cwd",
		FOOTER_COST_KEY,
		FOOTER_TOKENS_KEY,
		FOOTER_GIT_KEY,
	]);
});

test("normalizeFooterChipLayout backfills tokens on the default line and keeps hidden tokens out", () => {
	const emptyLine1 = normalizeFooterChipLayout({ footerLine2Keys: ["cwd", "git"] });
	assert.deepEqual(emptyLine1.footerLine1Keys, ["tokens"]);
	assert.deepEqual(emptyLine1.footerLine2Keys, ["cwd", "git"]);

	const hidden = normalizeFooterChipLayout({
		footerHiddenKeys: [FOOTER_TOKENS_KEY],
		footerLine1Keys: ["model", FOOTER_COST_KEY],
		footerLine2Keys: ["cwd", "git"],
	});
	assert.deepEqual(hidden.footerHiddenKeys, [FOOTER_TOKENS_KEY]);
	assert.deepEqual(hidden.footerLine1Keys, ["model", FOOTER_COST_KEY]);
});

test("normalizeFooterChipLayout rewrites legacy localUsage and piUsage keys to pi-usage", () => {
	const fromLocal = normalizeFooterChipLayout({
		footerHiddenKeys: ["localUsage"],
		footerLine1Keys: ["localUsage", "usage"],
		footerLine2Keys: ["localUsage"],
	});
	assert.deepEqual(fromLocal.footerLine1Keys, [
		"model",
		"context",
		"cache",
		"rate",
		"cost",
		"tokens",
		PI_USAGE_KEY,
		"usage",
	]);
	assert.deepEqual(fromLocal.footerLine2Keys, [...DEFAULT_FOOTER_LINE2_KEYS]);
	assert.deepEqual(fromLocal.footerHiddenKeys, [PI_USAGE_KEY]);
	const fromCamel = normalizeFooterChipLayout({
		footerLine1Keys: ["piUsage"],
	});
	assert.deepEqual(fromCamel.footerLine1Keys, [...DEFAULT_FOOTER_LINE1_KEYS]);
	assert.deepEqual(fromCamel.footerLine2Keys, [...DEFAULT_FOOTER_LINE2_KEYS]);
});

test("disabled custom footer leaves another extension's footer untouched", () => {
	const previous = { ...config };
	const calls: unknown[] = [];
	const ctx = {
		hasUI: true,
		ui: {
			setFooter: (factory: unknown) => calls.push(factory),
		},
	};

	try {
		setConfig(normalizeConfig({ enableCustomFooter: false }));
		applyCustomFooter(ctx as never);
		assert.deepEqual(calls, []);

		clearCustomFooter(ctx as never);
		assert.deepEqual(calls, [undefined]);
	} finally {
		setConfig(previous);
	}
});

test("defaultFooterLine sends usage-like keys to line1, git to line2, and skips extension model status", () => {
	assert.equal(isSkippedFooterStatusKey("model"), true);
	// usage 类插件常用 tokens 这个名字，不能让它覆盖内置芯片
	assert.equal(isSkippedFooterStatusKey(FOOTER_TOKENS_KEY), true);
	assert.equal(defaultFooterLine("usage"), 1);
	assert.equal(defaultFooterLine("pi-grok-usage"), 1);
	assert.equal(defaultFooterLine("cloud-quota"), 1);
	assert.equal(defaultFooterLine(PI_USAGE_KEY), 1);
	assert.equal(defaultFooterLine(FOOTER_GIT_KEY), 2);
	assert.equal(defaultFooterLine("ponytail"), 2);
	assert.equal(defaultFooterLine("lsp"), 2);
});

test("resolveFooterChipLayout appends unknown live keys to default lines in alpha order", () => {
	const resolved = resolveFooterChipLayout(DEFAULT_FOOTER_CHIP_LAYOUT, [
		"ponytail",
		"usage",
		"model",
		"lsp",
		"cloud-quota",
	]);
	assert.deepEqual(resolved.footerLine1Keys, [
		...DEFAULT_FOOTER_LINE1_KEYS,
		"cloud-quota",
		"usage",
	]);
	assert.deepEqual(resolved.footerLine2Keys, [...DEFAULT_FOOTER_LINE2_KEYS, "lsp", "ponytail"]);
	assert.deepEqual(resolved.footerLine3Keys, []);
	assert.deepEqual(resolved.footerHiddenKeys, []);
});

test("hidden keys stay on their line and unhide restores the slot", () => {
	let layout = resolveFooterChipLayout(DEFAULT_FOOTER_CHIP_LAYOUT, ["ponytail", "lsp"]);
	layout = toggleFooterKeyHidden(layout, "ponytail");
	assert.ok(layout.footerHiddenKeys.includes("ponytail"));
	assert.deepEqual(layout.footerLine2Keys, [...DEFAULT_FOOTER_LINE2_KEYS, "lsp", "ponytail"]);
	layout = toggleFooterKeyHidden(layout, "ponytail");
	assert.equal(layout.footerHiddenKeys.includes("ponytail"), false);
	assert.deepEqual(layout.footerLine2Keys, [...DEFAULT_FOOTER_LINE2_KEYS, "lsp", "ponytail"]);
});

test("moveFooterKeyToLine appends to the target line and clamps shift at the ends", () => {
	let layout = resolveFooterChipLayout(DEFAULT_FOOTER_CHIP_LAYOUT, ["ponytail", "lsp"]);
	layout = moveFooterKeyToLine(layout, "ponytail", 3);
	assert.deepEqual(layout.footerLine3Keys, ["ponytail"]);
	assert.deepEqual(layout.footerLine2Keys, [...DEFAULT_FOOTER_LINE2_KEYS, "lsp"]);
	layout = shiftFooterKeyLine(layout, "ponytail", 1);
	assert.deepEqual(layout.footerLine3Keys, ["ponytail"]);
	layout = shiftFooterKeyLine(layout, "model", -1);
	assert.equal(layout.footerLine1Keys[0], "model");
});

test("reorderFooterKey swaps within a line only", () => {
	let layout = resolveFooterChipLayout(DEFAULT_FOOTER_CHIP_LAYOUT, ["ponytail", "lsp"]);
	assert.deepEqual(layout.footerLine2Keys, [...DEFAULT_FOOTER_LINE2_KEYS, "lsp", "ponytail"]);
	layout = reorderFooterKey(layout, "lsp", 1);
	assert.deepEqual(layout.footerLine2Keys, [...DEFAULT_FOOTER_LINE2_KEYS, "ponytail", "lsp"]);
	layout = reorderFooterKey(layout, "lsp", 1);
	assert.deepEqual(layout.footerLine2Keys, [...DEFAULT_FOOTER_LINE2_KEYS, "ponytail", "lsp"]);
});

test("visibleFooterPluginTexts skips hidden and empty, keeps configured order", () => {
	const texts = new Map([
		["usage", "codex 5%"],
		[PI_USAGE_KEY, "xAI 14%"],
		["ponytail", "⚡ FULL"],
		["lsp", ""],
	]);
	assert.deepEqual(
		visibleFooterPluginTexts([PI_USAGE_KEY, "usage", "ghost"], [PI_USAGE_KEY], texts),
		["codex 5%"],
	);
	assert.deepEqual(visibleFooterPluginTexts(["ponytail", "lsp"], [], texts), ["⚡ FULL"]);
	assert.deepEqual(visibleFooterPluginTexts(["usage"], [], texts), ["codex 5%"]);
});

test("footerChipDescription names builtin chips and the source extension", () => {
	assert.equal(footerChipDescription(FOOTER_GIT_KEY, ""), "Branch and change stats");
	assert.equal(
		footerChipDescription(FOOTER_GIT_KEY, "main (+1 −0)"),
		"Branch and change stats · main (+1 −0)",
	);
	assert.equal(footerChipDescription(PI_USAGE_KEY, "xAI 14%"), `xAI 14% · from ${PI_USAGE_SOURCE}`);
	assert.equal(
		footerChipDescription(PI_USAGE_KEY, ""),
		`From ${PI_USAGE_SOURCE}. No text right now.`,
	);
	assert.equal(footerChipDescription("ponytail", "⚡ FULL"), "⚡ FULL · from ponytail");
	assert.equal(footerChipDescription("lsp", ""), "inactive · from lsp");
});

test("pi-usage stays a plugin chip even though it is on the default line", () => {
	assert.equal(isBuiltinFooterKey(PI_USAGE_KEY), false);
	assert.equal(isBuiltinFooterKey(FOOTER_GIT_KEY), true);
});

test("pi-usage and plugin usage can both be visible with no fallback judgment", () => {
	const texts = new Map([
		[PI_USAGE_KEY, "xAI 14%"],
		["usage", "codex 5%"],
	]);
	assert.deepEqual(visibleFooterPluginTexts([PI_USAGE_KEY, "usage"], [], texts), [
		"xAI 14%",
		"codex 5%",
	]);
});

test("git can move to line1 and hide without leaving a fixed second-line slot", () => {
	let layout = moveFooterKeyToLine(DEFAULT_FOOTER_CHIP_LAYOUT, FOOTER_GIT_KEY, 1);
	assert.equal(layout.footerLine1Keys.at(-1), FOOTER_GIT_KEY);
	assert.deepEqual(layout.footerLine2Keys, ["cwd"]);
	layout = toggleFooterKeyHidden(layout, FOOTER_GIT_KEY);
	assert.deepEqual(
		visibleFooterPluginTexts(layout.footerLine1Keys, layout.footerHiddenKeys, new Map()),
		[],
	);
	assert.ok(layout.footerHiddenKeys.includes(FOOTER_GIT_KEY));
	assert.equal(layout.footerLine2Keys.includes(FOOTER_GIT_KEY), false);
});

test("line3 paints only when a visible plugin text exists", () => {
	const layout = moveFooterKeyToLine(
		resolveFooterChipLayout(DEFAULT_FOOTER_CHIP_LAYOUT, ["ponytail"]),
		"ponytail",
		3,
	);
	const hidden = visibleFooterPluginTexts(
		layout.footerLine3Keys,
		["ponytail"],
		new Map([["ponytail", "⚡ FULL"]]),
	);
	const shown = visibleFooterPluginTexts(
		layout.footerLine3Keys,
		[],
		new Map([["ponytail", "⚡ FULL"]]),
	);
	assert.deepEqual(hidden, []);
	assert.deepEqual(shown, ["⚡ FULL"]);
});

test("formatXaiFooterChip prefers included percent then prepaid dollars", () => {
	assert.equal(
		formatXaiFooterChip({
			buckets: [{ id: "included-allowance", unit: "percent", used: 14.4 }],
		}),
		"xAI 14%",
	);
	assert.equal(
		formatXaiFooterChip({
			metrics: [{ id: "prepaid-balance", value: 1.5 }],
		}),
		"xAI $1.50",
	);
});

test("parseGitStats sums numstat add/delete columns", () => {
	assert.deepEqual(parseGitStats("10\t2\ta.ts\n3\t1\tb.ts\n"), { add: 13, del: 3 });
	assert.deepEqual(parseGitStats(""), { add: 0, del: 0 });
	assert.deepEqual(parseGitStats("-\t-\timage.png\n15\t9\tsource.ts\n60\t0\tnew-test.ts\n"), {
		add: 75,
		del: 9,
	});
});
