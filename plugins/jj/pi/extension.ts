import { type ExtensionAPI, isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { decide } from "../src/guard.ts";

export default function (pi: ExtensionAPI) {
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
