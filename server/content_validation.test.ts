import { describe, expect, it } from "vitest";
import { validCarouselFileCount } from "../client/src/lib/contentValidation";

describe("carousel selection validation", () => {
  it("requires at least two and no more than ten images", () => {
    expect(validCarouselFileCount(0)).toBe(false);
    expect(validCarouselFileCount(1)).toBe(false);
    expect(validCarouselFileCount(2)).toBe(true);
    expect(validCarouselFileCount(10)).toBe(true);
    expect(validCarouselFileCount(11)).toBe(false);
    expect(validCarouselFileCount(1.5)).toBe(false);
  });
});
