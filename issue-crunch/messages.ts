// The texts people read: the kind's name and ticks, the board's lists, stages and problems, triage's, the coding agents', the
// reviews', merging's and the coordinator's.
import { issueCrunchPlugin } from "./plugin.ts";

export const messages = issueCrunchPlugin.messages({
	en: {
		kindTitle: "Issue board",
		view: "Board",
		tickRead: "Read",
		tickEdit: "Edit",
		tickTriage: "Triage",
		tickFreeze: "Freeze",
		tickCode: "Code",
		tickMerge: "Merge",

		repoLabel: "GitHub repository",
		repoHint: "owner/name, such as acme/app",
		repoSave: "Show its issues",
		repoAsk: "Which repository should this board follow?",
		repoNone: "This board follows no repository yet. Someone who may edit it can name one.",

		refresh: "Refresh",
		firstLook: "Reading the issues from GitHub…",
		checking: "Checking GitHub…",
		checkedNow: "Checked just now",
		checkedAgo: (minutes: number) => `Checked ${minutes} min ago`,
		checkedLong: "Checked more than an hour ago",

		notGiven: (issue: number) => `This session was not given #${issue}, or its triage is over.`,
		verdictChanged: "This verdict changed meanwhile. Look at it again before you apply it.",
		noResult: (issue: number) => `#${issue} has no triage result to change any more.`,
		stillBusy: (issue: number) => `#${issue} is still being worked on.`,
		needsProject: "Triage needs a project: this board lives in none. Make a board in a project.",
		needsEditor: "Triage starts sessions in the project, so you need to be an Editor there.",
		nothingToTriage: "None of these issues can be triaged now: they closed, or are in triage already.",

		problem_missing: "GitHub knows no such repository, or this Pi's GitHub login may not see it.",
		problem_login: "GitHub's gh program is signed out on Pi's machine. Run: gh auth login",
		problem_program: "GitHub's gh program is not installed on Pi's machine.",
		problem_limited: "GitHub's rate limit is used up. The board tries again in 15 minutes.",
		problem_failed: "GitHub could not be reached. The board keeps trying.",

		frozenLine: (branch: string) => `${branch} is frozen. Pull requests into it wait until someone unfreezes it.`,
		openLine: (branch: string) => `${branch} is open: pull requests may be merged into it.`,
		unfreeze: "Unfreeze",
		freeze: "Freeze",
		freezeHint: "Turn this on while nothing should be merged into it, such as during a release.",

		groupBy: "Group by",
		byTodo: "What to do",
		byEpic: "Epic",

		wholeBoard: "Whole board",
		aloneNone: (number: number) =>
			`#${number} is not on the board. It is closed or merged, or the board has not seen it yet.`,
		aloneMerged: (number: number) => `#${number} is merged.`,
		onGitHub: (number: number) => `#${number} on GitHub`,
		aloneInPull: "The work on it goes on in its pull request.",
		itsPulls: (count: number) => (count === 1 ? "Its pull request" : "Its pull requests"),
		itsIssues: (count: number) => (count === 1 ? "Its issue" : "Its issues"),

		list_needsYou: "Needs you",
		list_working: "Working now",
		list_next: "Up next",
		list_ready: "Ready to start",
		list_built: "Probably finished",
		list_blocked: "Blocked by another issue",
		list_landed: "Merged into another branch",
		list_held: "On hold",
		list_person: "Marked for a person",
		list_info: "Needs information",
		list_untriaged: "Not triaged",
		nothingNeedsYou: "Nothing needs you right now.",
		everythingElse: "Everything else",
		noEpic: "No epic",
		epicProgress: (closed: number, total: number) => `${closed} of ${total} closed`,
		epicEmpty: "No open issues left in it.",

		stage_mergeable: "Ready to merge",
		stage_reviewed: "Reviewed",
		stage_reviewing: "In review",
		stage_findings: "Needs changes",
		stage_reviewFailed: "Review failed",
		stage_returned: "Back with its agent",
		stage_merging: "Merging",
		stage_barred: "Not allowed yet",
		stage_unclear: "Checks unclear",
		stage_frozen: "Frozen",
		stage_conflict: "Conflicts",
		stage_failed: "Checks failed",
		stage_running: "Checks running",
		stage_draft: "Draft",
		stage_held: "On hold",
		stage_landed: "Merged",
		stage_built: "Built",
		stage_finished: "Sub-issues done",
		stage_blocked: "Blocked",
		stage_ready: "Ready",
		stage_person: "For a person",
		stage_info: "Needs info",
		stage_untriaged: "Not triaged",

		pullInto: (base: string) => `Pull request into ${base}`,
		branchFrozen: (branch: string) => `${branch} is frozen`,
		noChecks: "no checks ran",
		closes: "closes",
		landedIn: (branch: string) => `Merged into ${branch}`,
		builtIn: (branch: string) => `Merged through ${branch}. The issue can probably be closed.`,
		subIssuesDone: (total: number) =>
			total === 1 ? "Its one sub-issue is closed." : `All ${total} sub-issues are closed.`,
		blockedBy: (count: number) => (count === 1 ? "Waits for 1 open issue" : `Waits for ${count} open issues`),

		triage: "Triage…",
		pick: (number: number, title: string) => `Pick #${number} ${title}`,
		pickAll: (list: string) => `Pick all in ${list}`,
		pickHint: "Pick the issues agents should judge. Nothing on GitHub changes until you approve it.",
		pickedMax: (most: number) => `${most} issues are the most at once.`,
		startTriage: (count: number) =>
			count === 0 ? "Triage issues" : count === 1 ? "Triage 1 issue" : `Triage ${count} issues`,
		cancel: "Cancel",

		results: "Triage results",
		copyResults: "Copy results",
		copied: "Results copied",
		progress_queued: (count: number) => `${count} waiting for a session`,
		progress_judging: (count: number) => `${count} being judged`,
		progress_checking: (count: number) => `${count} getting a second look`,
		progress_applying: (count: number) => `${count} being changed on GitHub`,
		triage_queued: "Waits for triage",
		triage_judging: "Being judged",
		triage_checking: "Getting a second look",

		verdict_done: "Done",
		verdict_obsolete: "Obsolete",
		verdict_duplicate: "Duplicate",
		verdict_ready: "Ready for an agent",
		verdict_decision: "Needs a decision",
		verdict_device: "Needs a person",
		verdict_info: "Needs information",
		verdict_hold: "On hold",
		verdict_unsure: "Not sure",
		confidence_high: "High confidence",
		confidence_medium: "Medium confidence",
		confidence_low: "Low confidence",
		duplicateOf: (issue: number) => `Covered by #${issue}`,
		question: "Question:",
		commentAs: "This comment will be posted:",
		differ: "The two looks came to different verdicts.",
		look_first: "First look",
		look_second: "Second look",
		agreed: "A second look agreed:",
		unchecked_failed: "The second look failed, so nobody checked this verdict.",
		unchecked_stalled: "The second look stopped without a verdict, so nobody checked this one.",
		none_failed: "Two sessions failed before they reached a verdict.",
		none_stalled: "The session stopped without a verdict.",

		apply_done: "Close as completed",
		apply_obsolete: "Close as not planned",
		apply_duplicate: "Close as not planned",
		apply_label: (label: string) => `Label ${label}`,
		apply_hold: "Keep on hold",
		dismiss: "Dismiss",

		look_own: "A person's verdict",
		changeVerdict: "Change verdict…",
		setVerdict: "Set a verdict…",
		tryAgain: "Try again",
		ownVerdict: "Verdict",
		ownPick: "Choose a verdict",
		ownEvidence: "Reason",
		ownEvidenceHint: "Becomes part of the comment on the issue.",
		ownNote: "Note (optional)",
		ownNoteHint: "Stays on the board, not on GitHub.",
		ownDuplicateOf: "Number of the other issue",
		ownLacks_text: "Closing an issue needs a reason: it is posted as a comment.",
		ownLacks_duplicate: "Enter the number of the issue that covers this one.",
		ownLacks_itself: "An issue can't be a duplicate of itself. Enter another number.",

		openSession: "Open the session",
		openSecond: "Open the second look",

		applyProblem_missing: "Nothing changed: GitHub no longer has this issue, or this Pi's login may not see it.",
		applyProblem_login: "Nothing changed: gh is signed out on Pi's machine. Run: gh auth login",
		applyProblem_program: "Nothing changed: the gh program is not installed on Pi's machine.",
		applyProblem_limited: "GitHub's rate limit is used up. Try again in a few minutes.",
		applyProblem_failed: "GitHub did not finish the change. Try again: nothing is posted twice.",
		applyProblem_denied: "Nothing changed: this Pi's GitHub login may not change issues here.",
		applyProblem_label: "Nothing changed: the repository has no such label. Create it on GitHub, then try again.",

		kept_decision: "Decision",
		kept_device: "Needs a person",
		kept_hold: "On hold",

		stage_queued: "Queued",
		stage_preparing: "Preparing",
		stage_working: "Working",
		stage_waiting: "Waiting for you",
		stage_runFailed: "Failed",
		stage_stalled: "Stalled",

		codeNeedsProject: "Coding agents need a project: this board lives in none. Make a board in a project.",
		codeNeedsMachine: "You need to be an Editor in the project and be allowed to use this machine there.",
		noWorkplace: "First say in the board's Settings where agents work.",
		noCodingModel:
			"The project offers neither Claude Opus 5.6 nor Claude Sonnet 5.6. Add one, or choose a model in the board's Settings.",
		codingModelGone: "The project no longer offers the coding model chosen in the board's Settings.",
		noQuestion: (issue: number) => `The agent on #${issue} isn't waiting for an answer any more.`,
		notBuilding: (issue: number) => `This session doesn't build #${issue}, or a person ended or answered it.`,

		queue: "Queue",
		queueAgain: "Queue again",
		buildsOn: (base: string) => `Builds on ${base}`,
		moveToTop: "Move to top",
		removeFromQueue: "Remove",
		stopRun: "Stop",
		dismissRun: "Dismiss",
		queueLabel: (issue: number) => `Queue #${issue}`,
		run_queuedAnswer: "Goes on with your answer",
		run_queuedReturn: "Goes on with its pull request, which came back to it",
		run_preparing: "Preparing its worktree",
		run_workingLong: (hours: number, minutes: number) => `Working for ${hours} h ${minutes} min`,
		run_halting: "Its last session is being stopped",
		run_stopped: "Stopped earlier",
		run_stalled: "The agent stopped without a report.",
		run_closed: "The issue is closed. This run ends when its agent stops.",
		run_worktree: (folder: string) => `Its worktree is ${folder}`,
		run_opened: (pull: number) => `An agent opened #${pull} for this`,
		run_checked: "Checked:",
		run_toCheck: "Still to check:",
		run_blocked: "In the way:",
		run_pick: "The agent would take:",
		questionChanged: (issue: number) =>
			`The agent on #${issue} asks something else by now. Read it, then answer again.`,
		answerOther: "It asks something else than when you began to write.",
		answerAnew: "I read it",
		answer: "Your answer",
		answerHint: "The same agent goes on with it, before the others in the queue.",
		sendAnswer: "Send answer",

		paused: (issue: number) => `The queue is paused because #${issue} failed. Nothing starts until you resume it.`,
		resume: "Resume",
		left_closed: (issue: number) => `#${issue} is closed.`,
		left_blocked: (issue: number) => `#${issue} is blocked by another issue.`,
		left_pull: (issue: number) => `#${issue} has a pull request.`,
		left_merged: (issue: number) => `The work on #${issue} was merged into a branch.`,
		left_notReady: (issue: number) => `#${issue} is not marked ready to start.`,
		left_base: (issue: number) => `#${issue} builds on a branch whose name agents can't be given.`,
		leftQueue: "Left the queue:",

		trouble_project: "The board lives in no project any more.",
		trouble_queuer: "Whoever queued this may not use the machine any more.",
		trouble_setter: "Whoever set where agents work may not use the machine any more. Save those settings again.",
		trouble_machine: "The machine could not be used.",
		trouble_fetch: "git fetch failed.",
		trouble_base: "GitHub has no such branch to build on:",
		trouble_clone: "The repository folder is no git clone that can be used:",
		trouble_insideClone:
			"Its worktree would be inside the clone, maybe through a link. Choose another worktrees folder in the board's Settings.",
		trouble_folderTaken:
			"Its worktree's folder holds something that is not this run's worktree on its branch, so it was left alone. Move that away, or if it is this run's, check its branch out there. Then queue the issue again.",
		trouble_branchTaken:
			"Its branch exists already, here or on GitHub, and it is not this run's. Rename or delete it. If it was on GitHub, the clone still names it after that, until you run the command below. Then queue the issue again:",
		trouble_otherBoard:
			'Earlier work of a board on the same clone has this worktree or branch, even if both are gone. Throw it away there first, under "Left on the machine":',
		trouble_unregistered:
			"Its worktree's folder is gone, but git still lists it. If it is on a drive that isn't connected, connect that. Else run git worktree prune on the machine, which forgets every worktree whose folder is missing. Then queue the issue again:",
		trouble_halfMade:
			"git was cut short while it made this worktree, and no agent has worked in it yet. This command deletes the folder with everything in it. Run it on the machine if you need nothing there, then queue the issue again:",
		trouble_gitLocked:
			"A git command was cut short in its worktree. Make sure that no git is at work there, run this on the machine, then queue the issue again. It overwrites no file, and brings back missing ones:",
		trouble_worktree: "git could not make the worktree.",
		trouble_setup: "The setup script failed.",
		trouble_setupSlow: "The setup script took longer than 15 minutes.",
		trouble_model: "The project offers no model for it. Look at the board's Settings.",
		trouble_session: "Its session could not be started.",
		trouble_agent: "The agent's session failed twice.",

		workplace: "Coding agents",
		workplaceNote:
			"Each queued issue gets its own worktree and session on this machine. The setup script runs there, so you need to be allowed to use the machine. Everyone who can read the board can read these settings.",
		workplaceNone: "Nobody has said yet where agents work.",
		recipeFilled: (repo: string) =>
			`Filled in with the ready-made settings for ${repo}. Nothing counts until you save. The setup script runs on your machine, so read it first.`,
		recipeOther: (repo: string) => `These differ from the ready-made settings for ${repo}.`,
		recipeUse: "Fill those in",
		setUpLine: "Agents can't build issues from this board yet: nobody has said where they work.",
		setUp: "Set up",
		workplaceRepo: "Name the board's repository first.",
		place_machine: "Machine",
		place_machinePick: "Choose a machine",
		place_repository: "Repository folder",
		place_repositoryHint: "The clone that the worktrees come from, as a full path.",
		place_worktrees: "Worktrees folder",
		place_worktreesHint:
			"A full path outside the repository folder. Each issue gets a folder in it, named by its number.",
		worktrees_path: "The path of the worktrees folder can't have a colon, a line break, or a part that is . or ..",
		worktrees_inside: "The worktrees folder can't be inside the repository folder. Choose one beside it.",
		place_atOnce: "Agents at once",
		place_setup: "Setup script",
		place_setupHint:
			"Runs with sh -e in each new worktree, for at most 15 minutes. It gets CRUNCH_REPO (the repository folder), CRUNCH_WORKTREE and CRUNCH_ISSUE.",
		place_checks: "Checks",
		place_checksHint: "What an agent runs before it opens a pull request.",
		place_notes: "Notes for agents",
		place_model: "Model",
		place_modelHint: "With none chosen: Claude Opus 5.6, or Claude Sonnet 5.6 where that isn't offered.",
		place_save: "Save",
		place_saved: "Saved",

		modelsNote:
			"With no model chosen, triage takes the first of MiniMax M4, Claude Sonnet and Claude Haiku that the project offers, and the second look Claude Sonnet or Claude Opus.",
		modelFirst: "Triage",
		modelSecond: "Second look",

		reviewModelsNote:
			"Every pull request an agent opens is reviewed by another agent. With no model chosen, Claude Opus 5.6 reviews it, and Claude Sonnet 5.6 checks what became of the findings.",
		reviews: "Reviews",
		modelReview: "First review",
		modelRecheck: "Check after changes",

		review: "Review",
		reviewAgain: "Review again",
		reviewLabel: (pull: number) => `Review #${pull}`,
		review_waiting: "Its review is about to start",
		review_queued: "Waits for a free reviewer",
		review_reviewing: "An agent is reviewing it",
		review_rechecking: "An agent is checking what became of the findings",
		review_clean: "The review found nothing that keeps it from being merged.",
		review_outdated: "The review is older than the last change.",
		review_answered: "Its agent answered these. They are checked again",
		review_returned_findings: "Its agent is working on what came back",
		review_returned_failed: "Its agent is looking at the failed checks",
		review_returned_conflict: "Its agent is resolving the conflicts",
		review_blocking: (count: number) => (count === 1 ? "1 thing to fix first" : `${count} things to fix first`),
		review_remarks: (count: number) => (count === 1 ? "1 remark" : `${count} remarks`),
		review_shown: "How it was shown:",
		review_checked: "What the reviewer looked at",
		review_byHand: "Try by hand:",
		review_answers: "Its agent's answer:",
		review_answer_failed: "Its agent on the failed checks:",
		review_answer_conflict: "Its agent on the conflicts:",
		review_before: "The review before this, and its agent's answer",
		openReview: "Open the review",
		sendBack_often:
			"It went back to its agent twice already. Read what is left, then send it back again or decide yourself.",
		sendBack_note: "Its agent goes on with it in the same session. After that it is reviewed again.",
		sendBack_ended: "Its agent stopped before it was done with this.",
		sendBackNote: "Note for the agent (optional)",
		sendBack: "Send back again",
		sendBackWith: "Send back to its agent…",
		sendBackWhat: "What should it change or add?",
		sendBackOnce: "Send back",

		reviewTrouble_project: "The board lives in no project any more.",
		reviewTrouble_place: "The board's Settings don't say where agents work.",
		reviewTrouble_queuer: "Whoever this review was for may not use the machine any more.",
		reviewTrouble_setter:
			"Whoever set where agents work may not use the machine any more. Save those settings again.",
		reviewTrouble_machine: "The machine could not be used.",
		reviewTrouble_clone: "The repository folder is no git clone that can be used:",
		reviewTrouble_fetch: "git fetch failed.",
		reviewTrouble_base: "It goes into a branch whose name agents can't be given:",
		reviewTrouble_head: "After a fetch, the clone still doesn't have this:",
		reviewTrouble_model: "The project doesn't offer the model for reviews. Look at the board's Settings.",
		reviewTrouble_session: "Its session could not be started.",
		reviewTrouble_agent: "The reviewer's session failed twice.",
		reviewTrouble_silent: "The reviewer stopped without a report.",
		noReviewNow: (pull: number) =>
			`#${pull} can't be reviewed now: that is under way, done already, or its agent is still at work.`,
		reviewChanged: (pull: number) => `#${pull} has another review than the one you read. Look at it again.`,
		noSendBack: (pull: number) => `#${pull} doesn't wait for you to send it back any more.`,
		notReviewing: (pull: number) => `This session does not review #${pull}, or that review is over.`,
		noSuchPull: (pull: number) =>
			`#${pull} is not among the open pull requests the board knows. Refresh it and look again.`,

		list_remains: "Left on the machine",
		remainsHint:
			"Worktrees that nobody works in. The board removes one by itself once its pull request is merged and nothing would be lost.",
		remainsOf: (issue: number, repo: string) => `#${issue} in ${repo}`,
		remainsAt: (folder: string) => `Its worktree is ${folder}`,
		remainsChecked: (hours: number) =>
			hours < 1
				? "Checked less than an hour ago"
				: hours < 48
					? `Checked ${hours} h ago`
					: `Checked ${Math.floor(hours / 24)} days ago`,
		remainsMore: (count: number) => `and ${count} more`,
		remainsBusy: (issue: number) =>
			`What #${issue} left can't be looked at or removed now: its agent goes on with it, or it is being removed already.`,
		remainsHalf: (issue: number) =>
			`A removal of what #${issue} left was cut short, and nobody is at it now. "Left on the machine" says what to do.`,
		remainsPartly: (issue: number) =>
			`A removal was cut short in the worktree of #${issue}, so files are missing. Throw it away first, then queue the issue again.`,
		machineThere: (issue: number) =>
			`The project has the machine of #${issue}, so the board can look there. Throw the work away instead.`,
		remainsGoing: (issue: number) => `The worktree of #${issue} is being removed. Queue it again once that is over.`,
		remainsNone: (issue: number) => `#${issue} has nothing left on a machine that you could remove.`,
		remains_asked: "Being checked",
		remains_pressed: "About to be removed",
		remains_removing: "Its worktree is being removed",
		remains_branch: "Its worktree is removed. Its branch goes next",
		remains_sessions: "Its worktree and branch are removed. Its sessions are being archived",
		remains_told: "Removed, but for its branch",
		remains_due: "About to be cleaned up",
		checkAgain: "Check again",
		throwAway: "Throw away…",
		throwAwayLabel: (issue: number) => `Throw away what #${issue} left`,
		checkAgainLabel: (issue: number) => `Check again what #${issue} left`,
		throwAsk: (issue: number) => `Throw away the work on #${issue}?`,
		throwWhat: (folder: string, branch: string) =>
			`This removes the folder ${folder} and the branch ${branch} from the machine. Neither can be brought back from here. What is on GitHub stays.`,
		throwLooking: "Looking at what is in it",
		throwLost: "This would be lost:",
		throwNothing: "Nothing would be lost but build output: all else is committed and on GitHub.",
		throwBarred: "This can't be thrown away from here:",
		throwOld: "What you were shown was more than 10 minutes old, so nothing was removed. This is what is there now.",
		throwAnyway: "Throw it all away",
		throwNow: "Throw away",
		forget: "Forget…",
		forgetLabel: (issue: number) => `Forget what #${issue} left`,
		forgetAsk: (issue: number) => `Forget the work on #${issue}?`,
		forgetWhat: (folder: string, branch: string) =>
			`The project no longer has the machine it is on. The folder ${folder} and the branch ${branch} stay there as they are, and the board won't know of them any more. The issue can then start afresh.`,
		forgetNow: "Forget it",

		why_unmerged: (_count: number, _detail: string) =>
			"No pull request of it was merged, so it stays until you throw it away.",
		why_openPull: (_count: number, pull: string) =>
			`Its pull request #${pull} is not merged, as far as the board knows.`,
		why_closed: (_count: number, pull: string) =>
			`Its pull request #${pull} was closed without being merged, so it stays until you throw it away.`,
		why_soon: (_count: number, pull: string) =>
			`Its pull request #${pull} was merged. The board cleans up a few minutes after that.`,
		why_otherPull: (_count: number, pull: string) =>
			`Its pull request #${pull} is from another branch than this one.`,
		why_busy: (_count: number, _detail: string) => "An agent or a reviewer was still at work on it.",
		why_queuer: (_count: number, _detail: string) =>
			"Whoever this runs for may not use the machine any more. Press Check again if you may.",
		why_setter: (_count: number, _detail: string) =>
			"Whoever set where agents work may not use the machine any more. Save those settings again, then press Check again.",
		why_project: (_count: number, _detail: string) => "The board lives in no project any more.",
		why_machine: (_count: number, _detail: string) => "The machine could not be used:",
		why_noMachine: (_count: number, _detail: string) =>
			"The project no longer has the machine it is on. If you add that again, it counts as another one.",
		why_clone: (_count: number, _detail: string) => "The repository folder is no git clone that can be used:",
		why_taken: (_count: number, found: string) =>
			`Its folder is not this run's worktree on its branch any more: ${found}.`,
		why_cut: (_count: number, _detail: string) =>
			"A git command was cut short in it, or is still at work. Make sure that none is at work there. Then these commands clear it:",
		why_halfMade: (_count: number, _detail: string) =>
			"git was cut short while it made this worktree, and no agent has worked in it. This command deletes the folder with everything in it. Run it on the machine if you need nothing there:",
		why_listed: (_count: number, _detail: string) =>
			"Its folder is gone, but git still lists it. If it is on a drive that isn't connected, connect that. Else these commands have git forget every worktree whose folder is missing:",
		why_away: (_count: number, folder: string) =>
			`Its folder is not there, and neither is ${folder} around it. If that is on a drive that isn't connected, connect it. If you deleted it, make it again as an empty folder. Then press Check again.`,
		why_moved: (_count: number, folder: string) => `Its worktree is at ${folder} now.`,
		why_gone: (_count: number, _detail: string) => "Its folder is gone already. Only its branch is left.",
		why_locked: (_count: number, _detail: string) => "Someone locked it with git worktree lock.",
		why_inner: (count: number, _detail: string) =>
			count === 1 ? "Another worktree is inside its folder:" : `${count} other worktrees are inside its folder:`,
		why_submodule: (count: number, _detail: string) =>
			count === 1
				? "It has a submodule, whose folder git doesn't look into:"
				: `It has ${count} submodules, whose folders git doesn't look into:`,
		why_repository: (count: number, _detail: string) =>
			count === 1
				? "Another repository is inside it, which may have work that is nowhere else:"
				: `${count} other repositories are inside it, which may have work that is nowhere else:`,
		why_refs: (count: number, _detail: string) =>
			count === 1
				? "git keeps a ref for this worktree alone, whose commits may be nowhere else:"
				: `git keeps ${count} refs for this worktree alone, whose commits may be nowhere else:`,
		why_modules: (count: number, _detail: string) =>
			count === 1
				? "git keeps a submodule's repository for this worktree alone, whose commits may be nowhere else:"
				: `git keeps ${count} submodules' repositories for this worktree alone, whose commits may be nowhere else:`,
		why_readOnly: (count: number, _detail: string) =>
			count === 1
				? "git could not empty this folder, as it is closed to changes. The command opens it:"
				: `git could not empty these ${count} folders, as they are closed to changes. The command opens them:`,
		why_tooMany: (count: number, _detail: string) =>
			`${count} files in it are not on GitHub or not known, which is too many to go through. Look at it on the machine.`,
		why_unsure: (_count: number, _detail: string) => "The board could not tell what is in it. git said:",
		why_commits: (count: number, pull: string) =>
			pull === ""
				? count === 1
					? "1 commit not on GitHub:"
					: `${count} commits not on GitHub:`
				: count === 1
					? `1 commit that its pull request #${pull} doesn't have:`
					: `${count} commits that its pull request #${pull} doesn't have:`,
		why_unknownCommits: (_count: number, _detail: string) =>
			"The board can't tell whether all its commits are on GitHub.",
		why_changed: (count: number, _detail: string) =>
			count === 1 ? "1 file not committed:" : `${count} files not committed:`,
		why_hidden: (count: number, _detail: string) =>
			count === 1
				? "1 file marked so that git hides its changes:"
				: `${count} files marked so that git hides their changes:`,
		why_ignored: (count: number, _detail: string) =>
			count === 1 ? "An ignored file the board doesn't know:" : `${count} ignored files the board doesn't know:`,
		why_special: (count: number, _detail: string) =>
			count === 1
				? "A pipe, socket or device, which git never names:"
				: `${count} pipes, sockets or devices, which git never names:`,
		why_branchUsed: (_count: number, _detail: string) => "Its branch is checked out here too, so the branch stays:",
		why_partly: (_count: number, _detail: string) => "A removal was cut short, so files may be missing from it.",
		why_broken: (_count: number, _detail: string) =>
			"A removal was cut short, and git no longer calls the folder a worktree. The board leaves it alone. If you need nothing in it, run this on the machine, then press Check again:",
		why_git: (_count: number, _detail: string) => "git refused, or could not finish:",
		why_branch: (_count: number, _detail: string) => "Its folder is removed, but git could not delete its branch:",
		why_branchStays: (_count: number, branch: string) =>
			`Its folder is removed. Its branch ${branch} is still there: it moved on, is in use, or another person pressed. The board has let go of it, and the issue can start afresh. This note goes in a day.`,
		why_different: (_count: number, _detail: string) =>
			"Nothing was removed: it is not what you were shown any more. Look at it again.",
		why_late: (_count: number, _detail: string) =>
			"Nothing was removed: too much time passed since the press. Look at it again.",

		coordinator: "Coordinator",
		coordinatorNote:
			"An agent that answers questions about this whole board and changes nothing: what needs you, what to do next, why something is stuck.",
		coordinatorAfresh: "Start afresh",
		coordinatorAfreshNote:
			"Archives its session and opens a new one. Nothing is lost: all it knows is on the board and on GitHub.",
		coordinatorNone: "This board has none yet. Press Coordinator at the top of the board.",
		coordinatorNeedsProject: "The coordinator needs a project: this board lives in none. Make a board in a project.",
		coordinatorNeedsEditor: "The coordinator gets a session in the project, so you need to be an Editor there.",
		coordinatorNeedsModel:
			"The project offers neither Claude Opus 5.6 nor Claude Sonnet 5.6, and the coordinator needs one of them. Add one to the project.",
		coordinatorArchived:
			"The coordinator's session is archived, and you may not bring it back. An Editor of the project can.",
		coordinatorOver: "The board changed while its coordinator was being made. Press again.",
		coordinatorFailed: (why: string) => `The coordinator could not be started. Press again to go on. Pi said: ${why}`,

		merge: "Merge",
		mergeLabel: (pull: number) => `Merge #${pull}`,
		mergeAsk: (pull: number, base: string) => `Merge #${pull} into ${base}?`,
		mergeWhat: (commit: string) => `This makes a merge commit of ${commit} on GitHub. It can't be undone from here.`,
		mergeAnyway: "Merge anyway",
		mergeChanged: "It changed while you were looking.",
		lookAgain: "Look again",
		against_atWork: "Its agent is still working on it.",
		against_unreviewed: "Nobody reviewed it.",
		against_outdated: "The review is older than the last change.",
		against_blocking: "The review found things to fix first.",
		against_noChecks: "No checks ran.",
		against_byHand: "There is something to try by hand first.",
		merge_asked: "Checking it once more before it is merged",
		merge_sent: "Asking GitHub to merge it",
		merge_done: "Merged",
		mergeUnderWay: (pull: number) => `#${pull} is being merged already.`,
		mergeSkipped: "Skipped checks:",
		mergeByHand: "The reviewer suggests trying:",
		checksUnclear:
			"The board can't tell whether its checks passed: it has too many, or GitHub counts them otherwise. Look at them on GitHub.",
		barred_blocked: "GitHub's rules for this branch don't allow the merge yet.",
		barred_behind: "GitHub wants the newest changes of its base in it first.",
		barred_unstable: "GitHub says that a check did not pass.",
		mergeProblem_closed: "Not merged: it is not open any more.",
		mergeProblem_moved: "Not merged: it changed after you looked. Look at it again.",
		mergeProblem_base: "Not merged: it goes into another branch now. Look at it again.",
		mergeProblem_draft: "Not merged: it is a draft.",
		mergeProblem_held: "Not merged: it is on hold.",
		mergeProblem_conflict: "Not merged: it has conflicts.",
		mergeProblem_unclear: "Not merged: the board can't tell whether its checks passed. Look at them on GitHub.",
		mergeProblem_running: "Not merged: its checks are still running.",
		mergeProblem_failed: "Not merged: GitHub could not be reached. Try again.",
		mergeProblem_checks: "Not merged: a check failed.",
		mergeProblem_frozen: "Not merged: its branch is frozen.",
		mergeProblem_unknown: "Not merged: GitHub doesn't know yet whether it can be. Try again in a minute.",
		mergeProblem_blocked: "Not merged: GitHub's rules for this branch don't allow it yet.",
		mergeProblem_behind: "Not merged: GitHub wants the newest changes of its base in it first.",
		mergeProblem_unstable: "Not merged: GitHub says that a check did not pass.",
		mergeProblem_changed: "Not merged: its review or something else changed since you looked. Look at it again.",
		mergeProblem_person: "Not merged: whoever pressed may not merge here any more.",
		mergeProblem_late: "Not merged: too much time passed since the press. Look at it again.",
		mergeProblem_noAnswer:
			"GitHub gave no answer, and it is still open. Look at it on GitHub before you press again.",
		mergeProblem_refused: "GitHub did not merge it:",
		mergeProblem_denied: "Not merged: this Pi's GitHub login may not merge here.",
		mergeProblem_missing: "Not merged: GitHub no longer has it, or this Pi's login may not see it.",
		mergeProblem_login: "Not merged: gh is signed out on Pi's machine. Run: gh auth login",
		mergeProblem_program: "Not merged: the gh program is not installed on Pi's machine.",
		mergeProblem_limited: "Not merged: GitHub's rate limit is used up. Try again in a few minutes.",
	},
});
