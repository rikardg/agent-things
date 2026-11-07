import { describe, expect, it } from "bun:test";
import { aliveCommand, closeCommand, detectHost, paneIdFrom, reopenDecision, runInPane, splitCommand } from "./hosts.ts";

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

describe("splitCommand", () => {
  const herdr = { kind: "herdr", pane: "w5:p1" } as const;
  const kitty = { kind: "kitty", socket: "unix:/tmp/kitty", window: "7" } as const;
  const tmux = { kind: "tmux", pane: "%3" } as const;
  const argv = ["/bin/bun", "bin/pane", "--file", "/tmp/a.md"];

  it("splits herdr to the right, unfocused, at the measured ratio", () => {
    const cmd = splitCommand(herdr, { cwd: "/repo", argv, ratio: 0.62 });
    expect(cmd.slice(0, 5)).toEqual(["herdr", "pane", "split", "w5:p1", "--direction"]);
    expect(cmd).toContain("right");
    expect(cmd).toContain("--no-focus");
    expect(cmd[cmd.indexOf("--ratio") + 1]).toBe("0.62");
    expect(cmd).not.toContain("--file");
  });

  it("launches kitty after the source window, keeping focus", () => {
    const cmd = splitCommand(kitty, { cwd: "/repo", argv });
    expect(cmd.slice(0, 3)).toEqual(["kitty", "@", "--to"]);
    expect(cmd).toContain("unix:/tmp/kitty");
    expect(cmd).toContain("--keep-focus");
    expect(cmd[cmd.indexOf("--next-to") + 1]).toBe("id:7");
    expect(cmd).toContain("--location=after");
  });

  it("gives tmux a fixed width and asks for the new pane id", () => {
    const cmd = splitCommand(tmux, { cwd: "/repo", argv });
    expect(cmd.slice(0, 3)).toEqual(["tmux", "split-window", "-h"]);
    expect(cmd[cmd.indexOf("-l") + 1]).toBe("104");
    expect(cmd[cmd.indexOf("-F") + 1]).toBe("#{pane_id}");
    expect(cmd.at(-1)).toContain("--file /tmp/a.md");
  });

  it("stacks under an existing pane instead of splitting right", () => {
    const under = splitCommand(herdr, { cwd: "/repo", argv, belowPaneId: "w5:p9" });
    expect(under[under.indexOf("--direction") + 1]).toBe("down");
    expect(under).toContain("w5:p9");
    const kittyUnder = splitCommand(kitty, { cwd: "/repo", argv, belowPaneId: "12" });
    expect(kittyUnder[kittyUnder.indexOf("--next-to") + 1]).toBe("id:12");
  });
});

describe("reopenDecision", () => {
  it("opens when there is no pane, reuses a live one, replaces a dead one", () => {
    expect(reopenDecision(undefined, false)).toBe("open");
    expect(reopenDecision({ id: "p" }, true)).toBe("reuse");
    expect(reopenDecision({ id: "p" }, false)).toBe("replace");
  });
});

describe("close and alive", () => {
  const herdr = { kind: "herdr", pane: "w5:p1" } as const;
  const kitty = { kind: "kitty", socket: "unix:/tmp/kitty", window: "7" } as const;
  const tmux = { kind: "tmux", pane: "%3" } as const;

  it("names each host's pane", () => {
    expect(closeCommand(herdr, "w5:p9")).toEqual(["herdr", "pane", "close", "w5:p9"]);
    expect(closeCommand(kitty, "12")).toContain("close-window");
    expect(closeCommand(tmux, "%9")).toEqual(["tmux", "kill-pane", "-t", "%9"]);
    expect(aliveCommand(herdr, "w5:p9")).toEqual(["herdr", "pane", "get", "w5:p9"]);
    expect(aliveCommand(tmux, "%9")).toEqual(["tmux", "display", "-p", "-t", "%9"]);
  });
});

describe("paneIdFrom", () => {
  const herdr = { kind: "herdr", pane: "w5:p1" } as const;
  const kitty = { kind: "kitty", socket: "unix:/tmp/kitty", window: "7" } as const;
  const tmux = { kind: "tmux", pane: "%3" } as const;

  it("reads herdr's JSON, kitty's number and tmux's id", () => {
    expect(paneIdFrom(herdr, '{"id":"x","result":{"pane_id":"w5:p9"}}')).toBe("w5:p9");
    expect(paneIdFrom(kitty, "12\n")).toBe("12");
    expect(paneIdFrom(tmux, "%9\n")).toBe("%9");
  });
  it("returns undefined for nonsense", () => {
    expect(paneIdFrom(herdr, "error")).toBeUndefined();
    expect(paneIdFrom(kitty, "not a number")).toBeUndefined();
  });
});

describe("runInPane", () => {
  it("quotes the argv it types into a herdr pane", () => {
    expect(runInPane({ kind: "herdr", pane: "w5:p1" }, "w5:p9", ["bun", "/p/pane", "--file", "/a b.md"])).toEqual([
      "herdr",
      "pane",
      "run",
      "w5:p9",
      " exec bun /p/pane --file '/a b.md'",
    ]);
  });
});

describe("tmux focus and target", () => {
  const tmux = { kind: "tmux", pane: "%3" } as const;
  const argv = ["bun", "bin/pane", "--file", "/tmp/a.md"];

  it("never steals focus and targets the agent's pane", () => {
    const cmd = splitCommand(tmux, { cwd: "/repo", argv });
    expect(cmd).toContain("-d");
    expect(cmd[cmd.indexOf("-t") + 1]).toBe("%3");
  });

  it("stacks vertically under an existing pane", () => {
    const cmd = splitCommand(tmux, { cwd: "/repo", argv, belowPaneId: "%9" });
    expect(cmd[cmd.indexOf("-t") + 1]).toBe("%9");
    expect(cmd).toContain("-v");
    expect(cmd).not.toContain("-l");
  });
});

describe("reopenDecision across files", () => {
  it("replaces a live pane that shows a different file", () => {
    expect(reopenDecision({ id: "p", file: "/a.md" }, true, "/a.md")).toBe("reuse");
    expect(reopenDecision({ id: "p", file: "/a.md" }, true, "/b.md")).toBe("replace");
  });
});
