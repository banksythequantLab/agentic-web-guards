// Registers this website's read with the agent runtime.
import { ShopData } from "./js/shop-data.js";

class SiteActions {
  static registerActions(actions) {
    actions.register({ name: "get_shop_facts", description: ShopData.DESCRIPTION, effect: "read", inputSchema: ShopData.INPUT_SCHEMA, execute: ShopData.read });
  }
}

export const registerActions = SiteActions.registerActions;
