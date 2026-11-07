import { describe, expect, it } from "bun:test";
import { detectHost } from "./hosts.ts";

describe("detectHost", () => {
  it("prefers herdr, which strips kitty's variables", () => {
    expect(detectHost({ HERDR_ENV: "1", HERDR_PANE_ID: "w5:p1", KITTY_WINDOW_ID: "7" })).toEqual({
      kind: "herdr",
      pane: "w5:p1",
    });
  });

  it("needs both kitty variables", () => {
    expect(detectHost({ KITTY_WINDOW_ID: "7", KITTY_LISTEN_ON: "unix:/tmp/kitty" })).toEqual({
      kind: "kitty",
      socket: "unix:/tmp/kitty",
      window: "7",
    });
    expect(detectHost({ KITTY_WINDOW_ID: "7" })).toEqual({ kind: "none", reason: "kitty has no listen_on socket" });
  });

  it("takes the tmux pane id from TMUX_PANE", () => {
    expect(detectHost({ TMUX: "/tmp/tmux-501/default,1,0", TMUX_PANE: "%3" })).toEqual({ kind: "tmux", pane: "%3" });
  });

  it("reports none outside every splitter", () => {
    expect(detectHost({}).kind).toBe("none");
  });
});
