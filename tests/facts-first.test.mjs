// Facts-first: the site's read action is run in code before the agent's first answer.
import test from "node:test";
import assert from "node:assert/strict";
import { FactsFirst } from "../kit/agent-kit.js";

const MARK = "You are the intake assistant on the Get My Discovery website";
const sys = { role: "system", content: MARK + "..." };
const TOOLS = ["website_get_site_facts", "website_read_guide", "estate_attorney_directory"].map((name) => ({ type: "function", function: { name } }));
const calls = [];
const entry = (name, base, execute) => ({ ref: `${base}get_my_discovery#${name}`, name, base, execute });
const registry = (facts) => ({ entries: new Map([
  ["a", entry("get_site_facts", "https://agent.28usc1782.com/", facts)],
  ["b", entry("read_guide", "https://agent.28usc1782.com/", async (args) => { calls.push(["guide", args]); return { ok: true, text: `Guide ${args.url}` }; })],
  ["c", entry("get_site_facts", "https://other.example/", () => { throw new Error("wrong site"); })],
]) });
const working = async (args, ctx) => { calls.push(["facts", args]); return { firm: "Get My Discovery", id: ctx.requestId }; };
const use = (facts) => { calls.length = 0; globalThis.__nsweb = { engine: { actions: registry(facts) } }; };

class Fake { constructor() { this.notes = []; this.trace = { note: (k, f) => this.notes.push(`${k}:${f.action}`) }; } async chat(o) { this.seen = o.messages.map((m) => m.role).join(","); return { content: "answer", toolCalls: [] }; } }
FactsFirst.install(Fake, {
  mark: MARK, action: "get_site_facts", tool: "website_get_site_facts", host: "agent.28usc1782.com", timeoutMs: 200,
  also: [
    { action: "read_guide", tool: "website_read_guide", args: { url: "https://agent.28usc1782.com/guide" } },
    { action: "read_guide", tool: "website_read_guide", args: { url: "https://agent.28usc1782.com/learn/costs" }, when: (said) => /\bcosts?\b/i.test(said) },
    { action: "read_guide", tool: "website_read_guide", args: { url: "https://agent.28usc1782.com/learn/arbitration" }, when: (said) => /\barbitrat/i.test(said) },
  ],
});

test("first step of a first turn: the facts and the guide are read and put before the model", async () => {
  use(working); const f = new Fake(); const messages = [sys, { role: "user", content: "Can 1782 help?" }];
  await f.chat({ messages, tools: TOOLS });
  assert.deepEqual(calls, [["facts", {}], ["guide", { url: "https://agent.28usc1782.com/guide" }]]);
  assert.equal(f.seen, "system,user,assistant,tool,assistant,tool");
  assert.equal(JSON.parse(messages[3].content).result.firm, "Get My Discovery");
  assert.equal(messages[2].tool_calls[0].id, messages[3].tool_call_id);
  assert.ok(messages[3].tool_call_id.startsWith("facts_first_") && messages[5].tool_call_id.startsWith("facts_first_"));
  assert.equal(messages[5].name, "website_read_guide");
  assert.deepEqual(f.notes, ["facts_first:get_site_facts", "facts_first:read_guide"]);

  // A later step of the same turn does not read again.
  calls.length = 0; const again = new Fake();
  await again.chat({ messages, tools: TOOLS });
  assert.equal(calls.length, 0);
});
test("a topic page is read only for a question it fits, and at most one", async () => {
  use(working); const f = new Fake();
  await f.chat({ messages: [sys, { role: "user", content: "What does arbitration discovery cost?" }], tools: TOOLS });
  assert.deepEqual(calls.map((c) => c[1].url || "facts"), ["facts", "https://agent.28usc1782.com/guide", "https://agent.28usc1782.com/learn/costs"]);
});
test("a later turn of a conversation is left to the model", async () => {
  use(working); const f = new Fake();
  await f.chat({ messages: [sys, { role: "user", content: "q1" }, { role: "assistant", content: "a1" }, { role: "user", content: "put my details in the form" }], tools: TOOLS });
  assert.equal(calls.length, 0); assert.equal(f.seen, "system,user,assistant,user");
});
test("another agent is never touched", async () => {
  use(working); const f = new Fake();
  await f.chat({ messages: [{ role: "system", content: "You are the router on the hub website" }, { role: "user", content: "q" }], tools: TOOLS });
  assert.equal(calls.length, 0); assert.equal(f.seen, "system,user");
});
test("nothing is injected when the read tool is not offered to this agent", async () => {
  use(working); const f = new Fake();
  await f.chat({ messages: [sys, { role: "user", content: "q" }], tools: TOOLS.slice(2) });
  assert.equal(calls.length, 0); assert.equal(f.seen, "system,user");
});
test("a second read whose tool is not offered is skipped", async () => {
  use(working); const f = new Fake();
  await f.chat({ messages: [sys, { role: "user", content: "What is 1782?" }], tools: [TOOLS[0], TOOLS[2]] });
  assert.deepEqual(calls.map((c) => c[0]), ["facts"]);
});
test("a read that hangs is dropped and the turn goes on", async () => {
  use(() => new Promise(() => {})); const f = new Fake();
  await f.chat({ messages: [sys, { role: "user", content: "q" }], tools: [TOOLS[0]] });
  assert.equal(f.seen, "system,user"); assert.equal(f.notes.length, 0);
});
test("a read that throws is dropped and the turn goes on", async () => {
  use(() => { throw new Error("down"); }); const f = new Fake();
  await f.chat({ messages: [sys, { role: "user", content: "q" }], tools: [TOOLS[0]] });
  assert.equal(f.seen, "system,user");
});
