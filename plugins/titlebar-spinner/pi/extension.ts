import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { register, type SpinnerPi } from "../src/register.ts";

export default function (pi: ExtensionAPI) {
  register(pi as unknown as SpinnerPi);
}
