# Issue Crunch

Tracks a project's GitHub issues, pull requests and CI on a live board.

These are the first four of five steps: the board, triage, coding agents, and reviews and merging. Of the fifth, the coordinator,
this is the first part: it answers questions and changes nothing.

## What it adds

- **Issue board** (kind `ferro.issue-crunch.board`): one GitHub repository's open issues, pull requests and epics. It
  shows what needs someone first, then what is in progress and what could start, with the rest folded away, or the same
  rows by epic. Every row links to GitHub.
- **Triage**: agents judge the issues you pick, and you approve what should change on GitHub.
- **Coding agents**: queue the issues that are ready, and each one is built in a worktree and a session of its own.
- **Reviews and merging**: another agent reviews each of their pull requests, what has to be fixed goes back to them, and you
  merge from the board.
- **Clean-up**: once a pull request is merged and nothing would be lost, its worktree, branch and sessions go by themselves. What
  stays is listed with why, and you can throw it away.
- **Coordinator**: one agent for each board that you can ask about the whole project, in place of reading the board yourself.
- Make one from **+ New** in a project or a session, then name its repository (`owner/name`).

## Where each row goes

| List | What is in it |
| --- | --- |
| Needs you | Agents that wait for your answer, failed or stalled, then open pull requests that are reviewed, ready to merge, need changes, have conflicts, failed their checks or their review, or that GitHub's rules don't let through yet |
| Working now | Issues that agents are building, drafts, and pull requests that are in review, back with their agent, being merged, or whose checks are running |
| Up next | The queue, in the order it starts |
| Ready to start | Issues labelled `ready-for-agent` that nothing blocks |
| Probably finished | Issues merged into a side branch that has since reached the default branch, and epics whose sub-issues are all closed |
| Blocked by another issue | Issues with an open blocker, by GitHub's own issue dependencies |
| Merged into another branch | The work is merged, but only into an epic's or a release's branch |
| On hold | Pull requests whose title, branch or label says `hold`, `no-merge` or `do not merge`, and those that a freeze holds back |
| Marked for a person, Needs information | Labelled `ready-for-human` or `needs-info` |
| Not triaged | Everything else |
| Left on the machine | Worktrees that nobody works in, with why each is still there. See **Clean-up** |

An issue with an open pull request shows once, as the pull request. An epic with open sub-issues is a heading in the
epic view, not a row. A decision, a device or a hold that you applied from triage shows under **Marked for a person**, with
its question.

## One issue alone

A link in the coordinator's answer opens the board at that one issue or pull request, in the same tab, with nothing around it: its
row with every button it has in the lists, what triage found, the whole review, and what is left of it on the machine. Nothing is
folded away.

- **An issue with a pull request** comes with that, and a pull request with its issues. An epic comes with its open issues.
- **Triage 1 issue** starts triage on just this one.
- **One that isn't on the board**, as it is closed or merged, says so and links to GitHub.
- **Whole board** leads to all the rest. The rows still link to GitHub.
- Its address is the board's with `/-/` and the number at its end, such as `…/-/1300`.

## Freeze

The top of the board always says whether pull requests may be merged into the default branch. While a release is being cut,
nothing should be: press **Freeze** there, or turn on **main is frozen** in the board's Settings (it names your branch). Until
someone presses **Unfreeze**:

- Pull requests into that branch that could be merged move from **Needs you** to **On hold**, marked as frozen.
- The board merges nothing into that branch: there is no **Merge**, and one pressed just before is refused.
- Conflicts, failed checks and findings of a review stay under **Needs you**. Reviews and fixes go on meanwhile.
- Pull requests into other branches, such as an epic's, are not affected.

It doesn't stop anyone from merging on GitHub. Naming another repository ends the freeze.

## Triage

1. **Triage…** turns on picking: a checkbox on every issue, one for a whole list, at most 40 at once.
2. The issues go out in batches of up to four, those of one epic together, each to a session in the project the board
   lives in. Two sessions run at once on the whole Pi. The others wait, also through a restart.
3. Each agent reads its issues and the code, and reports a verdict with evidence.
4. A verdict that would close an issue gets a second look by another model. When the two differ, you see both.
5. **Triage results**, above everything else, shows each verdict with one button that does what it says, and **Dismiss**.
   A close shows the comment it posts, word for word.

| Verdict | Applying it |
| --- | --- |
| Done | Closes the issue as completed, with the comment |
| Obsolete, Duplicate | Closes it as not planned, with the comment |
| Ready for an agent | Labels it `ready-for-agent` |
| Needs a decision, Needs a person | Labels it `ready-for-human` |
| Needs information | Labels it `needs-info` |
| On hold | Changes nothing on GitHub: the board remembers it |
| Not sure | Nothing to apply |

**Change verdict…** lets you give your own verdict instead, and **Set a verdict…** does so where the agents came to none.
Pick the verdict, edit the text, and press the button that says what happens. There is no second look.

- A close needs a reason, which is part of the comment it posts. For the other verdicts the text is a note: it stays on the
  issue's row on the board until its label is taken off on GitHub.
- If GitHub refuses, your verdict stays with the problem beside it, and **Try again** sends it again.
- What the agents found stays beside it, and **Copy results** copies both.

A label takes the other triage labels off (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`) and no other.

- **Models:** the board's Settings choose one for triage and one for the second look. With none chosen, triage takes the
  first of MiniMax M4, Claude Sonnet and Claude Haiku that sessions in the project are offered, and the second look Claude
  Sonnet or Claude Opus; with none of them offered, the project's default.
- **A session that fails** hands its other issues once to a session on the second look's model. One that stops without
  reporting everything is reminded once, and so is one that says nothing for 20 minutes. After that its issues show as
  without a verdict. One that a person stops is not reminded.
- **Sessions are never removed.** A finished one is archived: **Open the session** brings it back so you can read it. One
  that failed or stopped early stays where it is.

## Coding agents

First say where agents work, under **Coding agents** in the board's Settings: **Set up** on the board leads there. Until then
the board offers no **Queue**.

For a repository the plugin knows (`recipes/`), the settings are filled in already: read them and press **Save**. Nothing
counts before that. To add another repository, put a file like `recipes/example.json` beside it and name it in `recipes.ts`.

| Setting | Meaning |
| --- | --- |
| Machine | One of the project's machines that you may use. It needs `git` 2.31 or newer, and `sh`. The clean-up needs `git` 2.36 |
| Repository folder | The clone that the worktrees come from, as a full path |
| Worktrees folder | Each issue gets `<folder>/<issue>`. A full path outside the repository folder, without a colon |
| Agents at once | 1 to 4 |
| Setup script | Runs with `sh -e` in a new worktree, for at most 15 minutes, with `CRUNCH_REPO` (the repository folder), `CRUNCH_WORKTREE` and `CRUNCH_ISSUE`. Check here what the project needs, such as free disk space: if the script fails, the end of its output is shown |
| Checks | What an agent runs before it opens a pull request, as text |
| Notes for agents | More lines for their brief |
| Model | With none chosen, Claude Opus 5.6, or Claude Sonnet 5.6 where that isn't offered. With neither, nothing can be queued |

1. **Queue** an issue under **Ready to start**. If it builds on an epic's branch, its row says so. **Move to top** and
   **Remove** change the queue.
2. With a slot free, the board looks at GitHub once more. An issue that closed, got blocked or got a pull request meanwhile
   leaves the queue, and the board says why.
3. The server runs `git fetch origin`, makes a worktree on the new branch `crunch/<issue>-<title>`, and runs the setup script.
   If that branch exists here or on GitHub, the new one is called `…-2`, and so on up to `-9`.
4. A session in the board's project gets the brief and does the work. It ends with a report:

| The agent reports | What happens |
| --- | --- |
| A pull request | The board asks GitHub whether it is open, from this branch, into this base, and closes the issue. If not, the agent is told what is wrong. Its row then links to the session, and says what was checked and what you must still check |
| Something in its way, or a decision | It shows under **Needs you**. Your answer goes to the same session, before the rest of the queue. It counts only for the question you read: if the agent asks something else by then, you read that first |
| That the work is there already | A triage result, for you to apply or dismiss |

- **Any report frees the slot.** You can also talk to the agent in its session: it then counts as working again.
  If it then rests without a new report, its last question is open again.
- **An agent that stops without a report** is reminded once, then shown as stalled. One whose session fails is told once, a
  minute later, to go on.
- **A run that fails pauses the queue**, so a full disk or a used-up plan doesn't fail one issue after another. Press
  **Resume** when it is mended.
- **A busy agent is never stopped by the board.** After 3 hours its row says how long it has been working.
- **Stop** ends the session's work and keeps the worktree. **Queue again** goes on in the same worktree and branch, with a new
  session that is told so. An answer that could not be delivered goes to the same session. If the setup script had not finished, it runs again from its start.
- **The board never resets or overwrites anything on the machine, and removes only what is under Clean-up below.** Each time, it
  asks git there whether the folder is a worktree of this clone on the run's branch. If it is anything else, or git was cut
  short in it, or its branch is someone else's, the run fails, and says what is there and what you can do.
- **A run goes on where its worktree is**, on that machine and from that clone, even if the settings say something else by now.
  New ones go where the settings say.
- **If you removed the worktree**, it is made again on the run's branch, or on the pushed one if the branch is gone here.
- **A run with something on the machine stays known** until that is gone, also after its issue closed. If you reopen the issue and
  queue it, the work goes on there. To start afresh, throw it away first.
- **Naming another repository** forgets where agents work, the queue and the reviews. What the runs left on the machine stays in
  the list. Agents at work go on, but can't report. Reviewers are stopped, also when the board is deleted.
- **Deleting the board forgets all of it**, and what is on the machine stays there. Clean up first.

## Reviews

1. Once GitHub shows an agent's pull request as open, not a draft, without conflicts and with no check running or failed, a new
   session reviews it. "No checks ran" counts too, a moment later, and the reviewer is told.
2. The reviewer works in the repository folder, which the server fetches first. It reads the change from git and changes
   nothing. It reports what it found: things that block the merge, and remarks.
3. **Nothing blocks it:** the pull request shows under **Needs you** as reviewed.
4. **Something does:** it goes back to the agent that wrote it, in its own session, before the rest of the queue. The agent fixes
   it or says why it is wrong. Then a shorter review checks each point and what was added.
5. **Failed checks and conflicts** go back the same way, without a review.
6. **Twice, then you:** findings go back twice at most, and so do failed checks and conflicts together. The next time the pull
   request waits for you, with **Send back again** and a field for a note. That starts the count again. The count goes by issue,
   so another pull request for the same issue doesn't start it anew.

- **Evidence:** the pull request's text needs a part `## Evidence`, or the board doesn't take the agent's report. For a change that
  people can see, that is pictures before and after, from each kind of device it affects. The reviewer looks at them, and what is
  missing blocks the merge like any other finding.
- **Send back to its agent…** is there while an agent's pull request waits and nothing else sends it back. You say what is missing;
  the agent goes on in its session, and the pull request is reviewed again.
- **A review counts for one commit**, and for the branch the pull request goes into. When it changes, the board says so. An
  agent's pull request then gets another look by itself. A reviewer that reports on an older commit is told the new one.
- **If you put a pull request into another branch**, that is another change: it gets a whole review again, by the model for
  reviews. Its agent is told the new branch, and never to change it.
- **What the agent answered** shows with what it answered: a finding, a failed check or a conflict. Once there is a newer review,
  the one before it and its answer are a press away.
- **Review** is there on every other open pull request that isn't a draft. What is found shows on the board and goes back to
  nobody. It needs a place where agents work, and Use on that machine.
- Two reviews run at once on the whole Pi, apart from the agents that build.
- **Models:** the board's Settings choose one for the review and one for the check after changes. With none chosen, Claude Opus
  5.6 reviews, and Claude Sonnet 5.6 checks, or the review's model where Sonnet isn't offered. If that isn't offered either,
  the review fails and says so: nothing else reviews.
- **A reviewer that fails** gets one more session. One that stops without a report, or says nothing for 20 minutes, is reminded
  once. After that the board shows **Review failed** with **Review again**.
- If the agent's session fails or is stopped while it works on what came back, **Queue again** or **Send back again** sends it
  the same points once more. If your answer to a question did not reach it, only **Queue again** is there: it delivers that
  first.
- **Nothing is posted on GitHub:** no comment, no approval, no label.

## Merging

**Merge** is there on every open pull request that can be merged, for people with the Merge right. It opens a question that names
the branch and all that speaks against it: nobody reviewed it, the review is older than the last change, something to fix is
left, no checks ran, or its agent is still at work. The button then says **Merge anyway**. It also shows what the reviewer
suggests to try, which holds up nothing, and names the checks that were skipped.

- **One press merges at most once**, and only just what you saw: that commit, that branch, that review, and what the question
  said. If a review comes in after your press, whatever it found, nothing is merged and you look again. It makes a merge commit.
  The branch stays.
- **The server checks everything twice**, when you press and again just before it asks GitHub: that the pull request is open, no
  draft, not on hold and not changed, has no conflict and no check running or failed, that GitHub says it may be merged, and that
  its branch isn't frozen. If one of these fails, nothing is merged and the row says why.
- **The last look has an order:** first whether you may still merge, then GitHub, then in one step the freeze, the review and
  the agent's work. The request to GitHub follows at once.
- **Checks are counted one by one.** Of each workflow's check the newest run counts, so one that was cancelled for a later one is
  no failure. A workflow that is still under way counts as running, and so does everything while GitHub's checks are of an
  older commit. A workflow run that failed before it had a check counts as failed.
- **They count as passed only when GitHub's own word for them says so too.** If that differs, or there are more than 100 checks or
  50 workflow runs and apps, the board can't tell. Such a pull request is under **Needs you**. It is not merged, and an agent's
  does not go back to it.
- Just after a push or another merge, GitHub needs a moment to know whether a pull request can be merged. The server waits for
  that, up to about half a minute.
- **If GitHub's answer gets lost**, the server asks whether the merge went through. It never sends it a second time.
- Presses are done one after another. After each one the board looks at GitHub at once, as others may conflict now. A press that
  waited for more than 10 minutes, as after an outage, is not carried out.

## Clean-up

Every finished issue leaves a worktree, a branch and its sessions. The board removes them by itself only for a run whose pull
request is merged, and only when all of this holds, asked right before:

1. GitHub says that the pull request is merged, for at least 10 minutes, and that it is from the run's branch.
2. No agent or reviewer of it is at work, and nothing of it is in the queue.
3. git says that the folder is the run's own worktree, whole and on its branch, and not locked. The branch is checked out nowhere
   else.
4. The merged pull request has all its commits.
5. No file is changed, staged or untracked, whatever the clone is set to hide, none is marked so that git hides its changes, and
   none is other than it was committed because a filter of the clone changes it before git looks.
6. Every ignored file is a link, or known build output or cache by its own name or its folder's. The list is in `throwaway.ts`.
   Anything else, such as an ignored `ledger.csv`, keeps the worktree and is named.
7. No other repository is inside, in build output neither: no worktree, no `.git`, no bare repository, and none of Mercurial or
   Jujutsu. The one exception are the packages that Xcode downloads into `SourcePackages` of a build folder: a checkout, together
   with the one bare repository of its name. git names no repository in a folder, so `find` looks for them.
8. It has no submodule, checked out or not: git says nothing of files in its folder. And git keeps nothing for this worktree alone:
   no ref under `refs/worktree`, and no submodule's repository.
9. No folder is closed to changes, as git could not finish then.

Then the board stores that it removes this worktree, and nothing can start in it any more. It looks at all of it once more, and
lets git remove the worktree, without force. After that it deletes the branch, if that is still at the same commit, archives the
sessions, and forgets the run. The branch on GitHub stays. A link goes, and what it leads to is not touched.

**In doubt it keeps.** An answer from git that is missing, late or unexpected is a reason to keep. **Left on the machine**, folded at
the end of the board, shows each worktree with why it is still there. The board looks again once a day, or after an hour when the
machine could not be used or an agent was still at work. **Check again** looks now.

**Throw away…** is there for runs that failed, stalled, were stopped or kept, and for those whose pull request was closed.

- It looks first and shows what would be lost: files not committed, commits on no branch of GitHub, ignored files the board doesn't
  know, each with the first 20 names and the count. An ignored folder is shown by the files in it. Looking changes nothing.
- **The press counts for just that.** The server looks at all of it again, twice. If a file or a commit is there that you were not
  shown, if one is gone, or if one of them was written to since, nothing is removed and you look again. The same if an agent
  worked there in between. What you were shown is good for 10 minutes: after that the board shows what is there now.
- Then the worktree, the branch and the run are removed, and the sessions archived. The issue can start afresh.
- It is not possible while an agent works in it, for a folder that isn't the run's own, and for one that is locked, or has another
  repository, a submodule, a closed folder or more than 20,000 such files in it.
- It is for people only, with the Code right and Use on the machine. The server checks that at the press, and again before each
  command.

**When it goes wrong:**

- After a restart the board looks at what is really there, and goes on from that.
- A removal that was cut short may leave a folder that git no longer calls a worktree. The board doesn't touch that again. It names
  the folder, what git said, and the commands that clear it. Once you ran them, press **Check again**, and it does the rest.
- If only files are missing, the worktree stays. No agent is sent there again, and you can throw it away.
- If a branch moved on or is in use when its turn comes, or another person had pressed, it stays. The list says so for a day, or
  until you press **Dismiss**. The run is forgotten, so the issue can start afresh, on another branch.
- **If the project no longer has the machine**, nobody can look there. **Forget…** then lets go of the run, and its issue can start
  afresh. No machine is asked anything: the folder and the branch stay where they are.
- If you remove a worktree yourself, the board forgets its run once the issue is closed or the pull request merged, and git doesn't
  list the folder any more. Its branch stays. While the issue is open the run stays known, as **Queue again** can make the
  worktree anew on its branch.

**These are the only two commands that delete something on a machine:** `git worktree remove` and `git branch -D`. `--force` is
used only for a press on **Throw away…** that showed files not committed. Both are in `removal.ts`.

## Coordinator

**Coordinator**, at the top of the board, opens a session with an agent that knows the board. Ask it "What needs me?", "What should I
do next, and why?", "Why is #42 stuck?" or "What happened today?". It begins with a short overview.

- **It changes nothing:** not on the board, not on GitHub, not in the code. It says where on the board you do it yourself.
- **There is one for each board**, for all who may use it. The button opens the one there is. It makes one if there is none or if it
  was removed, and brings back an archived one. If making one was cut short, the next press goes on with the same session.
- **Start afresh**, in the board's Settings, archives that session and opens a new one, such as when its answers get worse or after an
  update of this plugin. Nothing is lost: all it knows is on the board and on GitHub.
- **It works** in the repository folder on the machine where agents work, with the `write` and `edit` tools off. While nobody has said
  where agents work, it works where the project's sessions do.
- **Model:** Claude Opus 5.6, or Claude Sonnet 5.6 where that isn't offered. With neither there is no coordinator, and the board says
  so. You can choose another one in its session.
- **Its rules** are instructions of its own session (`coordinator-rules.ts`). They are part of every request to its model, so they
  hold however long you talk. You can read and change them in the session's Settings.
- **Its links lead to the board**, whatever host name you use Pi on: see **One issue alone**. Copied out of Pi, they open GitHub.
- It needs the Code right, Editor in the project and, once the board says where agents work, Use on that machine.
- **Naming another repository, or deleting the board,** lets go of it. Its session stays as it is, as it holds your conversation.

## Rules

- **GitHub owns everything.** The board keeps a copy, and changes something there only when a person applies a verdict or presses
  Merge.
- It looks every 2 minutes, whether or not anyone has it open, and at once on **Refresh**. After GitHub's rate limit it
  waits 15 minutes.
- It uses the `gh` program on Pi's machine and the login active there. All of that is in `github.ts`, so a GitHub App
  can replace it.
- Read (Viewer) shows a board and refreshes it. Edit (Editor) names its repository. Triage (Editor, people only) starts
  sessions, applies verdicts, gives your own and dismisses them. Freeze (Editor, people only) freezes the default branch and
  unfreezes it. Code (Editor, people only) sets where agents work, queues issues, answers and stops agents, asks for reviews,
  sends pull requests back, opens the coordinator, and checks or throws away what is left on the machine. Merge (Editor, people only) merges them. Starting sessions also needs Editor in the project.
- **Commands run on a machine only for people who may use it.** Setting where agents work, queueing, answering, asking for a
  review, sending back and throwing away need Use on the machine in the project. The server checks who queued and who set the script again before each command.
- **GitHub's text never reaches a command or a brief.** A branch gets only the `a-z0-9-` of an issue's title, and a base branch
  with other characters than letters, digits and `._/-` is refused.
- A verdict is taken only from the session that was given the issue, and a review only from the session that was given the pull
  request.
- **What one agent says reaches another as a quoted claim**, never as an instruction, and the page shows it as plain text.

## Limits

- It reads up to 1,000 open issues and 100 open pull requests, and the 100 newest merges into side branches. Reviews and Merge
  reach only those pull requests.
- A pull request counts as closing an issue only when it says so: "Closes #1" in its text or "(#1)" in its title.

- Triage and coding agents need a project: a board that lives in none can't start them.
- **PATH on a machine over SSH:** Pi starts without a login shell there, so commands get the short PATH that `sshd` gives, often
  without `/opt/homebrew/bin` or `/usr/local/bin`. That holds for the setup script and for the agent's own commands, `gh` too.
  Set PATH at the start of the setup script, and name the line to run first in **Notes for agents** and **Checks**. A git
  filter the repository needs, such as `git-lfs`, has to be on that short PATH: git itself runs before any script.
- A coding agent and a reviewer have the machine's `gh` login. Only their briefs stop them from merging, or from pushing
  elsewhere.
- GitHub takes the expected commit of a merge, but not the expected branch. If someone points the pull request at another branch
  in the moment between the last look and the merge, GitHub merges it there.
- **The coordinator has the machine's `gh` login too**, and `bash`, which it needs to read. Only its rules keep it from merging or
  changing something, until this plugin has a GitHub App of its own.
- The board knows only the merges pressed on it and those of its agents' pull requests, the last 50. For others the coordinator asks
  GitHub.
- A link in an answer names the place the board lived in then. After you move the board to another project, or name another
  repository, press **Start afresh**: older links may then lead nowhere, or to that number in the new repository.
- A freeze belongs to one board. Another board on the same repository can still merge.
- A reviewer has the `write` and `edit` tools off, but keeps `bash`, as in triage.
- Everyone who can read a board can read where its agents work, the setup script too, and the names of the files that keep a
  worktree. Put no secrets in them.
- **An ignored file that appears in the moment between the last look and the removal** goes with the worktree: git itself looks
  once more for changed and untracked files, but not for ignored ones. With `--force` it looks for none.
- A file you were shown counts as the same while its length and its time are. One that was rewritten at equal length with its time
  set back is not noticed.
- What git calls unchanged counts as such if only its line ends or its text encoding differ from what was committed.
- Commits that are on no branch any more, as after `git commit --amend` or `git reset`, are not named: the record of them goes with
  the worktree.
- A process that an agent started and left running in its worktree counts as nobody at work.
- A pull request that is merged with a squash or a rebase counts like any other: its own last commit is what is compared.
- The setup script is stopped with its server or its run. What it started in the background and let go of may live on.
- A triage session has the `write` and `edit` tools off, but it keeps `bash`, which it needs for git and `gh`. That it
  changes nothing through `bash` rests on its brief alone, and `gh` there has the same login as the board.
- Where sessions are offered one model only, the second look is by that model too.
- Applying a label that the repository doesn't have changes nothing, and says so: create the label first.

## For agents

`ferro__issue_crunch__board`:

- `make({ workspace?, name, repo })` makes a board.
- `read({ board, lists? })` answers every list's count and the rows of the lists asked for. A row that triage left
  waiting for a person says for what (`waitsFor`) and the question or note. `frozen` says whether `defaultBranch` is
  frozen: pull requests that could be merged into it then have the stage `frozen`, in the list `held`.
  An issue that an agent builds has a `run`, with its stage, session and branch, and is in `needsYou`, `working` or `next`.
  `pausedBy` is the issue whose failure paused the queue (0: none). A pull request has its newest commit (`head`), and a `review`
  that says how its review stands. `left` counts what is left on machines, and `merged` are the last ten merges the board saw.
- `details({ board, number })` tells all the board knows of one issue or pull request: its row, why it is there, its triage, the
  agent's work, the review with every finding, what keeps it from being merged, what is left on a machine, and what belongs with it.
  `by` says whose words a text is. Long texts are cut until the answer is below about 3,000 tokens, and say so (`… [+n]`).
- `report({ board, issue, outcome, … })` is for the sessions that build issues.
- `review({ board, pull, head, findings, checked, byHand })` is for the sessions that review pull requests.
- `verdict({ board, issue, verdict, confidence, evidence, question?, duplicateOf? })` is for the sessions triage starts.

**A link to the board:** `https://github.com/<owner>/<name>/issues/<number>#board=<workspace>/<board>`, or `/pull/` in place of
`/issues/`. In any agent's answer, Pi's page opens that number on the board `<board>`, which lives in `<workspace>`. Anywhere else the
link opens GitHub. An agent doesn't know the host name a person uses Pi on, so it can't write the board's own address
(`board-link.ts`, `board-links.tsx`).

The board's own coordinator reads it with these two also where the board lives in another session.

No tool starts triage, applies a verdict, dismisses one, freezes the default branch, queues an issue, answers an agent, asks for a
review, sends a pull request back, merges one, throws work away or opens the coordinator.

## Work on it

Needs Node 26. `npm install --ignore-scripts`, then `npm run check`, `npm test`, `npm run test:page` (Chrome or Chromium;
`CHROMIUM_BIN` names another; a `*.page.ts` tests Pi's whole page). The tests run in a copy of this folder (`test/staged.ts` says
why), against stand-ins for GitHub: none of them reaches the real one. Those of the coding agents run the real `git` in temporary
folders.
