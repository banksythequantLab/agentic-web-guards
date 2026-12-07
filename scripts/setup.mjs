// Prepares the starter: fetches the agentify-website skill (the browser runtime, the mount script
// and the build script) from the challenge's repository at the commit this kit was tested with,
// copies the kit into the starter site, and builds both example networks.
//
// Usage:
//   node scripts/setup.mjs                 fetch the tested commit and build
//   node scripts/setup.mjs --ref <commit>  use another commit of cognizant-ai-labs/agentic-web
//   node scripts/setup.mjs --skill <path>  use a copy of skills/agentify-website you already have
//
// It writes only inside this repository. Nothing here is fetched except that one repository.

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

class Setup {
  static ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  static UPSTREAM = "https://github.com/cognizant-ai-labs/agentic-web";
  // The commit of cognizant-ai-labs/agentic-web whose runtime this kit's checks ran against.
  static TESTED = "ffae6f28aeb936b8ed05708c0b88a411736d1f34";
  static SITES = [
    { folder: "starter/site", network: "harbor_books", page: true },
    { folder: "starter/partner", network: "pier_cycle", page: false },
  ];
  static GREETING = "Ask me about Harbor Books: opening hours, gift cards and returns. For bike repairs I ask Pier Cycle Repair and pass on its answer word for word. I am an AI assistant.";

  static option(name) {
    const at = process.argv.indexOf(name);
    return at > -1 ? process.argv[at + 1] : null;
  }

  static git(folder, ...args) {
    return execFileSync("git", args, { cwd: folder, stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
  }

  /** The folder of the agentify-website skill: the one given, or a fresh fetch of one commit. */
  static skillFolder() {
    const given = Setup.option("--skill");
    if (given) {
      const folder = path.resolve(given);
      if (!existsSync(path.join(folder, "runtime", "llm.js"))) throw new Error(`${folder} has no runtime/llm.js. Point --skill at skills/agentify-website.`);
      return folder;
    }
    const ref = Setup.option("--ref") || Setup.TESTED;
    const clone = path.join(Setup.ROOT, ".upstream");
    rmSync(clone, { recursive: true, force: true });
    mkdirSync(clone, { recursive: true });
    Setup.git(clone, "init", "-q");
    Setup.git(clone, "remote", "add", "origin", Setup.UPSTREAM);
    Setup.git(clone, "fetch", "-q", "--depth", "1", "origin", ref);
    Setup.git(clone, "checkout", "-q", "FETCH_HEAD");
    console.log(`Fetched ${Setup.UPSTREAM} at ${Setup.git(clone, "rev-parse", "--short", "HEAD")}${ref === Setup.TESTED ? " (the tested commit)" : " (NOT the tested commit)"}.`);
    return path.join(clone, "skills", "agentify-website");
  }

  /** The skill's mount script, with its placeholders filled in for a site with no irreversible action. */
  static mountScript(template) {
    let text = template
      .replace(/^import \{ App \} from "\.\/script\.js";\r?\n/m, "")
      .replace(/static GREETING = "[^"\n]*";/, `static GREETING = ${JSON.stringify(Setup.GREETING)};`)
      .replace(/static DIALOGS = \{[\s\S]*?\n  \};/, "static DIALOGS = {};")
      // The demo's model is paid for by the site (llm_router.publisher_funded), so no key is needed.
      .replace(/const needsKey = !booted\.engine\.mockLLM(\r?\n)/, "const needsKey = !booted.engine.mockLLM$1        && !booted.engine.publisherFundedLLM$1");
    const code = text.split(/\r?\n/).filter((line) => !line.trim().startsWith("//") && !line.trim().startsWith("*")).join("\n");
    if (/import \{ App \}/.test(text) || /TODO|App\./.test(code) || !text.includes(Setup.GREETING) || !text.includes("publisherFundedLLM")) {
      throw new Error("The skill's templates/site.js has changed and could not be filled in. Run with --ref " + Setup.TESTED + ", or write starter/site/site.js by hand from the template.");
    }
    return text;
  }

  static run() {
    const skill = Setup.skillFolder();
    for (const site of Setup.SITES) {
      const out = path.join(Setup.ROOT, site.folder);
      rmSync(path.join(out, "runtime"), { recursive: true, force: true });
      cpSync(path.join(skill, "runtime"), path.join(out, "runtime"), { recursive: true });
      if (site.page) {
        cpSync(path.join(skill, "templates", "assistant.css"), path.join(out, "assistant.css"));
        writeFileSync(path.join(out, "site.js"), Setup.mountScript(readFileSync(path.join(skill, "templates", "site.js"), "utf8").replace(/\r\n/g, "\n")));
        mkdirSync(path.join(out, "kit"), { recursive: true });
        cpSync(path.join(Setup.ROOT, "kit", "agent-kit.js"), path.join(out, "kit", "agent-kit.js"));
        mkdirSync(path.join(out, "functions", "api"), { recursive: true });
        cpSync(path.join(Setup.ROOT, "kit", "phonebook-report.js"), path.join(out, "functions", "api", "phonebook-report.js"));
      }
      const built = execFileSync(process.execPath, [path.join(skill, "scripts", "build_network.mjs"), path.join(out, `${site.network}.hocon`), "--manifest", path.join(out, "agent-manifest.json")], { stdio: ["ignore", "pipe", "pipe"] }).toString();
      const summary = built.split("\n").filter((line) => /error|warning/i.test(line)).slice(0, 12).join("\n");
      console.log(`Built ${site.folder}/${site.network}.network.json${summary ? "\n" + summary : ""}`);
    }
    writeFileSync(path.join(Setup.ROOT, ".upstream-skill"), skill + "\n");
    console.log("\nReady. Next: npm run demo");
  }
}

try { Setup.run(); } catch (error) {
  console.error(String(error.stderr || error.stdout || error.message || error));
  process.exit(1);
}
