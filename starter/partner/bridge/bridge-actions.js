// The read this site shares with other agent sites. It returns only what the public page shows,
// so every site may call it.
import { ShopData } from "../js/shop-data.js";

class BridgeActions {
  static registerActions(actions) {
    actions.register({ name: "get_shop_facts", description: ShopData.DESCRIPTION, effect: "read", availability: "bridge", callerOrigins: ["*"], inputSchema: ShopData.INPUT_SCHEMA, execute: ShopData.read });
  }
}

export const registerActions = BridgeActions.registerActions;
