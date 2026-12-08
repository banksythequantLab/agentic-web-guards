# agentic-web-guards

Five small guards for an agentic website, in one JavaScript file with no dependencies.

A site's assistant is told to copy a partner's reply exactly, to read the site's facts before it answers, to call the right partner, and to keep links intact. Small models skip each of those some of the time. This kit does those four jobs in code, around the model, so the result no longer depends on the model doing them. A fifth part reports calls between agent sites to the [Agent Phonebook](https://directory.banksyai.com).

It is built for sites made with the `agentify-website` skill of the [Open Agentic Web Challenge](https://github.com/cognizant-ai-labs/agentic-web). It edits no runtime file.

| Guard | What the model did on live sites | What the code does |
|---|---|---|
| **Link guard** | Retyped 2 of 7 checkout links with a wrong last character in 1 of 6 runs; wrote a guide link with an extra `sdny-` (a 404) | A link one or two characters away from exactly one link the model was given is replaced by it. A link to a site the model was never given is removed. A link to the site's own pages that the model was not given is checked with the site: a 404 is replaced by the closest given link, or removed. |
| **Facts-first** | Answered about the firm without reading the site's facts in 1 of 3 calls from another site | Runs the site's read action before the first answer and hands the model the result, as if it had called the tool. |
| **Word-for-word relay** | Rewrote a partner's answers (1 to 5 of about 10 sentences kept) and dropped all 3 source links in 1 of 5 runs | When exactly one partner answered, the answer becomes the partner's text, unchanged, plus one line saying where it came from. |
| **Routing in code** | Ended the turn without calling the partner on 3 of 3 questions that belonged to it | When the visitor's words fit exactly one partner, the skipped call is made. The visitor is still asked before the partner is contacted. |
| **Phonebook reporter** | (not a model fault) | Reports that a call between two sites happened, so both scorecards in the Agent Phonebook can show a confirmed connection. Sends nothing about the visitor or the request. |

The numbers are from small samples on the author's sites (see "What was checked").

## Try it in ten minutes

You need Node.js 22 or newer and git. The demo uses ports 8080, 8081 and 8790 on your own computer.

```shell
git clone https://github.com/banksythequantLab/agentic-web-guards
cd agentic-web-guards
npm run setup
npm run demo
```

`npm run setup` fetches the challenge's browser runtime at the commit this kit was tested with and builds two example sites. `npm run demo` serves them, with a scripted stand-in for a model.

Open <http://127.0.0.1:8080/> and ask the three questions on the page. Then open <http://127.0.0.1:8080/?kit=off> and ask them again.

The stand-in (`scripts/demo-model.mjs`) is not a language model. It is a script that makes, on purpose, the four mistakes in the table. With the guards on, each one is caught. With `?kit=off`, each one reaches the visitor. No key is needed and nothing leaves your computer.

| Ask | Guards off | Guards on |
|---|---|---|
| Do you sell gift cards? | A made-up link | The site's own link, repaired, and the disclaimer |
| Are you open on Monday? | "Open every day", from memory | "Closed on Mondays", from the site's facts |
| Can someone fix a puncture on my bike? | "I will pass your request" and no call | A card asks you first. Then the partner's price list, word for word, with its link. |

## Add it to your own site

Your site is already agentified with the skill, so it has `runtime/`, `site.js` and `agent-manifest.json`.

1. Copy `kit/agent-kit.js` to `<your site>/kit/agent-kit.js`.
2. Copy `starter/site/kit-load.js` to `<your site>/kit-load.js` and edit it (below).
3. In your page, load it before `site.js`:

```html
<script type="module" src="kit-load.js"></script>
<script type="module" src="site.js"></script>
```

`kit-load.js` is the only file you edit:

```js
import { LlmClient } from "./runtime/llm.js";
import { Kit } from "./kit/agent-kit.js";

// A sentence from your front agent's instructions. Only that agent is touched.
const MARK = "You are the assistant on the Harbor Books website";

Kit.install(LlmClient, {
  factsFirst: { mark: MARK, action: "get_site_facts", tool: "website_get_site_facts", host: location.host },
  relay: {
    mark: MARK,
    partners: [{
      tool: "pier_cycle",                       // the partner's network name
      name: "Pier Cycle Repair",
      link: "https://partner.example/",
      notice: "Run by another operator. This site did not write or check it.",
      cue: (said) => /\b(bikes?|punctures?)\b/i.test(said),   // routing in code
    }],
  },
  phonebook: true,
});
```

The link guard is on unless you set `linkGuard: false`. Leave out `factsFirst`, `relay` or `phonebook` to leave that part off. To undo everything, remove the script tag.

### Relay options

| Option | What it does |
|---|---|
| `partners[].cue` | A test of the visitor's words. When it is true for exactly one partner and no partner was tried this turn, the call is made in code. Two matches force nothing. |
| `keepOwnAnswer: false` | For a pure router. The partner's text always replaces the answer. By default, when the assistant also used its own tools, its answer stays and the partner's text is added below it. |
| `routeFromDraft: true` | Also reads the answer the model was about to give when routing, unless that answer turns the request down. |
| `offScript: true` | For a pure router. An answer from the model's own knowledge is replaced by the list of partners. |
| `handOffs: [{matches, text}]` | An answer with no tool at all that matches is replaced by your fixed text. |
| `wording: {swaps: [[pattern, replacement]]}` | Words your site never uses, swapped in every answer. |
| `appends: [{name, when, text}]` | A fixed line added when the visitor's words or a tool used this turn call for it. |
| `disclaimer: {present, text, afterTools}` | Added at the end when the answer lacks it. |

`factsFirst` also takes `also: [{action, tool, args, when}]` for more reads, such as one topic page that fits the question. Each class can be used by itself: `LinkGuard.install(LlmClient)`, `FactsFirst.install(LlmClient, config)`, `Relay.install(LlmClient, config)`. The comments in `kit/agent-kit.js` list every option.

Each guard writes a note to the runtime's trace when it acts: `link_guard`, `facts_first`, `relay`, `routed_in_code`, `relay_off_script`, `hand_off_fixed`, `wording_fixed`, `line_added`, `disclaimer_added`. Read them in the browser console with `__nsweb.trace.events.filter((e) => e.phase === "note")`.

### The Phonebook reporter

1. List your site: put `/.well-known/agent-phonebook.json` on your host (the starter has an example) and follow <https://directory.banksyai.com/list>.
2. Pick a long random secret. Put its SHA-256 (hex) in the listing file as `report_key_sha256`.
3. Copy `kit/phonebook-report.js` to `<your site>/functions/api/phonebook-report.js`. It is a Cloudflare Pages Function. Give the Pages project the secret as `PHONEBOOK_REPORT_KEY` (dashboard: Settings, Variables and Secrets; or `npx wrangler pages secret put PHONEBOOK_REPORT_KEY --project-name=<project>`). The secret never goes in a file.
4. Set `phonebook: true` in `kit-load.js`. That reports calls your assistant makes.
5. In `bridge/bridge-actions.js`, wrap each shared action: `execute: Phonebook.asCallee(yourFunction)`. That reports calls other sites make to you.

A connection counts as confirmed only when both sites report the same call. On another host, port the function: it is 60 lines.

## What was checked

| Check | Result | How to run it |
|---|---|---|
| Unit tests | 89 pass | `npm test` |
| The demo in headless Chrome, through the real runtime | 7 pass | `node tests/e2e/demo.e2e.mjs` (needs Playwright and Chrome) |
| Live, with a real model | See below | |

The unit tests use the real failing strings from the live sites. The browser check uses the scripted stand-in, so it shows that each guard fires in the real runtime. It does not show how often a real model needs it.

Live use. These guards run on four sites as separate files: [agents.banksyai.com](https://agents.banksyai.com), [agent.28usc1782.com](https://agent.28usc1782.com), [agent.leatherlawoffice.com](https://agent.leatherlawoffice.com) and [lex.banksyai.com](https://lex.banksyai.com). `kit/agent-kit.js` is those files merged into one.

The merged file with a real model: on December 7, on the live agent.28usc1782.com with `qwen4:35b-a3b`, the kit was loaded in place of the site's own guard files in a test browser (visitors were not affected), with the site's own settings. 4 complete turns: facts-first fired in 4 of 4; the directory's reply was passed on word for word in 2 of 2 hand-offs; the wording swap ("a possible fit") and the voicemail line fired once each; the disclaimer was added when missing. In 1 of the 2 hand-offs the model's own summary was kept above the partner's text (the relay keeps the agent's answer when it counts the agent's own work that turn). One answer carried a broken link to the site's own guide, five characters off: that is why the own-site check above was added. It was then checked inside the live page, not in a further chat turn. Two more turns failed because the model server dropped out for a few seconds, unrelated to the kit.

The separate files on the live sites, with an open-weights model (`qwen3.6:35b-a3b`):

- relay: 7 of 7 partner replies passed on word for word after the fix, in the first sample;
- routing in code: 5 of 5 questions reached the right partner (4 routed in code, 1 by the model);
- facts-first: 8 of 8 calls had the facts in hand;
- link guard: 8 of 8 runs had all 7 links right without it firing; one wrong link, induced on purpose, was restored;
- phonebook: a call between two sites showed as one confirmed connection.

These are samples of 4 to 12 questions, not a benchmark.

## Limits

- The guards run only on pages that load them. A site that runs your network in its own page gets the model's wording.
- The link guard cannot tell whether a correctly copied link is the right one for its sentence. A wrong link equally close to two given links is left alone. The own-site check only looks at the site's own address and adds up to 4 seconds to an answer that has such a link. It needs a site that answers 404 for a missing page: a Cloudflare Pages site with no `404.html` answers 200 for every address, and then the check changes nothing; a link to another site that is wrong but not one or two characters off a given link is removed, not checked.
- The relay acts only when exactly one partner answered. Two partner replies are left to the model.
- Routing in code is as good as your `cue` tests. Write them narrow.
- Facts-first reads on the first turn of a conversation only. Later turns are left to the model.
- The kit wraps `LlmClient.prototype.chat` and reads the runtime's action registry. It was tested at commit `ffae6f2` of the challenge's repository. A later runtime may need changes.
- The reporter's function trusts the `Origin` header, which a script outside a browser can forge. The directory counts different visitors for that reason.
- The credit line is plain text with one link. The runtime's Markdown does not nest, so a link inside `*emphasis*` shows as raw text.
- The browser check ran in Chrome on Linux. On Windows, the unit tests, `npm run setup` and the demo servers were checked, not the page in a browser. Firefox and Safari were not tested.

## What is in this repository

| Path | Use |
|---|---|
| `kit/agent-kit.js` | The module: `LinkGuard`, `FactsFirst`, `Relay`, `Phonebook`, `Kit` |
| `kit/phonebook-report.js` | The Cloudflare Pages Function that holds the report key |
| `starter/site/` | Example site with the kit (Harbor Books, a made-up shop) |
| `starter/partner/` | Example partner site (Pier Cycle Repair, also made up) |
| `scripts/setup.mjs` | Fetches the challenge's runtime and builds the starter |
| `scripts/demo.mjs`, `scripts/demo-model.mjs` | Serves the demo; the scripted stand-in model |
| `tests/` | Unit tests and the browser check |

The challenge's runtime is not in this repository. `npm run setup` fetches it from [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web), where it is under the Apache 2.0 licence.

## Licence

MIT. See [LICENSE](LICENSE). Made by team Banksy Ai for the Open Agentic Web Challenge.
