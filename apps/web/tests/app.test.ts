import { describe, expect, it } from "vitest";
import { cn } from "../src/lib/utils.js";

describe("cn", () => {
  it("joins class names", () => {
    expect(cn("flex", "items-center")).toBe("flex items-center");
  });

  it("resolves conflicting Tailwind utilities", () => {
    expect(cn("px-2 py-1", "px-4")).toBe("py-1 px-4");
  });

  it("supports nested and undefined values", () => {
    expect(cn("text-sm", ["font-bold", undefined])).toBe("text-sm font-bold");
  });
});
