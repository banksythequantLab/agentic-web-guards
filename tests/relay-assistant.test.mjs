// The relay on a site's own assistant: a partner's reply passed on word for word, a skipped
// referral made in code, the disclaimer, fixed hand-offs, wording swaps and fixed lines.
import test from "node:test";
import assert from "node:assert/strict";
import { Relay } from "../kit/agent-kit.js";

const MARK = "You are the intake assistant on the Get My Discovery website";
const cue = (said) => /\b(attorneys?|lawyers?|law firms?)\b/i.test(said) && /\b(estate|probate|elder|wills?|trusts?|medicaid|guardianship)\b/i.test(said) && /\b(find|need|looking for|recommend|refer|search|near|in [A-Z])/.test(said);
const CONSULT_CUE = /\b(?:consult(?:ation)?s?|appointments?|(?:speak|talk) (?:to|with) (?:an?|the|your|someone|somebody)\b|call (?:me|you|the firm|the office|an attorney|a lawyer))/i;
const LINE = "You can also call the firm at (000) 555-0100 and leave a voicemail."; // test value only
const config = {
  mark: MARK,
  partners: [{ tool: "estate_attorney_directory", name: "Estate & Elder Law Attorney Directory", link: "https://agent.leatherlawoffice.com/", cue }],
  wording: { swaps: [[/\b(?:our|a|the|their) partner (?:law )?firms?\b/gi, "the Law Office"], [/\bguaranteed? (?:result|outcome|success|win)s?\b/gi, "result (no outcome is promised)"]] },
  appends: [{ name: "voicemail", when: (said, tools) => tools.some((m) => m.name === "website_submit_consultation") || CONSULT_CUE.test(said), text: LINE }],
  disclaimer: { afterTools: ["website_get_site_facts", "website_read_guide"], present: /not (?:a lawyer|legal advice)/i, text: "*DISCLAIMER*" },
};
const sys = { role: "system", content: MARK + ", a d/b/a of the Law Office." };
const dir = "Here are 10 estate planning attorneys in Albany. This directory does not rank or recommend attorneys.\n| Name | Phone |\n| A | 1 |";
const partner = (content) => ({ role: "tool", name: "estate_attorney_directory", content });
const own = (name, content = "{\"ok\":true}") => ({ role: "tool", tool_call_id: "call_1", name, content });
const turn = (...tools) => [sys, { role: "user", content: "earlier" }, partner(JSON.stringify({ text: "an old reply" })), { role: "assistant", content: "old" }, { role: "user", content: "now" }, ...tools];
const TOOLS = ["estate_attorney_directory", "website_get_site_facts", "website_read_guide"].map((name) => ({ type: "function", function: { name } }));

class Fake { constructor() { this.notes = []; this.trace = { note: (k) => this.notes.push(k) }; } async chat(o) { return o.reply; } }
Relay.install(Fake, config);
const run = async (messages, content, toolCalls = [], tools = TOOLS) => { const f = new Fake(); const out = await f.chat({ messages, tools, reply: { content, toolCalls, finishReason: "stop" } }); return { out, text: out.content, notes: f.notes }; };
const ask = (said, tools, content, toolCalls = [], system = sys) => run([system, { role: "user", content: said }, ...tools], content, toolCalls);

test("partner alone: the answer is the partner's text plus the credit line", async () => {
  const r = await run(turn(partner(JSON.stringify({ text: dir, presentation: null }))), "I recommend three firms that specialize in estate planning.");
  assert.ok(r.text.startsWith(dir)); assert.ok(r.text.includes("[Estate & Elder Law Attorney Directory](https://agent.leatherlawoffice.com/), passed on word for word"));
  assert.ok(!r.text.includes("specialize")); assert.ok(r.notes.includes("relay"));
});
test("partner plus own tools: the assistant's answer stays and the partner's text follows", async () => {
  const r = await run(turn(own("website_get_site_facts"), partner(JSON.stringify({ text: dir }))), "Section 1782 may fit. This is not legal advice. For the estate matter see below.");
  assert.ok(r.text.startsWith("Section 1782 may fit.") && r.text.includes("\n\n---\n\n" + dir)); assert.ok(!r.notes.includes("disclaimer_added"));
});
test("facts read in code before the turn do not count as the assistant's own work", async () => {
  const injected = { role: "tool", tool_call_id: "facts_first_abcd1234", name: "website_get_site_facts", content: "{}" };
  const p = partner(JSON.stringify({ text: "Ten attorneys in Albany." }));
  assert.equal(Relay.partnerReply([sys, { role: "user", content: "q" }, injected, p], config.partners).alone, true);
  assert.equal(Relay.partnerReply([sys, { role: "user", content: "q" }, own("website_get_site_facts"), p], config.partners).alone, false);
});
test("a declined partner call changes nothing", async () => {
  const r = await run(turn(partner("The user declined to contact agent.leatherlawoffice.com. Proceed without it.")), "You declined, so I did not ask the directory.");
  assert.equal(r.text, "You declined, so I did not ask the directory."); assert.equal(r.notes.length, 0);
});
test("two partner replies change nothing", async () => {
  const r = await run(turn(partner(JSON.stringify({ text: "a" })), partner(JSON.stringify({ text: "b" }))), "Two answers.");
  assert.equal(r.text, "Two answers.");
});
test("the disclaimer is added after a facts answer that lacks it", async () => {
  const r = await run(turn(own("website_get_site_facts")), "Yes, Section 1782 can help with documents in New York.");
  assert.ok(r.text.endsWith("*DISCLAIMER*") && r.notes.includes("disclaimer_added"));
});
test("the disclaimer is not added twice", async () => {
  const r = await run(turn(own("website_get_site_facts")), "Yes. I am an AI assistant, not a lawyer.");
  assert.equal(r.text, "Yes. I am an AI assistant, not a lawyer.");
});
test("no disclaimer after a form step", async () => {
  const r = await run(turn(own("website_fill_consultation_form")), "The form is filled in.");
  assert.equal(r.text, "The form is filled in.");
});
test("a tool-calling step is left alone", async () => {
  const r = await run(turn(own("website_get_site_facts")), "thinking", [{ id: "x" }]);
  assert.equal(r.text, "thinking");
});
test("another site's agent running in this page is never touched", async () => {
  const r = await run([{ role: "system", content: "You are the assistant on the Estate & Elder Law Attorney Directory website" }, { role: "user", content: "I would like a consultation." }, partner(JSON.stringify({ text: dir }))], "Directory words.");
  assert.equal(r.text, "Directory words.");
});

// Routing in code
const route = (said, extra = []) => Relay.route([sys, { role: "user", content: said }, ...extra], "", TOOLS, config);
test("an estate attorney request is routed to the directory", () => assert.equal(route("I also need an estate planning attorney in Albany, New York. Can you find one?").partner.tool, "estate_attorney_directory"));
test("a Section 1782 question is not routed", () => assert.equal(route("Who can apply for discovery under Section 1782?"), null));
test("asking for the firm's own attorney is not routed", () => assert.equal(route("I need a lawyer for a Section 1782 application."), null));
test("nothing is routed after the directory was tried", () => {
  const tried = [{ role: "assistant", content: null, tool_calls: [{ id: "c1" }] }, { role: "tool", tool_call_id: "c1", name: "estate_attorney_directory", content: "The user declined to contact this service." }];
  assert.equal(route("Find me a probate lawyer in Buffalo.", tried), null);
});
test("wrapped chat makes the skipped referral call", async () => {
  const r = await ask("Find me an elder law attorney in Tampa, Florida.", [], "I will hand your request off to the directory.");
  assert.equal(r.out.toolCalls[0].function.name, "estate_attorney_directory");
  assert.equal(JSON.parse(r.out.toolCalls[0].function.arguments).request, "Find me an elder law attorney in Tampa, Florida.");
  assert.equal(r.text, ""); assert.deepEqual(r.notes, ["routed_in_code"]);
});

// Wording swaps
test("words the site does not use about itself are swapped", async () => {
  const r = await ask("How does it work?", [], "We send it to our partner firm, with a guaranteed result.");
  assert.equal(r.text, "We send it to the Law Office, with a result (no outcome is promised)."); assert.ok(r.notes.includes("wording_fixed"));
});

// Fixed lines
test("asking for a consultation adds the line", async () => {
  const r = await ask("I would like a consultation.", [own("website_get_site_facts")], "Please give me your name and email. I am not a lawyer.");
  assert.ok(r.text.endsWith(LINE) && r.notes.includes("line_added"));
});
test("a tool used this turn adds the line although the visitor's words have no cue", async () => {
  const r = await ask("yes send it", [own("website_submit_consultation", "{\"ok\":true}")], "Your request was received by the firm.");
  assert.ok(r.text.endsWith(LINE));
});
test("an ordinary question does not get the line", async () => {
  const r = await ask("What are the Intel factors?", [own("website_get_site_facts")], "There are four factors. This is not legal advice.");
  assert.ok(!r.text.includes("voicemail") && !r.notes.includes("line_added"));
});
test("the line is not added twice", async () => {
  const r = await ask("I would like a consultation.", [], `Give me your name.\n\n${LINE}`);
  assert.equal(r.text.split(LINE).length, 2); assert.ok(!r.notes.includes("line_added"));
});
test("the fixed line is still added when the model wrote its own sentence", async () => {
  const r = await ask("I would like a consultation.", [], "The firm's voicemail is 555-1234, call any time.");
  assert.ok(r.text.endsWith(LINE));
});
test("the disclaimer still comes last", async () => {
  const r = await ask("I would like a consultation.", [own("website_get_site_facts")], "Please give me your name and email.");
  assert.ok(r.text.endsWith("*DISCLAIMER*") && r.text.includes(LINE));
});

// Fixed hand-offs: a second client with a directory's kind of config
class Fake2 { constructor() { this.notes = []; this.trace = { note: (k) => this.notes.push(k) }; } async chat(o) { return o.reply; } }
const dmark = "You are the assistant on the Estate & Elder Law Attorney Directory website";
Relay.install(Fake2, { mark: dmark, partners: [{ tool: "get_my_discovery", name: "Get My Discovery", link: "https://agent.28usc1782.com/" }], handOffs: [{ matches: /\b1782\b/, text: "FIXED HAND-OFF" }] });
const run2 = async (messages, content) => { const f = new Fake2(); const out = await f.chat({ messages, reply: { content, toolCalls: [] } }); return { text: out.content, notes: f.notes }; };
const dsys = { role: "system", content: dmark + ", a free directory." };
test("a from-memory answer about the handed-off subject is replaced by the fixed wording", async () => {
  const r = await run2([dsys, { role: "user", content: "I need documents from a U.S. bank for a case in Germany." }], "You may be able to use 28 U.S.C. Section 1782, which allows a litigant to ask a federal court...");
  assert.equal(r.text, "FIXED HAND-OFF"); assert.ok(r.notes.includes("hand_off_fixed"));
});
test("when the partner answered, its text is used, not the fixed wording", async () => {
  const r = await run2([dsys, { role: "user", content: "q" }, { role: "tool", name: "get_my_discovery", content: JSON.stringify({ text: "Section 1782 lets a court order discovery. Not legal advice." }) }], "Summary of 1782.");
  assert.ok(r.text.startsWith("Section 1782 lets a court order discovery.")); assert.ok(!r.notes.includes("hand_off_fixed"));
});
test("after a declined hand-off the assistant's words stand", async () => {
  const r = await run2([dsys, { role: "user", content: "q" }, { role: "tool", name: "get_my_discovery", content: "The user declined to contact agent.28usc1782.com." }], "You declined, so I did not ask about Section 1782.");
  assert.equal(r.text, "You declined, so I did not ask about Section 1782.");
});
test("an ordinary answer with no tool is left alone", async () => {
  const r = await run2([dsys, { role: "user", content: "hello" }], "Tell me your city and state.");
  assert.equal(r.text, "Tell me your city and state.");
});
