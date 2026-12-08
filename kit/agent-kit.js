// agent-kit.js: five code-level guards for an agentic website, in one file with no dependencies.
//
// A language model is told to copy a partner's reply, read the site's facts first, call the right
// partner and keep links intact. Small models skip each of those some of the time. Each class
// below does one of those jobs in code, around the model, so the result does not depend on the
// model doing it.
//
//   LinkGuard   repairs a link the model retyped wrongly, removes a link it made up
//   FactsFirst  runs the site's read action before the first answer and hands the model the result
//   Relay       passes a partner site's reply on word for word, and makes the partner call the
//               model skipped (routing in code); also fixed hand-offs, wording swaps, fixed lines
//               and a disclaimer
//   Phonebook   reports calls between agent sites to the Agent Phonebook (directory.banksyai.com)
//   Kit         installs the four above in the right order
//
// It is written for the browser runtime of the agentify-website skill
// (https://github.com/cognizant-ai-labs/agentic-web, skills/agentify-website/runtime) and wraps
// that runtime's LlmClient.prototype.chat. No runtime file is edited. It runs only on pages that
// load it: a site that runs your network in its own page gets the model's wording.

/** Stops an answer from carrying a link the model retyped wrongly or made up. */
export class LinkGuard {
  static LINK = /https?:\/\/[^\s<>"'`\\)\]}|*]+/g;
  static MARKDOWN_LINK = /\[([^\]\n]{1,300})\]\((https?:\/\/[^\s)]+)\)/g;
  static MAX_EDITS = 2;
  static REMOVED = "(link removed: it did not come from a source)";

  static trim(link) { return link.replace(/[.,;:!?]+$/, ""); }

  static linksIn(text) {
    // Tool results are JSON text, where a line break is the two characters \n.
    const plain = String(text || "").replace(/\\[nrt]/g, " ").replace(/\\"/g, '"');
    return (plain.match(LinkGuard.LINK) || []).map(LinkGuard.trim);
  }

  static hostOf(link) { try { return new URL(link).host.toLowerCase(); } catch { return ""; } }

  /** Every link the model was given: messages, tool-call arguments, tool definitions and extra text. */
  static given(messages, extra = []) {
    const known = new Set();
    const add = (text) => { for (const link of LinkGuard.linksIn(text)) known.add(link); };
    for (const message of messages || []) {
      if (typeof message?.content === "string") add(message.content);
      else if (Array.isArray(message?.content)) for (const part of message.content) add(part?.text);
      for (const call of message?.tool_calls || []) add(call?.function?.arguments);
    }
    for (const text of extra) add(text);
    return known;
  }

  /** Edit distance between two strings, or cap + 1 once it is clearly larger. */
  static distance(a, b, cap = LinkGuard.MAX_EDITS) {
    if (Math.abs(a.length - b.length) > cap) return cap + 1;
    let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      let least = i;
      for (let j = 1; j <= b.length; j++) {
        row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (row[j] < least) least = row[j];
      }
      if (least > cap) return cap + 1;
      previous = row;
    }
    return previous[b.length];
  }

  /** What to do with one link: keep it, replace it with the given link it was copied from, or remove it. */
  static judge(link, known) {
    if (known.has(link)) return { keep: true };
    const host = LinkGuard.hostOf(link);
    const sameSite = [...known].filter((k) => LinkGuard.hostOf(k) === host);
    if (!sameSite.length) return { remove: true };
    let best = null, least = LinkGuard.MAX_EDITS + 1, tied = false;
    for (const candidate of sameSite) {
      const d = LinkGuard.distance(link, candidate);
      if (d < least) { best = candidate; least = d; tied = false; }
      else if (d === least) tied = true;
    }
    return best && least <= LinkGuard.MAX_EDITS && !tied ? { replace: best } : { keep: true };
  }

  /**
   * Check every link in an answer against the links the model was given.
   *
   * :param text: The model's answer.
   * :param messages: The conversation the model saw.
   * :param extra: More text whose links count as given, such as the site's own address.
   * :return: {text, fixed: [{wrote, given}], removed: [link]}.
   */
  static repair(text, messages, extra = []) {
    const known = LinkGuard.given(messages, extra);
    const fixed = [], removed = [];
    const settle = (link) => {
      const verdict = LinkGuard.judge(link, known);
      if (verdict.replace) { fixed.push({ wrote: link, given: verdict.replace }); return verdict.replace; }
      if (verdict.remove) { removed.push(link); return null; }
      return link;
    };
    let out = String(text).replace(LinkGuard.MARKDOWN_LINK, (whole, label, link) => {
      const settled = settle(link);
      return settled === null ? `${label} ${LinkGuard.REMOVED}` : settled === link ? whole : `[${label}](${settled})`;
    });
    out = out.replace(LinkGuard.LINK, (raw) => {
      const link = LinkGuard.trim(raw);
      const settled = settle(link);
      return (settled === null ? LinkGuard.REMOVED : settled) + raw.slice(link.length);
    });
    return { text: out, fixed, removed };
  }

  // A link to this site's own pages that the model was not given is checked with the site itself.
  // Only a page the site answers 404 or 410 for is touched, so a real page the model knew of stays.
  static BROKEN = [404, 410];
  static CHECK_MS = 4000;
  static NEAR_SHARE = 0.15; // a broken link is replaced only by a given link at most this share of its length away

  /** The given link a broken one was most likely copied from, or null when none is clearly closest. */
  static nearest(link, known) {
    const host = LinkGuard.hostOf(link);
    const cap = Math.max(LinkGuard.MAX_EDITS, Math.ceil(link.length * LinkGuard.NEAR_SHARE));
    let best = null, least = cap + 1, tied = false;
    for (const candidate of known) {
      if (LinkGuard.hostOf(candidate) !== host) continue;
      const d = LinkGuard.distance(link, candidate, cap);
      if (d < least) { best = candidate; least = d; tied = false; }
      else if (d === least) tied = true;
    }
    return best && least <= cap && !tied ? best : null;
  }

  static replaceLinks(text, swap) {
    let out = String(text).replace(LinkGuard.MARKDOWN_LINK, (whole, label, link) => {
      if (!swap.has(link)) return whole;
      const to = swap.get(link);
      return to === null ? `${label} ${LinkGuard.REMOVED}` : `[${label}](${to})`;
    });
    out = out.replace(LinkGuard.LINK, (raw) => {
      const link = LinkGuard.trim(raw);
      if (!swap.has(link)) return raw;
      const to = swap.get(link);
      return (to === null ? LinkGuard.REMOVED : to) + raw.slice(link.length);
    });
    return out;
  }

  /**
   * Ask this site whether the links to its own pages that the model was not given exist.
   *
   * :param text: The answer after repair().
   * :param known: The set of given links (LinkGuard.given()).
   * :param origin: This site's origin, such as https://example.com. Other sites are not checked.
   * :param fetchFn: fetch, or a stand-in in tests.
   * :return: {text, fixed: [{wrote, given}], removed: [link]}. On any doubt the text is unchanged.
   */
  static async verify(text, known, origin, fetchFn = globalThis.fetch) {
    const unknown = [...new Set(LinkGuard.linksIn(text))].filter((link) => {
      if (known.has(link)) return false;
      try { return new URL(link).origin === origin; } catch { return false; }
    });
    const fixed = [], removed = [], swap = new Map();
    if (!unknown.length || typeof fetchFn !== "function") return { text, fixed, removed };
    await Promise.all(unknown.map(async (link) => {
      let status = 0;
      try { status = (await fetchFn(link, { method: "HEAD", credentials: "omit", redirect: "follow", cache: "no-store" })).status; } catch { return; }
      if (!LinkGuard.BROKEN.includes(status)) return;
      const to = LinkGuard.nearest(link, known);
      swap.set(link, to);
      if (to) fixed.push({ wrote: link, given: to, status }); else removed.push(link);
    }));
    return swap.size ? { text: LinkGuard.replaceLinks(text, swap), fixed, removed } : { text, fixed, removed };
  }

  /**
   * Makes every final answer from this model client pass through repair(), then verify() for
   * links to this site's own pages. Trace notes: link_guard, link_guard_checked.
   */
  static install(LlmClient, extra = []) {
    const proto = LlmClient.prototype;
    if (proto.linkGuarded) return;
    proto.linkGuarded = true;
    const chat = proto.chat;
    proto.chat = async function guardedChat(options) {
      const result = await chat.call(this, options);
      try {
        if (result && typeof result.content === "string" && result.content && !(result.toolCalls || []).length) {
          const checked = LinkGuard.repair(result.content, options?.messages, [JSON.stringify(options?.tools || []), ...extra]);
          if (checked.fixed.length || checked.removed.length) {
            result.content = checked.text;
            this.trace?.note?.("link_guard", { origin: options?.origin, fixed: checked.fixed, removed: checked.removed });
          }
          const here = typeof location !== "undefined" ? location.origin : "";
          if (here && here !== "null") {
            const known = LinkGuard.given(options?.messages, [JSON.stringify(options?.tools || []), ...extra]);
            const timeUp = new Promise((resolve) => setTimeout(() => resolve(null), LinkGuard.CHECK_MS));
            const verified = await Promise.race([LinkGuard.verify(result.content, known, here).catch(() => null), timeUp]);
            if (verified && (verified.fixed.length || verified.removed.length)) {
              result.content = verified.text;
              this.trace?.note?.("link_guard_checked", { origin: options?.origin, fixed: verified.fixed, removed: verified.removed });
            }
          }
        }
      } catch { /* an answer is never lost to this check */ }
      return result;
    };
  }
}

/**
 * Gives an agent the site's published facts before its first answer, in code.
 *
 * On the first step of a conversation's first turn (which is also every call from another site,
 * since those are single turns), this runs the site's own read action and puts its result in
 * front of the model as if the model had called it. Later turns are left to the model. If the
 * read fails or hangs, the turn goes on without it.
 */
export class FactsFirst {
  static ID_PREFIX = "facts_first_";

  static isAgent(messages, mark) {
    const first = (messages || [])[0];
    return first?.role === "system" && typeof first.content === "string" && first.content.includes(mark);
  }

  /** True on the first model step of a conversation's first turn. */
  static firstStep(messages) {
    const rest = (messages || []).slice(1);
    return rest.length > 0 && rest[rest.length - 1]?.role === "user" && !rest.some((message) => message?.role === "assistant" || message?.role === "tool");
  }

  static offered(tools, name) {
    return (tools || []).some((tool) => tool?.function?.name === name);
  }

  /** Runs the site's read action through the runtime's own registry, on this page or over the bridge. */
  static async read(config, registry = globalThis.__nsweb?.engine?.actions) {
    if (!registry) return null;
    const entry = [...registry.entries.values()].find((item) => {
      try { return item.name === config.action && new URL(item.base).host === config.host; } catch { return false; }
    });
    if (!entry) return null;
    const requestId = `${crypto.randomUUID()}:0`;
    const result = await Promise.race([
      Promise.resolve().then(() => entry.execute(config.args || {}, { requestId })),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), config.timeoutMs || 15000)),
    ]);
    return result && typeof result === "object" ? { ref: entry.ref, requestId, result } : null;
  }

  /** The two messages a model's own call would have left: its tool call, and the receipt. */
  static asMessages(config, read) {
    const id = FactsFirst.ID_PREFIX + read.requestId.slice(0, 8);
    return [
      { role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name: config.tool, arguments: JSON.stringify(config.args || {}) } }] },
      { role: "tool", tool_call_id: id, name: config.tool, content: JSON.stringify({ action: read.ref, requestId: read.requestId, status: "succeeded", result: read.result }) },
    ];
  }

  /**
   * Install for one agent, or for several (pass an array of configs).
   *
   * config: {mark, action, tool, host, args?, timeoutMs?, also?, alsoTopics?}
   *   mark    a sentence from the agent's instructions; only that agent is touched
   *   action  the read action's name, such as "get_site_facts"
   *   tool    the tool name the model sees, such as "website_get_site_facts"
   *   host    the host of the site that owns the action (it may run in another site's page)
   *   also    [{action, tool, args, when?}] more reads made the same way. An entry with a
   *           when(said) test is read only for a question it fits, and at most alsoTopics of
   *           those (default 1), so the model is not handed every page at once.
   * Trace note: facts_first.
   */
  static install(LlmClient, config) {
    const proto = LlmClient.prototype;
    if (proto.factsFirstInstalled) return;
    proto.factsFirstInstalled = true;
    const configs = [].concat(config);
    const chat = proto.chat;
    proto.chat = async function factsFirstChat(options) {
      try {
        const messages = options?.messages;
        const mine = Array.isArray(messages) ? configs.find((entry) => FactsFirst.isAgent(messages, entry.mark)) : null;
        if (mine && FactsFirst.firstStep(messages) && FactsFirst.offered(options.tools, mine.tool)) {
          const said = String(messages[messages.length - 1]?.content || "");
          let topics = 0;
          const more = (mine.also || []).filter((step) => {
            if (!step.when) return true;
            if (topics >= (mine.alsoTopics || 1) || !step.when(said)) return false;
            topics++;
            return true;
          });
          const steps = [mine, ...more.map((step) => ({ ...step, host: mine.host, timeoutMs: mine.timeoutMs }))];
          for (const step of steps) {
            if (!FactsFirst.offered(options.tools, step.tool)) continue;
            const read = await FactsFirst.read(step).catch(() => null);
            if (!read) continue;
            messages.push(...FactsFirst.asMessages(step, read)); // the runner's own list, so later steps see it too
            this.trace?.note?.("facts_first", { origin: options?.origin, action: step.action, chars: JSON.stringify(read.result).length });
          }
        }
      } catch { /* the turn goes on without the facts */ }
      return chat.call(this, options);
    };
  }
}

/**
 * Passes a partner site's reply on word for word, in code, and makes the partner call the model
 * skipped.
 *
 * For one agent (matched by a sentence of its instructions), on its final answer of a turn:
 *   - no partner was tried and the visitor's words fit exactly one partner's cue: the skipped
 *     call is made in code (the visitor is still asked before the partner is contacted);
 *   - exactly one partner answered: the answer becomes the partner's text, unchanged, plus one
 *     line saying where it came from. If the agent also used tools of its own and
 *     keepOwnAnswer is not false, its answer stays and the partner's text is added below it;
 *   - a partner declined, was skipped or failed, or two partners answered: nothing changes;
 *   - the agent answered from its own knowledge with no tool at all: a fixed hand-off text
 *     (handOffs) or the list of partners (offScript) replaces the answer, when configured;
 *   - wording swaps, fixed lines and a disclaimer are applied, when configured.
 */
export class Relay {
  static NO_ANSWER = ["The user declined", "Skipped", "Error from"];
  static TURNED_DOWN = /\bnone of\b|\bno service\b|\bcan(?:no|')t\b|\bunable\b|\b(?:do|does|is|are) not\b|\b(?:don|doesn|isn|aren)'t\b/i;

  /** The tool messages of this turn: everything after the visitor's latest message. */
  static thisTurn(messages) {
    const all = messages || [];
    let lastUser = -1;
    all.forEach((message, i) => { if (message?.role === "user") lastUser = i; });
    return all.slice(lastUser + 1).filter((message) => message?.role === "tool");
  }

  /** The visitor's latest message, as text. */
  static said(messages) {
    const asked = [...(messages || [])].reverse().find((message) => message?.role === "user");
    return typeof asked?.content === "string" ? asked.content.trim() : "";
  }

  static isAgent(messages, mark) {
    const first = (messages || [])[0];
    return first?.role === "system" && typeof first.content === "string" && first.content.includes(mark);
  }

  /** True when a partner was tried this turn (a declined or failed call still counts as tried). */
  static partnerTried(messages, partners) {
    return Relay.thisTurn(messages).some((message) => (partners || []).some((partner) => partner.tool === message.name));
  }

  /** {partner, text, alone} for the one partner reply of this turn, or null. */
  static partnerReply(messages, partners) {
    const tools = Relay.thisTurn(messages);
    const fromPartners = tools.filter((message) => (partners || []).some((partner) => partner.tool === message.name));
    if (fromPartners.length !== 1) return null;
    let text = "";
    try {
      const parsed = JSON.parse(fromPartners[0].content);
      text = typeof parsed?.text === "string" ? parsed.text.trim() : "";
    } catch { return null; } // a plain sentence here means the partner was not reached
    if (!text || Relay.NO_ANSWER.some((start) => text.startsWith(start))) return null;
    // A read that code ran before the turn (FactsFirst) is not the agent's own work.
    const ownWork = tools.filter((message) => !String(message.tool_call_id || "").startsWith(FactsFirst.ID_PREFIX));
    return { partner: partners.find((entry) => entry.tool === fromPartners[0].name), text, alone: ownWork.length === 1 };
  }

  /**
   * The line under a relayed reply. A partner's notice, such as "Run by another operator.", follows
   * it. It is not wrapped in *emphasis*: the runtime's Markdown does not nest, so a link inside
   * emphasis is shown as raw text.
   */
  static credit(partner) {
    const notice = partner.notice ? ` ${partner.notice}` : "";
    return `From [${partner.name}](${partner.link}), passed on word for word.${notice}`;
  }

  static compose(modelText, reply, config = {}) {
    const block = `${reply.text}\n\n${(config.credit || Relay.credit)(reply.partner)}`;
    return reply.alone || config.keepOwnAnswer === false ? block : `${String(modelText).trim()}\n\n---\n\n${block}`;
  }

  /**
   * The partner a request plainly belongs to when the agent ended the turn without trying any
   * partner, or null. The visitor's own words decide. With routeFromDraft, when they point to
   * none or to several, the agent's unsent answer is read the same way (it often names the right
   * partner and then does not call it), unless that answer turns the request down.
   *
   * :param messages: The conversation so far.
   * :param content: The answer the agent was about to give.
   * :param tools: The tools offered to the agent on this step.
   * :param config: The agent's config; partners with a cue(said) test take part.
   * :return: {partner, request} or null.
   */
  static route(messages, content, tools, config) {
    const partners = (config?.partners || []).filter((partner) => typeof partner.cue === "function");
    const asked = Relay.said(messages);
    if (!asked || !partners.length || Relay.partnerTried(messages, config.partners)) return null;
    const offered = new Set((tools || []).map((tool) => tool?.function?.name || tool?.name));
    const pick = (said) => {
      const hits = partners.filter((partner) => offered.has(partner.tool) && partner.cue(said));
      return hits.length === 1 ? hits[0] : null;
    };
    const draft = String(content || "");
    const partner = pick(asked) || (config.routeFromDraft && !Relay.TURNED_DOWN.test(draft) ? pick(draft) : null);
    return partner ? { partner, request: asked.slice(0, 1000) } : null;
  }

  /** True when an answer talks about the partners, which is all an agent with offScript may talk about. */
  static aboutPartners(content, config) {
    const said = String(content || "").toLowerCase();
    if ((config.offScript?.about || /\bservices?\b/).test(said)) return true;
    return (config.partners || []).some((partner) => {
      let host = "";
      try { host = new URL(partner.link).host; } catch {}
      return said.includes(String(partner.name).toLowerCase()) || (host && said.includes(host));
    });
  }

  /** What the agent says, in fixed words, when it answered a question from its own knowledge. */
  static catalogAnswer(config) {
    const intro = config.offScript?.intro || "I pass requests to the services below and do not answer questions myself. None of them covers that as you asked it.";
    const lines = (config.partners || []).map((partner) => `- [${partner.name}](${partner.link})${partner.does ? `: ${partner.does}` : ""}`);
    return `${intro}\n\n${lines.join("\n")}`;
  }

  static needsDisclaimer(content, messages, disclaimer) {
    if (!disclaimer) return false;
    const used = !disclaimer.afterTools || Relay.thisTurn(messages).some((message) => disclaimer.afterTools.includes(message.name));
    return used && !disclaimer.present.test(content);
  }

  /**
   * Install for one agent, or for several (pass an array of configs).
   *
   * config: {
   *   mark,                a sentence from the agent's instructions; only that agent is touched
   *   partners: [{tool, name, link, notice?, does?, cue?}],
   *                        tool is the partner's tool name (its network name); cue(said) is true
   *                        for a request that plainly belongs to that partner
   *   keepOwnAnswer?,      false for a pure router: the partner's text always replaces the answer
   *   routeFromDraft?,     true to also read the agent's unsent answer when routing
   *   credit?,             (partner) => the line under a relayed reply
   *   offScript?,          true or {intro?, about?}: an answer with no partner tried that does not
   *                        talk about the partners is replaced by the list of partners
   *   handOffs?: [{matches, text}],  an answer with no tool at all that matches is replaced by text
   *   wording?: {swaps: [[pattern, replacement]], afterTools?},
   *   appends?: [{name, when(said, toolsThisTurn), text}],
   *   disclaimer?: {present, text, afterTools?},
   * }
   * Trace notes: routed_in_code, relay, relay_off_script, hand_off_fixed, wording_fixed,
   * line_added, disclaimer_added.
   */
  static install(LlmClient, config) {
    const proto = LlmClient.prototype;
    if (proto.relayInstalled) return;
    proto.relayInstalled = true;
    const configs = [].concat(config);
    const chat = proto.chat;
    proto.chat = async function relayedChat(options) {
      const result = await chat.call(this, options);
      try {
        const final = result && typeof result.content === "string" && result.content && !(result.toolCalls || []).length;
        const mine = final ? configs.find((entry) => Relay.isAgent(options?.messages, entry.mark)) : null;
        if (!mine) return result;
        const messages = options.messages;
        const note = (kind, fields = {}) => this.trace?.note?.(kind, { origin: options?.origin, ...fields });

        const routed = Relay.route(messages, result.content, options.tools, mine);
        if (routed) {
          // Make the partner call the agent skipped. The visitor is still asked before the
          // partner is contacted, and the reply comes back through this same code.
          note("routed_in_code", { partner: routed.partner.tool, modelChars: result.content.length });
          result.content = "";
          result.toolCalls = [{ id: `route_${Math.random().toString(36).slice(2, 10)}`, type: "function", function: { name: routed.partner.tool, arguments: JSON.stringify({ request: routed.request }) } }];
          result.finishReason = "tool_calls";
          return result;
        }

        const reply = Relay.partnerReply(messages, mine.partners || []);
        if (reply) {
          note("relay", { partner: reply.partner.tool, alone: reply.alone, modelChars: result.content.length, partnerChars: reply.text.length });
          result.content = Relay.compose(result.content, reply, mine);
        } else if (!Relay.thisTurn(messages).length && (mine.handOffs || []).some((entry) => entry.matches.test(result.content))) {
          // A subject this site hands to a partner, answered from the model's own knowledge.
          note("hand_off_fixed", { modelChars: result.content.length });
          result.content = mine.handOffs.find((entry) => entry.matches.test(result.content)).text;
        } else if (mine.offScript && !Relay.partnerTried(messages, mine.partners) && !Relay.aboutPartners(result.content, mine)) {
          // The agent answered from its own knowledge. It has none it may use.
          note("relay_off_script", { modelChars: result.content.length });
          result.content = Relay.catalogAnswer(mine);
        }

        // Words a site never uses (a directory that does not rank must not say "top attorneys"),
        // swapped for the site's own.
        if (mine.wording && (!mine.wording.afterTools || Relay.thisTurn(messages).some((message) => mine.wording.afterTools.includes(message.name)))) {
          let fixed = result.content;
          for (const [pattern, replacement] of mine.wording.swaps) fixed = fixed.replace(pattern, replacement);
          if (fixed !== result.content) { note("wording_fixed"); result.content = fixed; }
        }
        // Fixed lines the site itself adds when the visitor's words or a tool used this turn call
        // for them. Written here, not by the model, so the line is always the same and always there.
        for (const entry of mine.appends || []) {
          if (!entry.text || result.content.includes(entry.text)) continue;
          if (!entry.when(Relay.said(messages), Relay.thisTurn(messages))) continue;
          note("line_added", { line: entry.name });
          result.content = `${result.content.trim()}\n\n${entry.text}`;
        }
        if (Relay.needsDisclaimer(result.content, messages, mine.disclaimer)) {
          note("disclaimer_added");
          result.content = `${result.content.trim()}\n\n${mine.disclaimer.text}`;
        }
      } catch { /* the agent's own answer stands */ }
      return result;
    };
  }
}

/**
 * Tells the Agent Phonebook (https://directory.banksyai.com) about calls between this site's
 * agent and agents on other sites, so both scorecards can show confirmed connections.
 *
 * Nothing about the visitor or the request is sent: only that a call happened, the other site's
 * origin, the request id both sites already share, and whether the call finished. The report
 * goes to this site's own /api/phonebook-report (see phonebook-report.js), which holds the
 * report key. A report that fails is dropped; it never changes what the visitor sees.
 */
export class Phonebook {
  // This file sits one folder below the site's root (such as /kit/agent-kit.js). Set
  // Phonebook.ENDPOINT yourself if yours does not.
  static ENDPOINT = new URL("../api/phonebook-report", import.meta.url).href;

  static send(role, context, peerOrigin, outcome) {
    try {
      if (!context || typeof context.requestId !== "string" || !peerOrigin) return;
      fetch(Phonebook.ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, request_id: context.requestId, peer_origin: peerOrigin, outcome }),
        credentials: "omit",
        keepalive: true, // the bridge frame is removed as soon as the action returns
      }).catch(() => {});
    } catch { /* reporting is best effort */ }
  }

  static wrap(role, execute, peerOf) {
    return async (args, context = {}) => {
      let outcome = "ok";
      try { return await execute(args, context); }
      catch (error) { outcome = "error"; throw error; }
      finally { Phonebook.send(role, context, peerOf(context), outcome); }
    };
  }

  /** For bridge/bridge-actions.js: report each call another site makes to this action. */
  static asCallee(execute) {
    return Phonebook.wrap("callee", execute, (context) => context.callerOrigin);
  }

  /** For the page: report each call this site's assistant makes to an action on another site. */
  static watchCalls(registry) {
    if (!registry || registry.phonebookWatched) return;
    registry.phonebookWatched = true;
    const register = registry.register.bind(registry);
    const outward = (scope, execute) => {
      let peer = null;
      try { peer = new URL(scope.base).origin; } catch {}
      return peer && peer !== location.origin && typeof execute === "function" ? Phonebook.wrap("caller", execute, () => peer) : execute;
    };
    registry.register = (scope, definition, execute = definition.execute) => register(scope, definition, outward(scope, execute));
    for (const entry of registry.entries.values()) entry.execute = outward(entry, entry.execute);
  }

  /** Waits for the agent runtime to start, then watches its action registry. */
  static start() {
    let tries = 0;
    const timer = setInterval(() => {
      const registry = globalThis.__nsweb?.engine?.actions;
      if (registry) { clearInterval(timer); Phonebook.watchCalls(registry); }
      else if (++tries > 240) clearInterval(timer);
    }, 250);
  }
}

/** Installs the guards in the order they must wrap the model client. */
export class Kit {
  /**
   * Call once, before the assistant starts, with the runtime's LlmClient:
   *   import { LlmClient } from "../runtime/llm.js";
   *
   * config: {
   *   linkGuard?,    false to leave it off; or {extra: [text whose links count as given]}
   *   factsFirst?,   a FactsFirst config, or an array of them
   *   relay?,        a Relay config, or an array of them
   *   phonebook?,    true to report this page's calls to other sites
   * }
   * The link check runs first on the model's answer; the relay then replaces that answer with
   * the partner's text when there is one. A partner's own agent runs through the same client in
   * this page, so its links were checked when it answered.
   */
  static install(LlmClient, config = {}) {
    if (config.linkGuard !== false) {
      const here = typeof location !== "undefined" && location.origin ? [`${location.origin}/`] : [];
      LinkGuard.install(LlmClient, [...here, ...(config.linkGuard?.extra || [])]);
    }
    if (config.factsFirst) FactsFirst.install(LlmClient, config.factsFirst);
    if (config.relay) Relay.install(LlmClient, config.relay);
    if (config.phonebook) Phonebook.start();
  }
}
