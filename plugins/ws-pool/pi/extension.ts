import { dirname } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createBashTool, createEditTool, createFindTool, createGrepTool, createLsTool, createReadTool, createWriteTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { register, type WsPoolDeps } from "../src/register.ts";
import { runWsWithBin } from "../src/ws.ts";

const bin = new URL("../bin/ws", import.meta.url).pathname;

export default function (pi: ExtensionAPI) {
  const deps: WsPoolDeps = {
    runWs: runWsWithBin(process.env.WS_BIN ?? bin),
    binDir: dirname(bin),
    tools: { read: createReadTool, write: createWriteTool, edit: createEditTool, grep: createGrepTool, find: createFindTool, ls: createLsTool },
    createBashTool,
    parameters: {
      enterWorktree: Type.Object({ name: Type.String({ description: "Short task name for this workspace" }) }),
      exitWorktree: Type.Object({ action: Type.Optional(Type.String({ description: "keep or remove; both only release the lease" })) }),
    },
    now: () => Date.now(),
  };
  register(pi, deps);
}
