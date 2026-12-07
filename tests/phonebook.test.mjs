// The Agent Phonebook reporter: the browser side (Phonebook) and the site's own function that
// holds the report key (phonebook-report.js). Nothing here touches the network: fetch is replaced.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Phonebook } from "../kit/agent-kit.js";
import { onRequestPost } from "../kit/phonebook-report.js";

const realFetch = globalThis.fetch;
const sent = [];
const stubFetch = (answer = { ok: true, confirmed: false }) => { sent.length = 0; globalThis.fetch = async (url, init) => { sent.push({ url: String(url), init, body: JSON.parse(init.body) }); return { json: async () => answer }; }; };
test.after(() => { globalThis.fetch = realFetch; });
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test("asCallee reports a finished call with the caller's origin and nothing about the request", async () => {
  stubFetch();
  const action = Phonebook.asCallee(async (args) => ({ ok: true, echo: args.q }));
  const result = await action({ q: "secret question" }, { requestId: "req-12345678:0", callerOrigin: "https://caller.example" });
  await tick();
  assert.deepEqual(result, { ok: true, echo: "secret question" });
  assert.equal(sent.length, 1);
  assert.ok(sent[0].url.endsWith("/api/phonebook-report"));
  assert.deepEqual(sent[0].body, { role: "callee", request_id: "req-12345678:0", peer_origin: "https://caller.example", outcome: "ok" });
  assert.equal(sent[0].init.credentials, "omit");
});
test("a call that throws is reported as an error and still throws", async () => {
  stubFetch();
  const action = Phonebook.asCallee(async () => { throw new Error("boom"); });
  await assert.rejects(action({}, { requestId: "req-12345678:0", callerOrigin: "https://caller.example" }), /boom/);
  await tick();
  assert.equal(sent[0].body.outcome, "error");
});
test("no request id or no peer: nothing is sent", async () => {
  stubFetch();
  await Phonebook.asCallee(async () => 1)({}, { callerOrigin: "https://caller.example" });
  await Phonebook.asCallee(async () => 1)({}, { requestId: "req-12345678:0" });
  await tick();
  assert.equal(sent.length, 0);
});
test("a report that fails never changes the result", async () => {
  globalThis.fetch = async () => { throw new Error("offline"); };
  assert.equal(await Phonebook.asCallee(async () => 7)({}, { requestId: "req-12345678:0", callerOrigin: "https://caller.example" }), 7);
});
test("watchCalls reports calls to other sites only, for actions present now and registered later", async () => {
  stubFetch();
  globalThis.location = { origin: "https://me.example" };
  const entries = new Map([
    ["own", { base: "https://me.example/", execute: async () => "own" }],
    ["peer", { base: "https://partner.example/", execute: async () => "peer" }],
  ]);
  const registry = { entries, register(scope, definition, execute) { entries.set(definition.name, { base: scope.base, execute }); } };
  Phonebook.watchCalls(registry);
  registry.register({ base: "https://third.example/shop" }, { name: "later", execute: async () => "later" });
  const context = { requestId: "req-12345678:0" };
  assert.equal(await entries.get("own").execute({}, context), "own");
  assert.equal(await entries.get("peer").execute({}, context), "peer");
  assert.equal(await entries.get("later").execute({}, context), "later");
  await tick();
  assert.deepEqual(sent.map((s) => [s.body.role, s.body.peer_origin]), [["caller", "https://partner.example"], ["caller", "https://third.example"]]);
  delete globalThis.location;
});

// The function
const post = (body, { origin = "https://me.example", env = { PHONEBOOK_REPORT_KEY: "k-secret" }, ip = "203.0.113.9" } = {}) => onRequestPost({
  request: new Request("https://me.example/api/phonebook-report", { method: "POST", headers: { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}), "CF-Connecting-IP": ip }, body: typeof body === "string" ? body : JSON.stringify(body) }),
  env,
});
const good = { role: "caller", request_id: "req-12345678:0", peer_origin: "https://partner.example", outcome: "ok" };
const sha = (text) => createHash("sha256").update(text).digest("hex");

test("function: a post from another origin, or with none, is refused", async () => {
  stubFetch();
  assert.equal((await post(good, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post(good, { origin: null })).status, 403);
  assert.equal(sent.length, 0);
});
test("function: no key set means no report", async () => {
  stubFetch();
  assert.equal((await post(good, { env: {} })).status, 503);
  assert.equal(sent.length, 0);
});
test("function: bad input is refused", async () => {
  stubFetch();
  assert.equal((await post("not json")).status, 400);
  assert.equal((await post({ ...good, role: "spy" })).status, 400);
  assert.equal((await post({ ...good, request_id: "short" })).status, 400);
  assert.equal((await post({ ...good, peer_origin: "http://partner.example" })).status, 400);
  assert.equal((await post({ ...good, peer_origin: "https://me.example" })).status, 400);
  assert.equal(sent.length, 0);
});
test("function: caller and callee derive the same exchange id, and the key is added on the server", async () => {
  stubFetch({ ok: true, confirmed: true });
  const asCaller = await post(good);
  assert.equal(asCaller.status, 200); assert.deepEqual(await asCaller.json(), { ok: true, confirmed: true });
  const callerReport = sent[0].body;
  assert.equal(sent[0].url, "https://directory.banksyai.com/api/reports");
  assert.equal(callerReport.exchange_id, "x" + sha("req-12345678:0|me.example|partner.example").slice(0, 47));
  assert.deepEqual([callerReport.role, callerReport.agent, callerReport.peer, callerReport.outcome, callerReport.key], ["caller", "me.example", "partner.example", "ok", "k-secret"]);
  assert.equal(callerReport.visitor, sha(`k-secret|203.0.113.9|${new Date().toISOString().slice(0, 10)}`).slice(0, 32));

  // The partner's own function, on the partner's host, reporting the same call as the callee.
  stubFetch();
  await onRequestPost({ request: new Request("https://partner.example/api/phonebook-report", { method: "POST", headers: { Origin: "https://partner.example" }, body: JSON.stringify({ ...good, role: "callee", peer_origin: "https://me.example" }) }), env: { PHONEBOOK_REPORT_KEY: "other" } });
  assert.equal(sent[0].body.exchange_id, callerReport.exchange_id);
  assert.equal(sent[0].body.visitor, undefined);
});
test("function: a refusal or an outage at the directory is passed back as a 502", async () => {
  stubFetch({ ok: false, reason: "Unknown agent." });
  const refused = await post(good);
  assert.equal(refused.status, 502); assert.equal((await refused.json()).reason, "Unknown agent.");
  globalThis.fetch = async () => { throw new Error("down"); };
  assert.equal((await post(good)).status, 502);
});
