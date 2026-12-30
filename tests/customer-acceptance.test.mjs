import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../bin/coding-agent-skills", import.meta.url));
function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "customer work "));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  return root;
}
function run(command, root, env = process.env) {
  const out = spawnSync(process.execPath, [cli, command, root, "--json"], { encoding: "utf8", env });
  const report = JSON.parse(out.stdout);
  assert.equal(report.exitCode, out.status);
  assert.equal(report.changedState, false);
  return report;
}

test("one finding per source registration, including repeats on the same line", t => {
  const root = project(t);
  fs.writeFileSync(path.join(root, "api.js"),
    'app.get("/x", a); app.get("/x", b); router.post("/x", c); hono.get("/y", d); const r = {path: "/z"};');
  const result = run("route-trace", root);
  assert.equal(result.status, "complete");
  const routes = result.findings.filter(f => f.includes("api.js"));
  assert.equal(routes.length, 5);
  assert.equal(new Set(routes.filter(f => f.startsWith("GET /x "))).size, 2);
});

test("Alembic revisions are static candidates, helpers and protected paths are excluded", t => {
  const root = project(t);
  const versions = path.join(root, "backend/app/alembic/versions");
  fs.mkdirSync(versions, {recursive:true});
  fs.writeFileSync(path.join(versions, "a.py"), 'revision: str = "a"');
  fs.writeFileSync(path.join(versions, "b.py"), 'def upgrade(): pass');
  fs.writeFileSync(path.join(versions, "helpers.py"), '# utilities');
  fs.writeFileSync(path.join(versions, "__init__.py"), 'revision = "excluded"');
  fs.writeFileSync(path.join(versions, ".env"), "NOT_FOR_REPORT=PRIVATE_CANARY");
  const report = run("migration-review", root);
  assert.equal(report.findings.filter(f => f.includes("alembic-revision")).length, 2);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_CANARY/);
  assert.equal(run("route-trace", root).status, "partial");
});

test("incomplete evidence cannot claim a complete scan", t => {
  const root = project(t);
  fs.writeFileSync(path.join(root, "package.json"), "{");
  for (const command of ["migration-review", "deployment-preflight"])
    assert.equal(run(command, root).status, "partial");
  assert.equal(run("github-handoff", root, {...process.env, PATH:""}).status, "failed");
  if (process.platform === "win32" || process.getuid() === 0) return;
  const locked = path.join(root, "locked");
  fs.mkdirSync(locked, {mode:0});
  try {
    const result = run("audit", root);
    assert.notEqual(result.status, "complete");
    assert.match(JSON.stringify(result), /unreadable directory/);
  } finally { fs.chmodSync(locked, 0o700); }
});
