import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("../.github/scripts/read-project-config.mjs", import.meta.url),
);

// The tests write their own config, so they do not depend on this repository's
// project.config.json.
const required = {
  repoName: "example",
  deployLocation: "",
  languageStack: "typescript",
  templateVersion: "1.2.3",
};

function readConfig(t, config) {
  const directory = mkdtempSync(join(tmpdir(), "project-config-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, "project.config.json"), JSON.stringify(config));
  const output = join(directory, "github-output");
  writeFileSync(output, "");
  const { status, stderr } = spawnSync(process.execPath, [script], {
    cwd: directory,
    env: { ...process.env, GITHUB_OUTPUT: output },
    encoding: "utf8",
  });
  return { status, stderr, output: readFileSync(output, "utf8") };
}

test("writes the workflow outputs", (t) => {
  const result = readConfig(t, {
    ...required,
    deployLocation: "homelab",
    hasUI: true,
    previewDeploy: "compose",
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.output.trimEnd().split("\n"), [
    "repo_name=example",
    "deploy_location=homelab",
    "language_stack=typescript",
    "template_version=1.2.3",
    "has_ui=true",
    "preview_deploy=compose",
  ]);
});

test("treats a config without the visual fields as having no UI", (t) => {
  const result = readConfig(t, required);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.output, /^has_ui=false$/m);
  assert.match(result.output, /^preview_deploy=$/m);
});

const invalid = [
  ["a missing required key", { repoName: undefined }, /define repoName/],
  [
    "a line break that would add a workflow output",
    { deployLocation: "x\nhas_ui=true" },
    /deployLocation cannot contain line breaks/,
  ],
  ["a repository name with a slash", { repoName: "a/b" }, /valid repository/],
  [
    "a short template version",
    { templateVersion: "1.2" },
    /MAJOR\.MINOR\.PATCH/,
  ],
  ["a hasUI string", { hasUI: "true" }, /hasUI must be true or false/],
  ["a zero width", { testViewports: [380, 0] }, /testViewports/],
  ["breakpoints that are not a list", { breakpoints: 380 }, /breakpoints/],
  [
    "a visual server without a url",
    { visualServer: { command: "npm run dev" } },
    /visualServer/,
  ],
  ["a line break in previewDeploy", { previewDeploy: "a\nb" }, /previewDeploy/],
];

for (const [name, change, message] of invalid) {
  test(`rejects ${name}`, (t) => {
    const result = readConfig(t, { ...required, ...change });

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, message);
    assert.equal(result.output, "");
  });
}
