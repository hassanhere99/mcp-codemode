import { describe, expect, it } from "vitest";
import { PHASE } from "../src/index.js";

describe("smoke", () => {
  it("is in phase 0", () => {
    expect(PHASE).toBe(0);
  });
});
