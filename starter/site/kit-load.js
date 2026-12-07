// Turns the guards on for this page. Loaded by index.html before site.js, so it runs before the
// assistant starts. This is the file to edit: everything the kit does on this site is set here.
import { LlmClient } from "./runtime/llm.js";
import { Kit } from "./kit/agent-kit.js";

// A sentence from the front agent's instructions in harbor_books.hocon. Only that agent is touched;
// a partner's agents, which also run in this page, are left alone.
const MARK = "You are the assistant on the Harbor Books website";

// Open the page with ?kit=off to see the same model without the guards.
const off = new URLSearchParams(location.search).get("kit") === "off";

if (!off) {
  Kit.install(LlmClient, {
    // Facts-first: run the site's read action in code before the first answer.
    factsFirst: {
      mark: MARK,
      action: "get_site_facts",
      tool: "website_get_site_facts",
      host: location.host,
    },
    relay: {
      mark: MARK,
      // Word-for-word relay: each partner this site calls. "tool" is the partner's network name.
      // Routing in code: "cue" is true for a request that plainly belongs to that partner.
      partners: [
        {
          tool: "pier_cycle",
          name: "Pier Cycle Repair",
          link: "http://localhost:8081/",
          notice: "Run by another operator. This site did not write or check it.",
          cue: (said) => /\b(bikes?|bicycles?|cycles?|punctures?|flat tyres?|flat tires?|brakes?)\b/i.test(said),
        },
      ],
      // Added in code after an answer drawn from the site's facts when the model left it out.
      disclaimer: {
        afterTools: ["website_get_site_facts"],
        present: /AI assistant/i,
        text: "*I am an AI assistant. Check anything important with the shop.*",
      },
    },
    // Agent Phonebook reporter: reports this page's calls to other sites. It needs
    // functions/api/phonebook-report.js on a host that runs it; without one, reports are dropped.
    phonebook: true,
    // The link guard is on unless you set linkGuard: false.
  });
}

const badge = document.querySelector("#kit-state");
if (badge) badge.textContent = off ? "Guards OFF (?kit=off): this is the model alone." : "Guards ON. Add ?kit=off to the address to compare.";
