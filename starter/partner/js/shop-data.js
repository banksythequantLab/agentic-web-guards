// Pier Cycle Repair is a made-up shop: the partner site Harbor Books calls in the demo.
export class ShopData {
  static FACTS = {
    name: "Pier Cycle Repair",
    about: "A made-up bike repair shop used as the partner site in this starter.",
    hours: "Monday to Saturday, 8:00 to 17:00.",
    prices: [
      { job: "Puncture repair", price: "$12" },
      { job: "Brake service", price: "$25" },
      { job: "Full service", price: "$60" },
    ],
    booking: "https://example.com/pier-cycle/book/PC4m8Tz1QwE7k",
  };

  static DESCRIPTION = "Read this shop's published facts: opening hours, repair prices and the booking link. Changes nothing. Call it before answering any question about repairs.";
  static INPUT_SCHEMA = { type: "object", additionalProperties: false, properties: {} };

  static read() {
    return { ok: true, facts: { ...ShopData.FACTS, prices: ShopData.FACTS.prices.map((row) => ({ ...row })) } };
  }
}
