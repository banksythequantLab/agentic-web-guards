// Runs the starter's demo in a real browser and checks that each guard fires, and that with
// ?kit=off the scripted model's mistakes reach the visitor. This is the check behind the
// README's "checked in a browser" lines.
//
// Needs: npm run setup, then Playwright and Chrome:  npm install --no-save playwright
//   node tests/e2e/demo.e2e.mjs            (set CHROME_PATH to use a specific Chrome)

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const demo = spawn(process.execPath, [path.join(root, "scripts", "demo.mjs")], { stdio: "ignore" });
const BASE = "http://127.0.0.1:8080/";
const GUARD_NOTES = ["facts_first", "link_guard", "routed_in_code", "relay", "disclaimer_added"];
let browser;

async function ask(url, question, consent = "allow") {
  const context = await browser.newContext();
  const page = await context.newPage();
  const posts = [];
  page.on("request", (request) => { if (request.method() === "POST") posts.push(request.url()); });
  await page.goto(url);
  await page.waitForFunction(() => /connected/.test(document.querySelector("#assistant-status")?.textContent || ""), null, { timeout: 20000 });
  const before = await page.locator("#ns-msgs .ns-msg.bot").count();
  await page.fill("#ns-input", question);
  await page.click("#ns-send");
  const card = await page.waitForSelector(`.ns-consent-actions button[data-d="${consent}"]`, { timeout: 5000 }).catch(() => null);
  if (card) await card.click();
  await page.waitForTimeout(1500);
  await page.waitForFunction(() => ![...window.__nsweb.trace.spans.values()].some((span) => span.status === "running"), null, { timeout: 30000 });
  await page.waitForTimeout(500);
  const answer = (await page.$$eval("#ns-msgs .ns-msg.bot", (all) => all.map((el) => el.innerText))).slice(before).at(-1);
  const links = await page.$$eval("#ns-msgs .ns-msg.bot:last-child a", (all) => all.map((a) => a.href));
  const notes = await page.evaluate((kinds) => window.__nsweb.trace.events.filter((event) => event.phase === "note" && kinds.includes(event.kind)).map((event) => event.kind), GUARD_NOTES);
  await context.close();
  return { answer, links, notes, asked: !!card, posts };
}

let passed = 0;
const check = async (name, run) => { await run(); passed++; console.log(`ok   ${name}`); };

try {
  await new Promise((resolve) => setTimeout(resolve, 1500));
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }), args: ["--no-sandbox", "--no-proxy-server"] });

  await check("facts-first and link guard: the gift card link is the site's own", async () => {
    const r = await ask(BASE, "Do you sell gift cards?");
    assert.ok(r.answer.includes("https://example.com/harbor-books/gift-card/GC7f3Qx9LmP2a"));
    assert.ok(r.answer.endsWith("I am an AI assistant. Check anything important with the shop."));
    assert.deepEqual(r.notes, ["facts_first", "link_guard", "disclaimer_added"]);
  });
  await check("guards off: the model's made-up link reaches the visitor", async () => {
    const r = await ask(`${BASE}?kit=off`, "Do you sell gift cards?");
    assert.ok(r.answer.includes("harborbooks-giftcards.example.net")); assert.deepEqual(r.notes, []);
  });
  await check("facts-first: the opening hours come from the site's facts", async () => {
    const r = await ask(BASE, "Are you open on Monday?");
    assert.ok(r.answer.includes("Closed on Mondays.")); assert.deepEqual(r.notes, ["facts_first", "disclaimer_added"]);
  });
  await check("guards off: the model's from-memory hours reach the visitor", async () => {
    const r = await ask(`${BASE}?kit=off`, "Are you open on Monday?");
    assert.ok(r.answer.includes("every day"));
  });
  await check("routing in code and relay: the skipped partner call is made and its reply shown word for word", async () => {
    const r = await ask(BASE, "Can someone fix a puncture on my bike?");
    assert.ok(r.asked, "the visitor is asked before the partner is contacted");
    for (const piece of ["Puncture repair", "$12", "Brake service", "$25", "Full service", "$60", "Monday to Saturday, 8:00 to 17:00.", "https://example.com/pier-cycle/book/PC4m8Tz1QwE7k", "passed on word for word. Run by another operator."]) assert.ok(r.answer.includes(piece), piece);
    assert.ok(!r.answer.includes("best repair shop"));
    assert.ok(r.links.includes("http://localhost:8081/"), "the credit line's link is a real link");
    assert.deepEqual(r.notes, ["facts_first", "routed_in_code", "relay", "disclaimer_added"]);
    assert.ok(r.posts.some((url) => url.endsWith("/api/phonebook-report")), "the call to the other site is reported");
  });
  await check("guards off: the partner is never called", async () => {
    const r = await ask(`${BASE}?kit=off`, "Can someone fix a puncture on my bike?");
    assert.ok(!r.asked); assert.ok(r.answer.includes("I will pass your request")); assert.ok(!r.answer.includes("$12"));
  });
  await check("a declined partner call is not relayed and not routed twice", async () => {
    const r = await ask(BASE, "Can someone fix a puncture on my bike?", "decline");
    assert.ok(r.asked); assert.ok(!r.answer.includes("$12"));
    assert.deepEqual(r.notes, ["facts_first", "routed_in_code", "disclaimer_added"]);
  });
  console.log(`${passed} passed`);
} catch (error) {
  console.error(`FAIL after ${passed} passed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  demo.kill();
}
