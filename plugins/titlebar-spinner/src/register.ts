import { createSpinner, type Clock } from "./spinner.ts";

/** The slice of `ExtensionContext` the spinner reads. */
export interface SpinnerContext {
  hasUI: boolean;
  cwd: string;
  ui: { setTitle(title: string): void };
  sessionManager: { getSessionName(): string | undefined };
}

/** The slice of `ExtensionAPI` the spinner registers on. */
export interface SpinnerPi {
  on(
    event: "agent_start" | "agent_settled" | "session_shutdown",
    handler: (event: unknown, ctx: SpinnerContext) => void,
  ): unknown;
}

export interface RegisterOptions {
  intervalMs?: number;
  clock?: Clock;
}

/**
 * `agent_start`/`agent_settled` are the busy boundary: `agent_end` still allows
 * auto-retries, compaction retries and queued follow-ups, so a spinner stopped
 * there would freeze early. Either way the title is only painted where there is
 * a UI — in print and JSON mode stdout carries the answer, not escape sequences.
 */
export function register(pi: SpinnerPi, options: RegisterOptions = {}): void {
  let active: SpinnerContext | undefined;

  const spinner = createSpinner({
    setTitle: (title) => {
      if (active?.hasUI) active.ui.setTitle(title);
    },
    cwd: () => active?.cwd ?? process.cwd(),
    sessionName: () => active?.sessionManager.getSessionName(),
    intervalMs: options.intervalMs,
    clock: options.clock,
  });

  // Every handler rebinds: after a session switch the context object changes, and
  // the title must follow the session it now belongs to.
  const bind = (ctx: SpinnerContext) => {
    active = ctx;
    return ctx.hasUI;
  };

  pi.on("agent_start", (_event, ctx) => {
    if (bind(ctx)) spinner.start();
  });
  pi.on("agent_settled", (_event, ctx) => {
    bind(ctx);
    spinner.stop();
  });
  pi.on("session_shutdown", (_event, ctx) => {
    bind(ctx);
    spinner.stop();
  });
}
