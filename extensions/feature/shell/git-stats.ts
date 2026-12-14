import { type ChildProcess, execFile, spawn } from "node:child_process";
import type { FooterGitStatsMode } from "../../config/config.ts";

export type GitStats = { add: number; del: number; status?: string };

const GIT_TIMEOUT_MS = 2000;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
// A scan this slow is costing real CPU; wait longer before starting the next one.
const SLOW_QUERY_MS = 1000;
const BACKOFF_MIN_MS = 10_000;
const BACKOFF_MAX_MS = 5 * 60_000;
const BACKOFF_FACTOR = 30;
const BRANCH_BASE_REFS = ["refs/remotes/origin/HEAD", "refs/heads/main", "refs/heads/master"];

async function killProcessTree(child: ChildProcess): Promise<void> {
	const pid = child.pid;
	if (pid === undefined) return;
	if (process.platform === "win32") {
		await new Promise<void>((resolve) => {
			execFile(
				"taskkill",
				["/PID", String(pid), "/T", "/F"],
				{ windowsHide: true, timeout: 5000 },
				() => resolve(),
			);
		});
		return;
	}
	try {
		process.kill(-pid, "SIGKILL");
	} catch {
		try {
			child.kill("SIGKILL");
		} catch {}
	}
}

export function runProcess(
	file: string,
	args: string[],
	options: { cwd?: string; timeoutMs?: number; maxBuffer?: number; signal?: AbortSignal } = {},
): Promise<string> {
	return new Promise((resolve, reject) => {
		const { signal, timeoutMs, maxBuffer = MAX_OUTPUT_BYTES } = options;
		if (signal?.aborted) {
			reject(new Error("Aborted"));
			return;
		}
		let child: ChildProcess;
		try {
			child = spawn(file, args, {
				cwd: options.cwd,
				detached: process.platform !== "win32",
				stdio: ["ignore", "pipe", "ignore"],
				windowsHide: true,
			});
		} catch (error) {
			reject(error);
			return;
		}
		const chunks: Buffer[] = [];
		let bytes = 0;
		let settled = false;
		let terminating = false;
		let timer: NodeJS.Timeout | undefined;
		function cleanup() {
			if (timer !== undefined) clearTimeout(timer);
			signal?.removeEventListener("abort", onAbort);
		}
		function settle(action: () => void) {
			if (settled) return;
			settled = true;
			cleanup();
			action();
		}
		function terminate(message: string) {
			if (terminating || settled) return;
			terminating = true;
			const fail = () => settle(() => reject(new Error(message)));
			void killProcessTree(child).then(fail, fail);
		}
		function onAbort() {
			terminate("Aborted");
		}
		signal?.addEventListener("abort", onAbort, { once: true });
		if (timeoutMs !== undefined) timer = setTimeout(() => terminate("Timed out"), timeoutMs);
		child.stdout?.on("data", (chunk: Buffer) => {
			bytes += chunk.length;
			if (bytes > maxBuffer) terminate("Output exceeded maxBuffer");
			else chunks.push(chunk);
		});
		child.on("error", (error) => settle(() => reject(error)));
		child.on("close", (code, killedBy) => {
			if (terminating) return;
			if (code === 0) settle(() => resolve(Buffer.concat(chunks).toString("utf8")));
			else
				settle(() =>
					reject(new Error(killedBy ? `Killed by ${killedBy}` : `Exited with code ${code}`)),
				);
		});
	});
}

export function parseGitStats(stdout: string): GitStats {
	let add = 0;
	let del = 0;
	for (const line of stdout.split("\n")) {
		const match = line.match(/^(\d+)\s+(\d+)/);
		if (match) {
			add += Number(match[1]);
			del += Number(match[2]);
		}
	}
	return { add, del };
}

/** Any porcelain line other than the branch header or an untracked file. */
export function hasTrackedChanges(stdout: string): boolean {
	for (const line of stdout.split("\n")) {
		if (!line || line.startsWith("## ") || line.startsWith("?? ")) continue;
		return true;
	}
	return false;
}

/**
 * Space out scans in proportion to what they cost, so a slow repository is not
 * retried every tick and several sessions do not pile onto the same disk.
 * Jitter keeps sessions that started together from staying in lockstep.
 */
export function backoffAfterQuery(durationMs: number): number {
	if (durationMs < SLOW_QUERY_MS) return 0;
	const wait = Math.min(BACKOFF_MAX_MS, Math.max(BACKOFF_MIN_MS, durationMs * BACKOFF_FACTOR));
	const jittered = Math.round(wait * (0.8 + Math.random() * 0.4));
	return Math.min(BACKOFF_MAX_MS, Math.max(BACKOFF_MIN_MS, jittered));
}

const CONFLICT_CODES = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);

/**
 * git status --porcelain --branch 的第一行带分支头（## branch...origin/branch [ahead N, behind M]），
 * 其余行是 XY 文件状态。返回 Starship 风格的状态符号串（= ! ? ⇡⇣），无变化时 undefined。
 */
export function parseGitStatus(stdout: string): string | undefined {
	let conflicted = false;
	let modified = false;
	let untracked = false;
	let ahead: number | undefined;
	let behind: number | undefined;
	for (const line of stdout.split("\n")) {
		if (line.startsWith("## ")) {
			ahead = Number(line.match(/ahead (\d+)/)?.[1]) || undefined;
			behind = Number(line.match(/behind (\d+)/)?.[1]) || undefined;
			continue;
		}
		const code = line.slice(0, 2);
		if (code === "??") untracked = true;
		else if (CONFLICT_CODES.has(code)) {
			// 冲突文件必然也有未提交内容，! 与 = 同时出现
			conflicted = true;
			modified = true;
		} else if (line.trim()) modified = true;
	}
	let status = "";
	if (conflicted) status += "=";
	if (modified) status += "!";
	if (untracked) status += "?";
	if (ahead) status += `⇡${ahead}`;
	if (behind) status += `⇣${behind}`;
	return status || undefined;
}

/** Read only local refs and tracked files; never fetch or change the index. */
export async function readGitStats(
	cwd: string,
	mode: FooterGitStatsMode,
	signal?: AbortSignal,
): Promise<GitStats | undefined> {
	const git = async (args: string[]) =>
		(
			await runProcess("git", ["--no-optional-locks", ...args], {
				cwd,
				timeoutMs: GIT_TIMEOUT_MS,
				signal,
			})
		).trim();
	try {
		let base = "HEAD";
		if (mode === "branch") {
			let baseCommit: string | undefined;
			for (const ref of BRANCH_BASE_REFS) {
				try {
					baseCommit = await git(["rev-parse", "--verify", `${ref}^{commit}`]);
					break;
				} catch {
					if (signal?.aborted) return undefined;
					// Missing/dangling remote HEAD: try the local default branches.
				}
			}
			if (!baseCommit) return undefined;
			base = await git(["merge-base", "HEAD", baseCommit]);
		}
		// A dirty worktree in working mode needs the content diff; a clean one is already
		// known to be +0 −0, so skip the expensive numstat pass. Branch mode always needs it.
		const statusOut = await git(["status", "--porcelain", "--branch"]);
		if (signal?.aborted) return undefined;
		const needsNumstat = mode === "branch" || hasTrackedChanges(statusOut);
		if (!needsNumstat) {
			// A clean status still needs a real HEAD to compare against; unborn repositories hide stats.
			await git(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
		}
		const numstat = needsNumstat ? await git(["diff-index", "-M", "--numstat", base, "--"]) : "";
		if (signal?.aborted) return undefined;
		const stats = parseGitStats(numstat);
		const status = parseGitStatus(statusOut);
		return status ? { ...stats, status } : stats;
	} catch {
		// Non-repository, unborn HEAD, unrelated histories, timeout, etc.
		return undefined;
	}
}

const refreshingIndexes = new Set<string>();

export function refreshGitIndex(cwd: string): Promise<void> {
	if (refreshingIndexes.has(cwd)) return Promise.resolve();
	refreshingIndexes.add(cwd);
	return new Promise((resolve) => {
		execFile("git", ["update-index", "-q", "--refresh"], { cwd, windowsHide: true }, () => {
			refreshingIndexes.delete(cwd);
			resolve();
		});
	});
}

/** Coalesce overlapping refreshes and reject stale results after a mode/branch change. */
export function createGitStatsRefresher(options: {
	getMode: () => FooterGitStatsMode;
	query: (mode: FooterGitStatsMode, signal: AbortSignal) => Promise<GitStats | undefined>;
	onChange: (stats: GitStats | undefined) => void;
	onSlowQuery?: () => void;
}): { refresh: (reset?: boolean) => void; dispose: () => void } {
	let stats: GitStats | undefined;
	let mode = options.getMode();
	let generation = 0;
	let running = false;
	let pending = false;
	let pendingReset = false;
	let pausedUntil = 0;
	let disposed = false;
	let controller: AbortController | undefined;
	const publish = (next: GitStats | undefined) => {
		if (stats?.add === next?.add && stats?.del === next?.del && stats?.status === next?.status)
			return;
		stats = next;
		options.onChange(next);
	};
	const start = (queryMode: FooterGitStatsMode) => {
		running = true;
		const request = ++generation;
		const queryController = new AbortController();
		controller = queryController;
		const startedAt = Date.now();
		void (async () => {
			let next: GitStats | undefined;
			try {
				next = await options.query(queryMode, queryController.signal);
			} catch {
				// Failed queries clear the old numbers rather than leaving a stale chip.
			} finally {
				if (!disposed && request === generation && queryMode === options.getMode()) publish(next);
				running = false;
				controller = undefined;
				const backoff = backoffAfterQuery(Date.now() - startedAt);
				pausedUntil = Date.now() + backoff;
				if (backoff > 0 && !disposed) options.onSlowQuery?.();
				if (pending && !disposed) {
					const reset = pendingReset;
					pending = false;
					pendingReset = false;
					refresh(reset);
				}
			}
		})();
	};
	const refresh = (reset = false) => {
		if (disposed) return;
		const nextMode = options.getMode();
		const changed = reset || mode !== nextMode;
		if (changed) {
			publish(undefined);
			pausedUntil = 0;
		}
		mode = nextMode;
		if (running) {
			pending = true;
			pendingReset ||= reset;
			// A mode change or explicit reset supersedes the query that is already running.
			if (changed) generation++;
			return;
		}
		// A slow scan already borrowed the disk; wait it out instead of retrying on every tick.
		if (!changed && Date.now() < pausedUntil) return;
		start(nextMode);
	};
	return {
		refresh,
		dispose: () => {
			disposed = true;
			generation++;
			controller?.abort();
		},
	};
}
