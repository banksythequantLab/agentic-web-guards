// The read this site shares with other agent sites, through its action bridge. It returns only
// what the public page shows, so every site may call it. Phonebook.asCallee reports each call
// from another site to the Agent Phonebook (it does nothing until the site has a report key).
import { SiteData } from "../js/site-data.js";
import { Phonebook } from "../kit/agent-kit.js";

class BridgeActions {
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register({
      name: "get_site_facts",
      description: SiteData.DESCRIPTION,
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: SiteData.INPUT_SCHEMA,
      execute: Phonebook.asCallee(SiteData.read),
    });
  }
}

export const registerActions = BridgeActions.registerActions;
