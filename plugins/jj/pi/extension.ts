import { type ExtensionAPI, isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { announcement } from "../src/announce.ts";
import { decide, findJjRoot } from "../src/guard.ts";

export default function (pi: ExtensionAPI) {
	pi.on("session_start", async (_event, ctx) => {
		if (findJjRoot(ctx.cwd) === null) return;
		pi.sendMessage({ customType: "jj", content: announcement(), display: true }, { deliverAs: "nextTurn" });
	});

	// Keep the announcement in front of the agent after compaction, when the
	// session-start message is no longer in the window.
	pi.on("before_agent_start", async (event, ctx) => {
		const cwd = event.systemPromptOptions.cwd ?? ctx.cwd;
		if (findJjRoot(cwd) === null) return;
		event.systemPromptOptions.sections.jj = announcement();
	});

	pi.on("tool_call", async (event, ctx) => {
		if (!isToolCallEventType("bash", event)) return;

		const decision = decide(event.input.command, ctx.cwd);
		if (decision.kind === "deny") return { block: true, reason: decision.reason };
		if (decision.kind === "ask") {
			const ok = await ctx.ui.confirm("jj", decision.reason);
			if (!ok) return { block: true, reason: "The operator declined this command." };
		}
	});
}
