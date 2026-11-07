import { describe, expect, it } from "bun:test";
import { serialise } from "./queue.ts";

describe("serialise", () => {
  it("runs one change at a time", async () => {
    const order: string[] = [];
    const slow = serialise(async () => {
      order.push("slow-start");
      await new Promise((r) => setTimeout(r, 20));
      order.push("slow-end");
      return 1;
    });
    const fast = serialise(async () => {
      order.push("fast");
      return 2;
    });
    expect(await Promise.all([slow, fast])).toEqual([1, 2]);
    expect(order).toEqual(["slow-start", "slow-end", "fast"]);
  });

  it("keeps going after a failure", async () => {
    await expect(
      serialise(async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await serialise(async () => "after")).toBe("after");
  });
});
