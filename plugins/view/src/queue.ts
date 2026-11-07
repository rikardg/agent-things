let chain: Promise<unknown> = Promise.resolve();

/**
 * Run viewer changes one at a time, so a plan and a todo write landing in the
 * same turn cannot both split. A failure never poisons the queue.
 */
export function serialise<T>(work: () => Promise<T>): Promise<T> {
	const run = chain.then(work, work);
	chain = run.catch(() => undefined);
	return run;
}
