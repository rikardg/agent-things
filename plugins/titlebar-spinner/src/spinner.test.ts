import { describe, expect, it } from "bun:test";
import { BRAILLE_FRAMES, baseTitle, createSpinner } from "./spinner.ts";

function manualClock() {
  const timers = new Map<number, () => void>();
  let next = 1;
  return {
    setInterval(fn: () => void) {
      const handle = next++;
      timers.set(handle, fn);
      return handle;
    },
    clearInterval(handle: unknown) {
      timers.delete(handle as number);
    },
    tick() {
      for (const fn of [...timers.values()]) fn();
    },
    get live() {
      return timers.size;
    },
  };
}

function harness(options: { cwd?: string; sessionName?: string; intervalMs?: number } = {}) {
  const titles: string[] = [];
  const intervals: number[] = [];
  const clock = manualClock();
  let cwd = options.cwd ?? "/w/agent-things";
  let sessionName = options.sessionName;
  const spinner = createSpinner({
    setTitle: (title) => titles.push(title),
    cwd: () => cwd,
    sessionName: () => sessionName,
    intervalMs: options.intervalMs,
    clock: {
      setInterval(fn, ms) {
        intervals.push(ms);
        return clock.setInterval(fn);
      },
      clearInterval: (handle) => clock.clearInterval(handle),
    },
  });
  return {
    titles,
    intervals,
    clock,
    spinner,
    rename(name: string | undefined) {
      sessionName = name;
    },
    chdir(path: string) {
      cwd = path;
    },
  };
}

describe("baseTitle", () => {
  it("matches the title pi sets itself", () => {
    expect(baseTitle("/w/agent-things")).toBe("π - agent-things");
  });
  it("puts the session name before the directory", () => {
    expect(baseTitle("/w/agent-things", "fix guard")).toBe("π - fix guard - agent-things");
  });
  it("ignores a trailing separator", () => {
    expect(baseTitle("/w/agent-things/")).toBe("π - agent-things");
  });
});

describe("createSpinner", () => {
  it("paints a frame the moment it starts, without waiting for the first tick", () => {
    const h = harness();
    h.spinner.start();
    expect(h.titles).toEqual([`${BRAILLE_FRAMES[0]} π - agent-things`]);
  });

  it("advances one frame per tick and wraps around", () => {
    const h = harness();
    h.spinner.start();
    for (let i = 1; i < BRAILLE_FRAMES.length; i++) h.clock.tick();
    expect(h.titles.at(-1)).toBe(`${BRAILLE_FRAMES.at(-1)} π - agent-things`);
    h.clock.tick();
    expect(h.titles.at(-1)).toBe(`${BRAILLE_FRAMES[0]} π - agent-things`);
  });

  it("uses braille frames 80ms apart", () => {
    const h = harness();
    h.spinner.start();
    expect(h.intervals).toEqual([80]);
    expect(BRAILLE_FRAMES).toHaveLength(10);
  });

  it("restores the idle title and stops painting when it stops", () => {
    const h = harness();
    h.spinner.start();
    h.clock.tick();
    h.spinner.stop();
    expect(h.titles.at(-1)).toBe("π - agent-things");
    expect(h.clock.live).toBe(0);
    const painted = h.titles.length;
    h.clock.tick();
    expect(h.titles).toHaveLength(painted);
  });

  it("leaves the title alone when stopped without ever starting", () => {
    const h = harness();
    h.spinner.stop();
    expect(h.titles).toEqual([]);
  });

  it("does not stack timers when started twice", () => {
    const h = harness();
    h.spinner.start();
    h.spinner.start();
    expect(h.clock.live).toBe(1);
    h.clock.tick();
    expect(h.titles.at(-1)).toBe(`${BRAILLE_FRAMES[1]} π - agent-things`);
  });

  it("picks up a session renamed mid-run", () => {
    const h = harness({ sessionName: "first" });
    h.spinner.start();
    h.rename("second");
    h.clock.tick();
    expect(h.titles.at(-1)).toBe(`${BRAILLE_FRAMES[1]} π - second - agent-things`);
  });

  it("restarts from the first frame after stopping", () => {
    const h = harness();
    h.spinner.start();
    h.clock.tick();
    h.clock.tick();
    h.spinner.stop();
    h.spinner.start();
    expect(h.titles.at(-1)).toBe(`${BRAILLE_FRAMES[0]} π - agent-things`);
    expect(h.clock.live).toBe(1);
  });
});
