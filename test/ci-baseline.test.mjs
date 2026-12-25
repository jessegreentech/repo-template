import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("../tools/ci-baseline.sh", import.meta.url),
);

const existing = "visual/baselines/w380/home.png";
const added = "visual/baselines/w380/about.png";

// A throwaway repository with one approved baseline and a local "origin". The
// caller's git settings are left out so they cannot change what the script does.
function repository(t) {
  const root = mkdtempSync(join(tmpdir(), "ci-baseline-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, "work");
  const origin = join(root, "origin.git");
  const output = join(root, "github-output");
  const env = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith("GIT")),
    ),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GITHUB_OUTPUT: output,
  };
  const git = (cwd, ...args) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();

  git(root, "init", "-q", "--bare", origin);
  git(root, "init", "-q", directory);
  git(directory, "config", "user.name", "Test");
  git(directory, "config", "user.email", "test@example.com");
  git(directory, "remote", "add", "origin", origin);
  mkdirSync(join(directory, "visual/baselines/w380"), { recursive: true });
  writeFileSync(join(directory, existing), "approved");
  git(directory, "add", "-A");
  git(directory, "commit", "-q", "-m", "approved baseline");
  const start = git(directory, "rev-parse", "HEAD");
  writeFileSync(output, "");

  return {
    directory,
    start,
    git: (...args) => git(directory, ...args),
    originGit: (...args) => git(origin, ...args),
    output: () => readFileSync(output, "utf8"),
    run: (command) =>
      spawnSync("bash", [script], {
        cwd: directory,
        env: {
          ...env,
          BASELINE_BRANCH: "feature/page",
          BASELINE_COMMENT_FILE: "visual/output/baseline-comment.md",
          BASELINE_DIR: "visual/baselines",
          BASELINE_PUSH: "1",
          VISUAL_BASELINE_CMD: command,
        },
        encoding: "utf8",
      }),
  };
}

test("commits, pushes and lists only the missing baselines", (t) => {
  const repo = repository(t);

  const result = repo.run(`printf new > ${added}`);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    repo.git("diff", "--name-status", repo.start, "HEAD"),
    `A\t${added}`,
  );
  assert.equal(
    repo.originGit("rev-parse", "refs/heads/feature/page"),
    repo.git("rev-parse", "HEAD"),
  );
  assert.equal(repo.output(), "added=true\n");
  assert.match(
    readFileSync(
      join(repo.directory, "visual/output/baseline-comment.md"),
      "utf8",
    ),
    new RegExp(`^- \`${added}\`$`, "m"),
  );
});

test("commits nothing when no baseline is missing", (t) => {
  const repo = repository(t);

  const result = repo.run("true");

  assert.equal(result.status, 0, result.stderr);
  assert.equal(repo.git("rev-parse", "HEAD"), repo.start);
  assert.equal(repo.output(), "added=false\n");
});

for (const [name, command] of [
  ["overwrites", `printf changed > ${existing}`],
  ["deletes", `rm ${existing}`],
]) {
  test(`stops when the baseline command ${name} an approved baseline`, (t) => {
    const repo = repository(t);

    const result = repo.run(`${command} && printf new > ${added}`);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /changed or deleted existing baselines/);
    assert.equal(repo.git("rev-parse", "HEAD"), repo.start);
    assert.equal(repo.originGit("for-each-ref"), "");
  });
}
