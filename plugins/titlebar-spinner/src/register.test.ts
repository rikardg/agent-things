import { describe, expect, it } from "bun:test";
import { register } from "./register.ts";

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

function harness(options: { hasUI?: boolean; sessionName?: string } = {}) {
  const titles: string[] = [];
  const handlers = new Map<string, Function>();
  const clock = manualClock();
  const pi = {
    on(event: string, handler: Function) {
      handlers.set(event, handler);
      return () => {};
    },
  };
  const ctx = {
    hasUI: options.hasUI ?? true,
    cwd: "/w/agent-things",
    ui: { setTitle: (title: string) => titles.push(title) },
    sessionManager: { getSessionName: () => options.sessionName },
  };
  register(pi, { clock });
  const fire = (event: string) => handlers.get(event)?.({ type: event }, ctx);
  return { titles, handlers, clock, fire };
}

describe("register", () => {
  it("spins from agent_start to agent_settled", () => {
    const h = harness();
    h.fire("agent_start");
    expect(h.titles).toEqual(["⠋ π - agent-things"]);
    h.clock.tick();
    expect(h.titles.at(-1)).toBe("⠙ π - agent-things");
    h.fire("agent_settled");
    expect(h.titles.at(-1)).toBe("π - agent-things");
    expect(h.clock.live).toBe(0);
  });

  it("shows the session name once one is set", () => {
    const h = harness({ sessionName: "spinner" });
    h.fire("agent_start");
    expect(h.titles.at(-1)).toBe("⠋ π - spinner - agent-things");
  });

  it("stops spinning when the session shuts down", () => {
    const h = harness();
    h.fire("agent_start");
    h.fire("session_shutdown");
    expect(h.titles.at(-1)).toBe("π - agent-things");
    expect(h.clock.live).toBe(0);
  });

  it("keeps the title untouched where there is no UI, such as print and JSON mode", () => {
    const h = harness({ hasUI: false });
    h.fire("agent_start");
    h.clock.tick();
    h.fire("agent_settled");
    expect(h.titles).toEqual([]);
    expect(h.clock.live).toBe(0);
  });

  it("spins again on the next run", () => {
    const h = harness();
    h.fire("agent_start");
    h.fire("agent_settled");
    h.fire("agent_start");
    expect(h.titles.at(-1)).toBe("⠋ π - agent-things");
    expect(h.clock.live).toBe(1);
  });
});
