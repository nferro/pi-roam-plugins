// Whether the text of a pull request shows that it works: which texts count as having such a part.
import assert from "node:assert/strict";
import { it } from "node:test";
import { hasEvidence } from "../evidence.ts";

it("counts a part with something in it, whatever its level", () => {
	for (const body of [
		"## Evidence\n\nIt failed before.",
		"Fixes #1\r\n\r\n### evidence:\r\n- **Before:** x\r\n",
		"## Evidence\n\n### Before\n\n![before](https://github.com/user-attachments/assets/1)\n\n## Merge Danger\n",
	])
		assert.equal(hasEvidence(body), true, body);
	for (const body of [
		"",
		"The evidence is clear.",
		"## Evidence",
		"## Evidence\n\n### Before\n\n## Merge Danger\n\nNone",
		"## Evidence\n\n<!-- pictures -->\n",
		"<!--\n## Evidence\nx\n-->",
	])
		assert.equal(hasEvidence(body), false, body);
});
