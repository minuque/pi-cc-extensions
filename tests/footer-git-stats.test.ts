import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdtempSync,
	mkdirSync,
	readFileSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	backoffAfterQuery,
	hasTrackedChanges,
	parseGitStatus,
	readGitStats,
	refreshGitIndex,
	runProcess,
} from "../extensions/feature/shell/git-stats.ts";
import { repository } from "./helpers/git-repo.ts";

test("working preserves HEAD-relative staged/unstaged net stats and excludes untracked files", async (t) => {
	const { cwd, git, write } = repository(t);
	git("switch", "-c", "feature");
	write("source.txt", "one\nchanged\nthree\n");
	git("add", "source.txt");
	write("source.txt", "one\nchanged\nthree\nfour\n");
	write("untracked.txt", "not counted\n");
	write("new.txt", "new line\n");
	git("add", "new.txt");
	assert.deepEqual(await readGitStats(cwd, "working"), { add: 3, del: 1, status: "!?" });
	assert.deepEqual(await readGitStats(cwd, "branch"), { add: 3, del: 1, status: "!?" });
	// Staged changes undone in the worktree must not be counted twice.
	write("source.txt", "one\ntwo\nthree\n");
	assert.deepEqual(await readGitStats(cwd, "working"), { add: 1, del: 0, status: "!?" });
	// Untracked and modified files surface as Starship-style status symbols.
	write("untracked2.txt", "ignored by counts\n");
	assert.equal((await readGitStats(cwd, "working"))?.status, "!?");
});

test("readGitStats cancels an in-flight git query", async (t) => {
	const { cwd } = repository(t);
	assert.deepEqual(await readGitStats(cwd, "working"), { add: 0, del: 0 });
	const controller = new AbortController();
	const query = readGitStats(cwd, "working", controller.signal);
	controller.abort();
	assert.equal(await query, undefined);
	assert.equal(await readGitStats(cwd, "branch", controller.signal), undefined);
});

test("missing base, unborn HEAD and non-repositories hide stats without working fallback", async (t) => {
	const { cwd, git, write } = repository(t, "trunk");
	write("source.txt", "modified\n");
	assert.deepEqual(await readGitStats(cwd, "working"), { add: 1, del: 3, status: "!" });
	assert.equal(await readGitStats(cwd, "branch"), undefined);
	const plain = join(cwd, "plain");
	mkdirSync(plain);
	git("init", "--template=", "--initial-branch=main", plain);
	assert.equal(await readGitStats(plain, "working"), undefined);
	assert.equal(await readGitStats(plain, "branch"), undefined);
	const nonRepo = mkdtempSync(join(tmpdir(), "pi-footer-no-git-"));
	t.after(() => rmSync(nonRepo, { recursive: true, force: true }));
	assert.equal(await readGitStats(nonRepo, "working"), undefined);
	assert.equal(await readGitStats(nonRepo, "branch"), undefined);
	assert.equal(git("branch", "--show-current"), "trunk");
});

test("binary files and filenames resembling refs do not affect line sums", async (t) => {
	const { cwd, write, commit } = repository(t);
	write("HEAD", "a file, not a ref\n");
	write("binary.dat", "\0binary\n");
	commit();
	write("HEAD", "changed\n");
	write("binary.dat", "\0changed\nextra\n");
	assert.deepEqual(await readGitStats(cwd, "working"), { add: 1, del: 1, status: "!" });
});

test("parseGitStatus maps porcelain to Starship-style symbols", () => {
	assert.equal(parseGitStatus("## main...origin/main\n M a.txt\n"), "!");
	assert.equal(parseGitStatus("## main\n?? new.txt\n"), "?");
	assert.equal(parseGitStatus("## main\n M a.txt\n?? new.txt\n"), "!?");
	assert.equal(parseGitStatus("## main\nUU a.txt\n"), "=!");
	assert.equal(parseGitStatus("## feature...origin/feature [ahead 3, behind 2]\n"), "⇡3⇣2");
	assert.equal(parseGitStatus("## feature...origin/feature [ahead 3]\n R a.txt"), "!⇡3");
	assert.equal(parseGitStatus("## feature...origin/feature\n"), undefined);
});

test("hasTrackedChanges ignores the branch header and untracked files", () => {
	assert.equal(hasTrackedChanges("## main...origin/main\n"), false);
	assert.equal(hasTrackedChanges("## main\n?? new.txt\n"), false);
	assert.equal(hasTrackedChanges("## main\n M a.txt\n"), true);
	assert.equal(hasTrackedChanges("## main\nUU a.txt\n"), true);
});

test("slow queries back off proportionally and fast ones do not", () => {
	assert.equal(backoffAfterQuery(0), 0);
	assert.equal(backoffAfterQuery(999), 0);
	for (let attempt = 0; attempt < 20; attempt++) {
		const wait = backoffAfterQuery(2000);
		assert.ok(wait >= 48_000 && wait <= 72_000, `unexpected 2s backoff ${wait}`);
		const capped = backoffAfterQuery(600_000);
		assert.ok(capped >= 240_000 && capped <= 300_000, `unexpected cap ${capped}`);
	}
});

test("readGitStats does not refresh or lock .git/index", async (t) => {
	const { cwd } = repository(t);
	const indexPath = join(cwd, ".git/index");
	const before = statSync(indexPath, { bigint: true });
	// Force a stat mismatch so git would rewrite .git/index without --no-optional-locks.
	utimesSync(join(cwd, "source.txt"), 1_000_000, 1_000_000);
	assert.deepEqual(await readGitStats(cwd, "working"), { add: 0, del: 0 });
	const after = statSync(indexPath, { bigint: true });
	assert.equal(after.ino, before.ino);
	assert.equal(after.mtimeNs, before.mtimeNs);
});

test("runProcess kills grandchildren on timeout and on abort", async (t) => {
	const dir = mkdtempSync(join(tmpdir(), "pi-footer-tree-"));
	const script = join(dir, "parent.mjs");
	const pidFile = join(dir, "grandchild.pid");
	writeFileSync(
		script,
		[
			'import { spawn } from "node:child_process";',
			'import { writeFileSync } from "node:fs";',
			'const grandchild = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });',
			"writeFileSync(process.argv[2], String(grandchild.pid));",
			"setInterval(() => {}, 1000);",
			"",
		].join("\n"),
	);
	const pids: number[] = [];
	const alive = (pid: number) => {
		try {
			process.kill(pid, 0);
			return true;
		} catch {
			return false;
		}
	};
	const forceKill = (pid: number) => {
		if (!alive(pid)) return;
		if (process.platform === "win32") {
			try {
				execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"]);
			} catch {}
		} else {
			try {
				process.kill(pid, "SIGKILL");
			} catch {}
		}
	};
	t.after(async () => {
		for (const pid of pids) forceKill(pid);
		for (let attempt = 0; ; attempt++) {
			try {
				rmSync(dir, { recursive: true, force: true });
				return;
			} catch (error) {
				const code = (error as NodeJS.ErrnoException).code;
				if (attempt >= 5 || (code !== "EPERM" && code !== "EBUSY")) throw error;
				await new Promise((resolve) => setTimeout(resolve, 50));
			}
		}
	});
	const waitForGrandchild = async () => {
		const deadline = Date.now() + 10000;
		while (!existsSync(pidFile)) {
			assert.ok(Date.now() < deadline, "grandchild pid file never appeared");
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		const pid = Number(readFileSync(pidFile, "utf8"));
		assert.ok(Number.isInteger(pid) && pid > 0);
		pids.push(pid);
		return pid;
	};
	const assertDead = async (pid: number) => {
		const deadline = Date.now() + 5000;
		while (alive(pid)) {
			assert.ok(Date.now() < deadline, `process ${pid} still alive`);
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
	};
	await assert.rejects(
		runProcess(process.execPath, [script, pidFile], { timeoutMs: 300 }),
		/Timed out/,
	);
	await assertDead(await waitForGrandchild());
	rmSync(pidFile, { force: true });
	const controller = new AbortController();
	const query = runProcess(process.execPath, [script, pidFile], {
		timeoutMs: 60000,
		signal: controller.signal,
	});
	const abortedPid = await waitForGrandchild();
	controller.abort();
	await assert.rejects(query, /Aborted/);
	await assertDead(abortedPid);
});

test("refreshGitIndex clears stale stat entries so later lock-free scans stay cheap", async (t) => {
	const { cwd, git } = repository(t);
	const past = new Date(Date.now() - 3_600_000);
	utimesSync(join(cwd, "source.txt"), past, past);
	assert.equal(git("--no-optional-locks", "diff-files", "--name-only"), "source.txt");
	await refreshGitIndex(cwd);
	assert.equal(git("--no-optional-locks", "diff-files", "--name-only"), "");
});
