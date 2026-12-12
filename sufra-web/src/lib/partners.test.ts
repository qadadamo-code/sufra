import { describe, expect, it } from "vitest";
import { bookActionFor, parsePartners, telHref } from "./partners";

describe("on Sufra vs phone booking", () => {
  it("parses the partner env and rejects bad slugs", () => {
    expect(parsePartners("cafe-x:sufra-zamalek, bad:Bad Slug,:x")).toEqual({ "cafe-x": "sufra-zamalek" });
  });
  it("partner → online book + order; else real phone; else nothing", () => {
    expect(bookActionFor({ slug: "cafe-x", phone: "" }, { "cafe-x": "sufra-zamalek" })).toEqual({ kind: "online", book: "/app/r/sufra-zamalek/book", order: "/app/r/sufra-zamalek" });
    expect(bookActionFor({ slug: "y", phone: "+20 2 2735 1234" }, {})).toMatchObject({ kind: "phone", tel: "tel:+20227351234" });
    expect(bookActionFor({ slug: "y", phone: "" }, {})).toEqual({ kind: "none" });
    expect(telHref("٠١٠٠١٢٣٤٥٦٧")).toBe("tel:01001234567");
  });
});
