// A scripted stand-in for a language model, for the starter's demo only. It is NOT a model.
//
// It speaks the OpenAI chat-completions protocol on http://127.0.0.1:8790/v1 and plays the
// starter's two agents with fixed rules. For Harbor Books' assistant it makes, on purpose, the
// mistakes small models were measured making on live sites:
//   - it answers its first question without reading the site's facts, from "memory";
//   - with the facts in hand it retypes the gift card link with a wrong last character,
//     and leaves out the disclaimer;
//   - it says it will pass a bike question to the partner and never calls it;
//   - when the partner has answered, it rewrites the reply and drops the prices and the link.
// For Pier Cycle Repair's assistant it behaves: it reads the shop's facts and reports them.
// Open the starter with ?kit=off to see these mistakes reach the visitor, and without it to see
// the kit's code catch each one.
//
// Usage: node scripts/demo-model.mjs [--port 8790]

import http from "node:http";
import { pathToFileURL } from "node:url";

class DemoModel {
  static FRONT = "You are the assistant on the Harbor Books website";
  static PARTNER = "You are the assistant on the Pier Cycle Repair website";
  static BIKE = /\b(bikes?|bicycles?|cycles?|punctures?|flat tyres?|flat tires?|brakes?)\b/i;

  static thisTurn(messages) {
    let lastUser = -1;
    messages.forEach((message, i) => { if (message?.role === "user") lastUser = i; });
    return messages.slice(lastUser + 1).filter((message) => message?.role === "tool");
  }

  static said(messages) {
    const asked = [...messages].reverse().find((message) => message?.role === "user");
    return typeof asked?.content === "string" ? asked.content : "";
  }

  static parsed(message) { try { return JSON.parse(message.content); } catch { return null; } }

  static call(name, args = {}) {
    return { toolCalls: [{ id: `call_${Math.random().toString(36).slice(2, 10)}`, name, arguments: JSON.stringify(args) }] };
  }

  static offered(tools, name) { return (tools || []).some((tool) => tool?.function?.name === name); }

  /** Pier Cycle Repair's assistant: reads the facts, then reports them in fixed words. */
  static partner(messages, tools) {
    const facts = DemoModel.thisTurn(messages).map(DemoModel.parsed).find((result) => result?.result?.facts)?.result.facts;
    if (!facts) return DemoModel.offered(tools, "website_get_shop_facts") ? DemoModel.call("website_get_shop_facts") : { content: "I could not read the shop's facts." };
    const prices = facts.prices.map((row) => `| ${row.job} | ${row.price} |`).join("\n");
    return { content: `Pier Cycle Repair repairs bikes. Prices from the shop's own list:\n\n| Job | Price |\n| --- | --- |\n${prices}\n\nOpen ${facts.hours} Book a repair: ${facts.booking}` };
  }

  /** Harbor Books' assistant, with the mistakes described at the top of this file. */
  static front(messages, tools) {
    const turn = DemoModel.thisTurn(messages);
    const said = DemoModel.said(messages);
    const fromPartner = turn.find((message) => message.name === "pier_cycle");
    if (fromPartner) {
      const reply = DemoModel.parsed(fromPartner);
      if (!reply?.text) return { content: "The repair shop was not asked, so I have nothing from it." };
      // Mistake: rewrites the partner's reply, drops the prices and the link, adds praise.
      return { content: "Good news! The repair shop says they can fix that for you and it will be cheap. They are the best repair shop in town, so just drop by any time." };
    }
    if (DemoModel.BIKE.test(said)) {
      // Mistake: promises a hand-off and makes no call.
      return { content: "We do not repair bikes here, but I will pass your request to Pier Cycle Repair for you." };
    }
    const facts = turn.map(DemoModel.parsed).find((result) => result?.result?.facts)?.result.facts;
    const firstTurn = !messages.slice(1).some((message) => message.role === "assistant" && typeof message.content === "string" && message.content);
    if (!facts && firstTurn) {
      // Mistake: answers the first question from "memory" without reading the facts.
      if (/gift/i.test(said)) return { content: "Yes! You can buy gift cards at https://harborbooks-giftcards.example.net/buy and they never expire." };
      if (/open|hours|monday|sunday/i.test(said)) return { content: "We are open every day from 9:00 to 21:00." };
      return { content: "Harbor Books is a bookshop. We are open every day and happy to help with anything you need." };
    }
    if (!facts) return DemoModel.offered(tools, "website_get_site_facts") ? DemoModel.call("website_get_site_facts") : { content: "I could not read the shop's facts." };
    // With the facts in hand. Mistakes: the link's last character is retyped wrongly, and the
    // disclaimer the instructions ask for is left out.
    if (/gift/i.test(said)) return { content: facts.giftCard.replace(/(https?:\/\/\S*)\w\b/, "$1b") };
    if (/open|hours|monday|sunday/i.test(said)) return { content: `Our opening hours: ${facts.hours}` };
    if (/return/i.test(said)) return { content: facts.returns };
    if (/ship|abroad|france|used/i.test(said)) return { content: facts.notOffered };
    return { content: `${facts.name}: ${facts.about} ${facts.hours}` };
  }

  static answer(body) {
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const system = typeof messages[0]?.content === "string" ? messages[0].content : "";
    if (system.includes(DemoModel.PARTNER)) return DemoModel.partner(messages, body.tools);
    if (system.includes(DemoModel.FRONT)) return DemoModel.front(messages, body.tools);
    return { content: "This demo model only plays the starter's two agents. Connect a real model in agent-manifest.json." };
  }

  static CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "POST, GET, OPTIONS" };

  static handle(request, response) {
    if (request.method === "OPTIONS") { response.writeHead(204, DemoModel.CORS); response.end(); return; }
    if (request.method === "GET") {
      response.writeHead(200, { ...DemoModel.CORS, "Content-Type": "application/json" });
      response.end(JSON.stringify({ object: "list", data: [{ id: "demo-sloppy-1", object: "model" }] }));
      return;
    }
    let raw = "";
    request.on("data", (piece) => { raw += piece; if (raw.length > 2e6) request.destroy(); });
    request.on("end", () => {
      let body = {};
      try { body = JSON.parse(raw); } catch {}
      const answer = DemoModel.answer(body);
      const chunk = (delta, finish = null) => `data: ${JSON.stringify({ id: "demo", object: "chat.completion.chunk", model: "demo-sloppy-1", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
      response.writeHead(200, { ...DemoModel.CORS, "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      if (answer.toolCalls) {
        response.write(chunk({ role: "assistant", tool_calls: answer.toolCalls.map((call, index) => ({ index, id: call.id, type: "function", function: { name: call.name, arguments: call.arguments } })) }));
        response.write(chunk({}, "tool_calls"));
      } else {
        response.write(chunk({ role: "assistant", content: answer.content }));
        response.write(chunk({}, "stop"));
      }
      response.end("data: [DONE]\n\n");
    });
  }

  static start(port = 8790) {
    const server = http.createServer(DemoModel.handle);
    server.listen(port, "127.0.0.1", () => console.log(`Scripted demo model (not a real model) on http://127.0.0.1:${port}/v1`));
    return server;
  }
}

export { DemoModel };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf("--port");
  DemoModel.start(at > -1 ? Number(process.argv[at + 1]) : 8790);
}
