import path from "node:path";

/**
 * The braille frames pi's own `titlebar-spinner` example cycles through. Ten
 * frames 80ms apart make one turn in 800ms.
 */
export const BRAILLE_FRAMES: readonly string[] = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export const DEFAULT_INTERVAL_MS = 80;

/** The timing functions the spinner needs; tests pass a clock they drive by hand. */
export interface Clock {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface SpinnerOptions {
  setTitle(title: string): void;
  /** Read on every paint, so a session switch or a rename shows up at once. */
  cwd(): string;
  sessionName(): string | undefined;
  intervalMs?: number;
  frames?: readonly string[];
  clock?: Clock;
}

export interface Spinner {
  /** Paint the first frame and start ticking. Starting twice is a no-op. */
  start(): void;
  /** Restore the idle title and stop ticking. Stopping when idle paints nothing. */
  stop(): void;
}

const systemClock: Clock = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

/**
 * The title pi sets itself between runs: `π - <session> - <directory>`, or
 * `π - <directory>` when the session is unnamed. Keeping it identical means the
 * tab does not jump when the spinner stops.
 */
export function baseTitle(cwd: string, sessionName?: string): string {
  const directory = path.basename(cwd) || cwd;
  return sessionName ? `π - ${sessionName} - ${directory}` : `π - ${directory}`;
}

export function createSpinner(options: SpinnerOptions): Spinner {
  const frames = options.frames?.length ? options.frames : BRAILLE_FRAMES;
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const clock = options.clock ?? systemClock;
  let timer: unknown;
  let frame = 0;

  const paint = () => {
    const glyph = frames[frame % frames.length];
    options.setTitle(`${glyph} ${baseTitle(options.cwd(), options.sessionName())}`);
  };

  return {
    start() {
      if (timer !== undefined) return;
      frame = 0;
      paint();
      timer = clock.setInterval(() => {
        frame = (frame + 1) % frames.length;
        paint();
      }, intervalMs);
    },
    stop() {
      if (timer === undefined) return;
      clock.clearInterval(timer);
      timer = undefined;
      frame = 0;
      options.setTitle(baseTitle(options.cwd(), options.sessionName()));
    },
  };
}
