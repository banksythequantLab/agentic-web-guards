// Registers this website's read with the agent runtime. agent-manifest.json loads this module
// through "actions.module"; the names in "actions.agentTools" become tools called website_<name>.
import { SiteData } from "./js/site-data.js";

class SiteActions {
  static registerActions(actions) {
    actions.register({
      name: "get_site_facts",
      description: SiteData.DESCRIPTION,
      effect: "read",
      inputSchema: SiteData.INPUT_SCHEMA,
      execute: SiteData.read,
    });
  }
}

export const registerActions = SiteActions.registerActions;
