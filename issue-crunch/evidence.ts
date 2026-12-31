// What shows that a pull request does what it says: the part of its text that is to show it, whether it has one, and what an
// agent is told of it, the one that writes it and the one that reviews it. Pure.

/** The heading of that part, as agents are told to write it. */
const HEADING = "## Evidence";

/** Whether the text `body` of a pull request has a part with evidence, and something in it. */
export function hasEvidence(body: string): boolean {
	// What GitHub doesn't show is no evidence.
	const lines = body.replace(/<!--[\s\S]*?(-->|$)/g, "").split(/\r?\n/);
	const level = (line: string) => /^(#{1,6})[ \t]/.exec(line)?.[1]?.length ?? 0;
	const at = lines.findIndex((line) => /^#{1,6}[ \t]+Evidence\b/i.test(line));
	if (at === -1) return false;
	const after = lines.slice(at + 1);
	const end = after.findIndex((line) => level(line) > 0 && level(line) <= level(lines[at]!));
	return (end === -1 ? after : after.slice(0, end)).some((line) => line.trim() !== "" && level(line) === 0);
}

/** What such a part is missing in a report, for the agent that wrote the pull request. */
export const EVIDENCE_LACKS = `its text needs a part \`${HEADING}\` that shows that the change works, before and after`;

/** For the agent that writes the pull request. */
export const EVIDENCE = `## Evidence

The pull request's text has a part \`${HEADING}\`. It shows that the change works: how it was before, and how it is after.

- **A change that people can see needs pictures**, before and after, from each kind of device it affects. For an app on iPhone and
  iPad that is both. When it changes text or layout, also one after it with large text. A simulator will do.
- **Any other change:** the test that failed before and passes now, or what it printed before and after.
- **Only documents or comments:** how you checked that what they say is right.
- The before picture comes from the code without your change. Commit your work first, take that code into your worktree, take the
  picture, and go back to your branch.
- Look at each picture yourself. It has to show the very thing the issue is about.
- Keep them where git ignores them, and never commit them. Name each in the text, such as \`![iPad, after](./ipad-after.png)\`, and
  upload them from their folder with \`gh pr edit NUMBER --body-file FILE --attach ./ipad-after.png\`: that puts the uploaded one in
  its place. Read the text on GitHub afterwards and see that every picture is there.
- Can't one be made? Say which, and what you tried. Leave to a person only what no test and no simulator can show.
`;

/** For the agent that reviews it. */
export const EVIDENCE_REVIEW = `## Evidence

The pull request's text has to show that it works, in a part \`${HEADING}\`.

- For a change that people can see: pictures before and after, from each kind of device it affects (for an app on iPhone and iPad,
  both), and one with large text when it changes text or layout. For any other: a test that failed before and passes now, or
  output from before and after. For documents and comments only: how the author checked what they say.
- Look at each picture. Get it with \`curl -sSL -H "Authorization: Bearer $(gh auth token)" URL -o FILE\`, only from
  \`https://github.com/user-attachments/\`, into a new folder outside every repository, and read the file.
- What is missing, or doesn't show what it is there for, is a \`blocking\` finding, also when you only check again. Name each
  one. The exception is what the author says can't be made, for a reason that holds.
- \`byHand\` is only for what no test and no simulator can show. What the author could have shown is a finding.
`;
