import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";

const RUN = fileURLToPath(new URL("../src/sandbox/run.ts", import.meta.url));

// WHY: The code runs from inside a Durable Object, as it does for a business.
const GYM = `
import { DurableObject } from "cloudflare:workers";
import { runCode } from "./run.js";
export class Gym extends DurableObject {
  async fetch(request) {
    return Response.json(await runCode(this.env.APP_CODE, { scope: "gym", reads: [], action: "go", ...(await request.json()) }));
  }
}
export default { fetch: (request, env) => env.GYM.get(env.GYM.idFromName("gym")).fetch(request) };
`;

let runtime;

before(() => {
  runtime = new Miniflare(convertV4MiniflareOptions({
    compatibilityDate: "2026-10-16",
    modules: [
      { type: "ESModule", path: "gym.js", contents: GYM },
      { type: "ESModule", path: "run.js", contents: stripTypeScriptTypes(readFileSync(RUN, "utf8")) },
    ],
    durableObjects: { GYM: { className: "Gym", useSQLite: true } },
    workerLoaders: { APP_CODE: {} },
  }));
});

after(() => runtime.dispose());

async function run(source, options = {}) {
  const response = await runtime.dispatchFetch("http://gym.test/", { method: "POST", body: JSON.stringify({ source, input: { n: 1 }, ...options }) });
  return response.json();
}

const go = (body, imports = "") => `${imports}\nexport default { async go(input) { ${body} } }`;

test("runs a function and names the functions it has", async () => {
  assert.deepEqual(await run(go("return { n: input.n + 1 }")), { ok: true, value: { n: 2 } });
  assert.deepEqual(await run(go(""), { action: null }), { ok: true, value: ["go"] });
});

test("reaches no network, no storage, and no secret", async () => {
  const blocked = [
    go('return (await fetch("https://example.com")).status'),
    go('const socket = connect("example.com:80"); await socket.opened; return 1', 'import { connect } from "cloudflare:sockets";'),
    go('return (await fetch("http://169.254.169.254/")).status'),
    go('return new WebSocket("wss://example.com").readyState && (await new Promise((done, fail) => setTimeout(fail, 100, new Error("no socket"))))'),
    go('return eval("1 + 1")'),
  ];
  for (const source of blocked) assert.equal((await run(source)).ok, false, source);
  const env = go("return [Object.keys(env), Object.keys(process.env ?? {})]", 'import { env } from "cloudflare:workers";');
  assert.deepEqual(await run(env.replaceAll("process.env", "globalThis.process?.env")), { ok: true, value: [[], []] });
});

test("reports code that does not work", async () => {
  assert.match((await run("export default {")).reason, /SyntaxError/);
  assert.deepEqual(await run(go('throw new Error("broken")')), { ok: false, reason: "broken" });
  assert.equal((await run("export default {}")).ok, false);
  assert.equal((await run("export const go = 1")).ok, false);
});

test("stops code that waits, never ends, or answers too much", async () => {
  const [slow, stuck, large, cyclic] = await Promise.all([
    run(go("await new Promise((done) => setTimeout(done, 20000)); return 1")),
    run(go("await new Promise(() => {}); return 1")),
    run(go('return "x".repeat(20_000_000)')),
    run(go("const loop = {}; loop.loop = loop; return loop")),
  ]);
  assert.deepEqual(slow, { ok: false, reason: "The code took too long." });
  assert.deepEqual(large, { ok: false, reason: "The answer is too large." });
  assert.equal(stuck.ok, false);
  assert.equal(cyclic.ok, false);
});

test("shares nothing between actions that read different facts", async () => {
  const source = "let kept = null; export default { go(input) { const old = kept; kept = input.n; return old } }";
  assert.deepEqual(await run(source, { reads: ["prices"] }), { ok: true, value: null });
  assert.deepEqual(await run(source, { reads: ["prices"] }), { ok: true, value: 1 });
  assert.deepEqual(await run(source, { reads: [] }), { ok: true, value: null });
});

test("cannot answer in place of the sandbox", async () => {
  const forged = "Response.json = () => new Response('not json'); export default { go: () => 1 }";
  assert.equal((await run(forged)).ok, false);
});
