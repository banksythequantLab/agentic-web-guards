// The relay configured as a pure router (a hub): the partner's text always replaces the answer,
// the skipped call is made in code, and an answer from the model's own knowledge is replaced by
// the list of partners.
import test from "node:test";
import assert from "node:assert/strict";
import { Relay } from "../kit/agent-kit.js";

const MARK = "You are the router on the Banksy AI agent hub website";
const config = {
  mark: MARK,
  keepOwnAnswer: false,
  routeFromDraft: true,
  offScript: true,
  credit: (p) => `*From [${p.name}](${p.link}), passed on by the hub word for word.${p.notice ? ` ${p.notice}` : ""}*`,
  partners: [
    { tool: "image_maker", name: "Banksy AI image maker", link: "https://img.banksyai.com/", notice: "The picture is AI-generated.", does: "Makes one picture.", cue: (said) => /\b(make|draw|generate|create)\b/i.test(said) && /\b(picture|image|illustration|drawing)\b/i.test(said) },
    { tool: "lex_ny_research", name: "Lex.NY", link: "https://lex.banksyai.com/", does: "Answers questions about New York law.", cue: (said) => /\bnew york\b/i.test(said) && /\b(law|laws|statutes?|legal|courts?|landlords?|tenants?|contracts?|limitations|liab\w+|sue|sued)\b/i.test(said) },
    { tool: "estate_attorney_directory", name: "Estate attorney directory", link: "https://agent.leatherlawoffice.com/", does: "Finds attorneys.", cue: (said) => /\b(attorneys?|lawyers?|law firms?)\b/i.test(said) && /\b(find|need|looking for|near|listed|featured|recommend)\b/i.test(said) },
    { tool: "get_my_discovery", name: "Get My Discovery (Section 1782)", link: "https://agent.28usc1782.com/", does: "Explains Section 1782.", cue: (said) => /\b1782\b/.test(said) || (/\b(foreign|abroad|overseas|another country)\b/i.test(said) && /\b(discovery|documents?|evidence|subpoenas?|testimony|depositions?)\b/i.test(said)) },
  ],
};
const SYSTEM = { role: "system", content: MARK + ". You do no work yourself." };
const TOOLS = ["image_maker", "lex_ny_research", "estate_attorney_directory", "get_my_discovery", "website_list_services"].map((name) => ({ type: "function", function: { name } }));
const lexText = "A breach of contract claim must be brought within six years [1].\n\n[1] [CPLR 213](https://www.nysenate.gov/legislation/laws/CVP/213), statute";
const history = (tools) => [
  SYSTEM,
  { role: "user", content: "old question" },
  { role: "tool", name: "lex_ny_research", content: JSON.stringify({ text: "an older answer" }) },
  { role: "assistant", content: "older" },
  { role: "user", content: "What is the limit for contract claims?" },
  { role: "tool", name: "website_list_services", content: "{\"ok\":true}" },
  ...tools,
];
const tool = (name, content) => ({ role: "tool", name, content });

test("one partner reply is found, from this turn only", () => {
  const r = Relay.partnerReply(history([tool("lex_ny_research", JSON.stringify({ text: lexText, presentation: null }))]), config.partners);
  assert.equal(r.text, lexText); assert.equal(r.partner.name, "Lex.NY");
  const out = Relay.compose("model words", r, config);
  assert.ok(out.startsWith(lexText) && out.includes("[Lex.NY](https://lex.banksyai.com/)") && !out.includes("model words"));
});
test("no partner called: nothing to relay", () => assert.equal(Relay.partnerReply(history([]), config.partners), null));
test("a declined call is not relayed", () => assert.equal(Relay.partnerReply(history([tool("lex_ny_research", "The user declined to contact lex.banksyai.com. Proceed without it and note that to the user.")]), config.partners), null));
test("an error is not relayed", () => assert.equal(Relay.partnerReply(history([tool("image_maker", "Error from tool 'image_maker': timeout")]), config.partners), null));
test("an empty reply is not relayed", () => assert.equal(Relay.partnerReply(history([tool("lex_ny_research", JSON.stringify({ text: "  " }))]), config.partners), null));
test("two partners in one turn are not relayed", () => assert.equal(Relay.partnerReply(history([tool("lex_ny_research", JSON.stringify({ text: "a" })), tool("image_maker", JSON.stringify({ text: "b" }))]), config.partners), null));
test("a partner's notice follows the credit line", () => {
  const r = Relay.partnerReply(history([tool("image_maker", JSON.stringify({ text: "Here: https://img.banksyai.com/p/1.png" }))]), config.partners);
  assert.ok(Relay.compose("", r, config).endsWith("word for word. The picture is AI-generated.*"));
});

// Routing in code
const turn = (question, extra = []) => [SYSTEM, { role: "user", content: question }, ...extra];
const routed = (question, content = "", tools = TOOLS) => Relay.route(turn(question), content, tools, config)?.partner.tool || null;
test("a Section 1782 question goes to the firm", () => assert.equal(routed("What is Section 1782 discovery and who can use it?"), "get_my_discovery"));
test("evidence for a case abroad goes to the firm", () => assert.equal(routed("Can I get evidence in the US for a court case abroad?"), "get_my_discovery"));
test("the router's own draft naming 1782 decides when the question does not", () => assert.equal(routed("Can a party to a lawsuit in Germany get papers from a bank here?", "Yes, it may be possible under 28 U.S.C. Section 1782."), "get_my_discovery"));
test("a New York law question goes to Lex.NY", () => assert.equal(routed("What is the statute of limitations for breach of contract in New York?"), "lex_ny_research"));
test("an attorney search in New York points two ways, so nothing is forced", () => assert.equal(routed("Find me an elder law attorney in Buffalo, New York."), null));
test("an attorney search elsewhere goes to the directory", () => assert.equal(routed("I need a probate lawyer in Tampa, Florida."), "estate_attorney_directory"));
test("a picture request goes to the image maker", () => assert.equal(routed("Draw a picture of a lighthouse at dawn."), "image_maker"));
test("an unrelated question is not routed", () => assert.equal(routed("What is the capital of France?", "Paris."), null));
test("a draft that lists every partner is not routed", () => assert.equal(routed("Write me a poem about cats.", "None of the services covers that. Lex.NY answers New York law questions. The directory helps find attorneys. Get My Discovery explains Section 1782. The image maker can make a picture."), null));
test("a draft that turns the request down and names one partner is not routed", () => assert.equal(routed("Write me a short poem about cats.", "I cannot write poems. The image maker can generate a picture of a cat instead."), null));
test("a turned-down draft does not block the visitor's own plain words", () => assert.equal(routed("What is Section 1782 discovery?", "None of the services here covers that."), "get_my_discovery"));
test("a partner that is not offered is not routed to", () => assert.equal(routed("What is Section 1782?", "", TOOLS.slice(0, 3)), null));
test("without routeFromDraft the draft is never read", () => assert.equal(Relay.route(turn("Can a party to a lawsuit in Germany get papers from a bank here?"), "Yes, under Section 1782.", TOOLS, { ...config, routeFromDraft: false }), null));

// Through the wrapped chat
class Fake { constructor(answer) { this.answer = answer; this.notes = []; this.trace = { note: (kind) => this.notes.push(kind) }; } async chat() { return this.answer; } }
Relay.install(Fake, config);
const run = async (messages, content) => { const f = new Fake({ content, toolCalls: [], finishReason: "stop" }); const r = await f.chat({ messages, tools: TOOLS, origin: "agents.banksyai.com" }); return { r, notes: f.notes }; };

test("install replaces the model's wording with the partner's text", async () => {
  const { r, notes } = await run(history([tool("lex_ny_research", JSON.stringify({ text: lexText }))]), "Six years, roughly.");
  assert.ok(r.content.startsWith(lexText)); assert.ok(!r.content.includes("roughly")); assert.deepEqual(notes, ["relay"]);
});
test("install leaves the router's own answer when it talks about the partners", async () => {
  const { r } = await run(history([]), "None of the services covers that.");
  assert.equal(r.content, "None of the services covers that.");
});
test("an answer from the model's own knowledge is replaced by the list of partners", async () => {
  const { r, notes } = await run(history([]), "The capital of France is Paris.");
  assert.ok(r.content.startsWith("I pass requests to the services below") && r.content.includes("[Lex.NY](https://lex.banksyai.com/): Answers questions about New York law."));
  assert.deepEqual(notes, ["relay_off_script"]);
});
test("a partner's own agent is never touched", async () => {
  const { r, notes } = await run([{ role: "system", content: "You are the New York law researcher." }, { role: "user", content: "q" }], "Six years [1].");
  assert.equal(r.content, "Six years [1]."); assert.deepEqual(notes, []);
});
test("after a declined call the router's words stand", async () => {
  const { r } = await run(history([tool("lex_ny_research", "The user declined to contact lex.banksyai.com.")]), "You declined, so I did not ask.");
  assert.equal(r.content, "You declined, so I did not ask.");
});
test("wrapped chat turns the skipped answer into the partner call", async () => {
  const { r, notes } = await run(turn("What does it cost to file a Section 1782 application?"), "The service Get My Discovery explains that.");
  assert.equal(r.content, ""); assert.equal(r.toolCalls.length, 1); assert.equal(r.toolCalls[0].function.name, "get_my_discovery");
  assert.deepEqual(JSON.parse(r.toolCalls[0].function.arguments), { request: "What does it cost to file a Section 1782 application?" });
  assert.equal(r.finishReason, "tool_calls"); assert.deepEqual(notes, ["routed_in_code"]);
});
test("after a declined call nothing is routed again", async () => {
  const tried = [{ role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "get_my_discovery", arguments: "{}" } }] }, { role: "tool", tool_call_id: "c1", name: "get_my_discovery", content: "The user declined to contact this service." }];
  const { r, notes } = await run(turn("What is Section 1782?", tried), "You declined, so I did not contact the service.");
  assert.equal(r.toolCalls.length, 0); assert.match(r.content, /declined/); assert.deepEqual(notes, []);
});
test("a partner's own agent is never rerouted", async () => {
  const { r, notes } = await run([{ role: "system", content: "You are the intake assistant on the Get My Discovery website." }, { role: "user", content: "What is Section 1782?" }], "Section 1782 lets a party ask a U.S. court for discovery.");
  assert.equal(r.toolCalls.length, 0); assert.deepEqual(notes, []);
});
