// The CPI index behind each spending line: how well it fits, in words.
import { defineLink } from "./util.js";

export const FIT = { close: "Close match", broad: "Broader index", partial: "Partial match", none: "No CPI index" };

/** "Price index: Footwear (SEAE), close match." with a link to its glossary entry. `price` comes from the API. */
export function priceLine(price) {
  return [price.fit === "none" ? "Price index: none. " : `Price index: ${price.title} (${price.code}), ${FIT[price.fit].toLowerCase()}. `,
    price.note ? `${price.note} ` : "", defineLink(`cpi:${price.code}`, `About ${price.title}`)];
}
