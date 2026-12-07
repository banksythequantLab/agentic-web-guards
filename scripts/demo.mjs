// Runs the starter's demo: the two example sites and the scripted stand-in model. Stop with Ctrl+C.
//
//   Harbor Books (the site with the kit)    http://127.0.0.1:8080/
//   Pier Cycle Repair (the partner site)    http://localhost:8081/
//   Scripted demo model (not a real model)  http://127.0.0.1:8790/v1
//
// The two sites use different host names on purpose, as the agentify-website skill asks for two
// linked sites on one machine. Run "npm run setup" first.

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DemoModel } from "./demo-model.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pointer = path.join(root, ".upstream-skill");
if (!existsSync(pointer) || !existsSync(path.join(root, "starter", "site", "runtime", "llm.js"))) {
  console.error("Run this first: npm run setup");
  process.exit(1);
}
const server = path.join(readFileSync(pointer, "utf8").trim(), "scripts", "serve_site.mjs");
const serve = (folder, port, openAs) => spawn(process.execPath, [server, path.join(root, folder), "--port", String(port), "--open-as", openAs], { stdio: "inherit" });

const children = [serve("starter/site", 8080, "127.0.0.1"), serve("starter/partner", 8081, "localhost")];
const model = DemoModel.start(8790);
console.log("\nOpen http://127.0.0.1:8080/ and try the three questions on the page.");
console.log("Then open http://127.0.0.1:8080/?kit=off to see the same model without the guards.\n");

const stop = () => { for (const child of children) child.kill(); model.close(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
