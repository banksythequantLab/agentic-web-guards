// The link guard, with the real failing strings seen on 2026-12-04.
import test from "node:test";
import assert from "node:assert/strict";
import { LinkGuard } from "../kit/agent-kit.js";

const tool = JSON.stringify({ text: "Featured City: $19/month https://buy.stripe.com/14A28r8MF6j60Fs2XPcjS0f\nFull State (24 months): https://buy.stripe.com/00w8wP9QJ0YM3RE41TcjS0E.\nFull State monthly: https://buy.stripe.com/4gM5kDbYRcHugEq8i9cjS0g\nPage: https://agent.leatherlawoffice.com/get-listed/ and case https://www.courtlistener.com/opinion/6315713/smith-v-jones/" });
const messages = [
  { role: "system", content: "You are the router. Lex is at https://lex.banksyai.com/." },
  { role: "user", content: "How do I get listed?" },
  { role: "assistant", content: null, tool_calls: [{ id: "1", function: { name: "estate_attorney_directory", arguments: "{\"request\":\"listing options\"}" } }] },
  { role: "tool", tool_call_id: "1", content: tool },
];

test("retyped checkout links are restored", () => {
  const r = LinkGuard.repair("City: [Buy](https://buy.stripe.com/14A28r8MF6j60Fs2XPcjS0g) and state https://buy.stripe.com/00w8wP9QJ0YM3RE41TcjS0D.", messages);
  assert.equal(r.text, "City: [Buy](https://buy.stripe.com/14A28r8MF6j60Fs2XPcjS0f) and state https://buy.stripe.com/00w8wP9QJ0YM3RE41TcjS0E.");
  assert.equal(r.fixed.length, 2);
});
test("correct links are untouched", () => {
  const r = LinkGuard.repair("See https://buy.stripe.com/4gM5kDbYRcHugEq8i9cjS0g, then https://agent.leatherlawoffice.com/get-listed/.", messages);
  assert.equal(r.fixed.length, 0); assert.equal(r.removed.length, 0);
  assert.ok(r.text.includes("cjS0g,") && r.text.endsWith("get-listed/."));
});
test("a dropped digit in a citation link is restored", () => {
  const r = LinkGuard.repair("Case: https://www.courtlistener.com/opinion/635713/smith-v-jones/", messages);
  assert.ok(r.text.includes("/opinion/6315713/"));
});
test("links to sites the model was never given are removed", () => {
  const r = LinkGuard.repair("Try [the directory](https://estateelderlawdirectory.com/list) or https://example.org/x today.", messages);
  assert.ok(!r.text.includes("estateelderlawdirectory") && !r.text.includes("example.org"));
  assert.equal(r.removed.length, 2); assert.ok(r.text.startsWith("Try the directory (link removed"));
});
test("same-site links far from any given link are kept; a missing slash is restored", () => {
  const r = LinkGuard.repair("Home: https://agent.leatherlawoffice.com/ and Lex https://lex.banksyai.com", messages);
  assert.ok(r.text.includes("https://agent.leatherlawoffice.com/ and") && r.text.endsWith("https://lex.banksyai.com/"));
  assert.equal(r.removed.length, 0);
});
test("a link equally close to two given links is left alone", () => {
  const r = LinkGuard.repair("C https://x.test/item/3", [{ role: "tool", content: "A https://x.test/item/1 B https://x.test/item/2" }]);
  assert.equal(r.text, "C https://x.test/item/3"); assert.equal(r.fixed.length, 0);
});
test("text without links is unchanged", () => {
  assert.equal(LinkGuard.repair("No links here. Costs $19/month.", messages).text, "No links here. Costs $19/month.");
});
test("the site's own address counts as given", () => {
  assert.equal(LinkGuard.repair("Hub https://agents.banksyai.com/ ok", [], ["https://agents.banksyai.com/"]).removed.length, 0);
});

class Fake { constructor() { this.notes = []; this.trace = { note: (k, v) => this.notes.push([k, v]) }; } async chat(o) { return o.reply; } }
LinkGuard.install(Fake);
test("install repairs a final answer and notes it", async () => {
  const f = new Fake();
  const out = await f.chat({ messages, reply: { content: "Go https://buy.stripe.com/14A28r8MF6j60Fs2XPcjS0g", toolCalls: [] } });
  assert.ok(out.content.endsWith("cjS0f")); assert.equal(f.notes.length, 1); assert.equal(f.notes[0][0], "link_guard");
});
test("install leaves a tool-calling step alone", async () => {
  const f = new Fake();
  const out = await f.chat({ messages, reply: { content: "thinking https://nowhere.test/a", toolCalls: [{ id: "x" }] } });
  assert.ok(out.content.includes("nowhere.test"));
});
