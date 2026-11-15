import { test } from "bun:test";
import assert from "node:assert/strict";
import { parseCheck, parseState, resolvePath, runWsWithBin } from "./ws.ts";

test("parseCheck returns null for empty output", () => {
  assert.equal(parseCheck(""), null);
});

test("parseCheck reads the neutral JSON", () => {
  assert.deepEqual(parseCheck('{"workspace":"repo-2","path":"/x/repo-2","state":"adopted"}'),
    { workspace: "repo-2", path: "/x/repo-2", state: "adopted" });
});

test("parseState reads the read-only state JSON", () => {
  assert.deepEqual(parseState('{"workspace":"repo-2","path":"/x/repo-2","state":"other","message":"taken"}'),
    { workspace: "repo-2", path: "/x/repo-2", state: "other", message: "taken" });
});

test("resolvePath keeps absolute paths and joins relative ones", () => {
  assert.equal(resolvePath("/ws", "/ws/f.ts"), "/ws/f.ts");
  assert.equal(resolvePath("/ws", "f.ts"), "/ws/f.ts");
});

test("runWsWithBin reports exit codes", async () => {
  const run = runWsWithBin("/usr/bin/false");
  assert.equal((await run([])).code, 1);
});
