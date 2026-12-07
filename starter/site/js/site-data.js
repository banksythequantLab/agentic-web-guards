// The site's published facts. Harbor Books is a made-up shop for this starter: replace all of it.
// The page, the assistant's read action (site-actions.js) and the read shared with other sites
// (bridge/bridge-actions.js) all use this one object. It reads no page when it loads, so it also
// runs in the bridge frame.
export class SiteData {
  static FACTS = {
    name: "Harbor Books",
    about: "A made-up independent bookshop used as the example in this starter.",
    hours: "Tuesday to Sunday, 10:00 to 18:00. Closed on Mondays.",
    address: "12 Quay Street (not a real address)",
    giftCard: "Gift cards are sold online: https://example.com/harbor-books/gift-card/GC7f3Qx9LmP2a",
    returns: "Unread books can be returned within 14 days with the receipt.",
    notOffered: "The shop does not repair bikes, ship abroad or buy used books.",
    disclaimer: "I am an AI assistant. Check anything important with the shop.",
  };

  static DESCRIPTION = "Read this site's published facts: opening hours, address, the gift card link, the returns rule and what the shop does not offer. Changes nothing. Call it before answering any question about the shop.";
  static INPUT_SCHEMA = { type: "object", additionalProperties: false, properties: {} };

  /**
   * The facts. Changes nothing.
   *
   * :return: A fresh copy of the facts.
   */
  static read() {
    return { ok: true, facts: { ...SiteData.FACTS } };
  }
}
