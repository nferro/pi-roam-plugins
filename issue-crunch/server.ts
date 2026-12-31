// The plugin on Pi's server: its boards, read from GitHub through the `gh` program there.
import { issueCrunchServer } from "./facet.ts";
import { ghProgram } from "./github.ts";

export default issueCrunchServer(ghProgram);
