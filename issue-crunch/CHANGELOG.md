# Changelog

## [0.7.1]

- **A tap on an issue or pull request in the coordinator's answers opens it on the board**, in the same tab and on whatever host name
  you use Pi. Until now it opened GitHub.
- **One issue alone:** there the board shows just that one, with all that can be done with it: Queue, the answer to its agent, triage,
  the whole review, Send back, Merge, and what is left on the machine. An issue comes with its pull request, a pull request with its
  issues. "Whole board" leads to the rest.
- One that is closed or merged says so, with its link to GitHub.
- **A coordinator made by 0.7.0 keeps its old rules**, and so its links to GitHub, until you press "Start afresh" in the board's
  Settings.

## [0.7.0]

- **"Coordinator"**, at the top of the board, opens an agent you can ask about the whole project: what needs you, what to do next and
  why, why something is stuck, what happened today. It begins with a short overview. It changes nothing.
- There is one for each board. "Start afresh" in the board's Settings archives its session and opens a new one.
- **Agents can ask why:** a new tool, `details`, tells them all the board knows of one issue or pull request, in the page's own words.
  Reading a board also says how much is left on machines, and the last merges the board saw. From this version on it remembers those.
- Boards, triage, runs, reviews and settings from 0.6.3 keep what they have.

## [0.6.3]

- **Freeze** is at the top of the board now, beside a line that always says whether the default branch is open or frozen. Until now
  it could only be turned on in the Settings.

## [0.6.2]

- **What a reviewer suggests to try no longer holds up a merge.** The question before a merge shows the suggestion itself, and no
  longer says "Merge anyway" because of it.
- A change that only touches documents, comments, tests or tools gets no such suggestion any more.

## [0.6.1]

- **Evidence:** an agent's pull request has to show that it works. A change that people can see needs pictures in its text, before
  and after, from each kind of device it affects. Without an "Evidence" part the board doesn't take the agent's report.
- **The reviewer looks at the pictures.** Missing evidence keeps a pull request from being merged and goes back to its agent.
  "Try by hand" is only for what no test and no simulator can show.
- **"Send back to its agent…"** on every pull request that an agent of the board wrote and that waits: say what is missing, and it
  goes on in its session. Until now that was only there when a review or a check had found something.

## [0.6.0]

- **Clean-up:** once an agent's pull request is merged for ten minutes, its worktree, its branch on the machine and its sessions go
  by themselves. Until now the board never removed anything. It still does so only when nothing would be lost: all is committed
  and in the pull request, and every ignored file is known build output.
- **"Left on the machine"** lists every worktree that stays, with why: a file not committed, a commit that isn't on GitHub, an
  ignored file the board doesn't know. The board looks again once a day, and "Check again" looks now.
- **"Throw away…"** removes what a stopped, failed or closed piece of work left. It shows first what would be lost, and the press
  counts for just that, for 10 minutes: if anything is different by then, nothing is removed.
- **Other repositories** inside a worktree always keep it, in build output too, but for the packages that Xcode downloads.
- **"Forget…"** lets go of a run whose machine the project no longer has. What it left stays where it is.
- **Starting over:** after that the issue starts afresh. If its branch name is taken, the next one gets a number.
- **Nothing is forgotten too early:** a run with a worktree stays known when its issue closes, and when the board follows another
  repository. Queued again, it goes on where its worktree is.
- **An answer counts for the question you read.** If the agent asks something else by the time you send it, you read that first.
- Boards, triage, runs, reviews and settings from 0.5.0 keep what they have. A pull request that is open now is cleaned up after
  it is merged, and not before.

## [0.5.0]

- **Reviews:** every pull request an agent opens is reviewed by another agent that didn't write it, once its checks are over.
  You see what it found, what it looked at and what to try by hand.
- **Fixes by themselves:** what has to be fixed goes back to the agent that wrote it, and so do failed checks and conflicts,
  twice at most. After that it waits for you, with "Send back again" and a field for a note.
- **A review counts for one commit.** When a pull request changes, the board says that its review is older, and an agent's gets
  another look by itself.
- **"Review"** has any other open pull request reviewed. What is found stays on the board.
- **"Merge"** merges a pull request from the board, for people with the new Merge right (Editors). It says first what speaks
  against it, and which checks were skipped. The server looks at everything once more just before, and merges only what you saw:
  that commit, that branch and that review.
- **Checks** are counted one by one, so a run that was cancelled for a later one no longer reads as failed.
- While the default branch is frozen there is no "Merge" into it. Reviews and fixes go on.
- The board's Settings choose the models for reviews.
- Boards, triage, runs and settings from 0.4.1 keep what they have. An agent's pull request that is open already gets its
  review.

## [0.4.1]

- **Set up** on the board leads to the settings for coding agents, until someone saved them.
- **Ready-made settings:** for a repository the plugin knows, they are filled in already. Read them and press Save. If yours
  differ later, "Fill those in" puts the ready-made ones back in the form.

## [0.4.0]

- **Coding agents:** queue an issue that is ready, and an agent builds it in a worktree and a session of its own, then opens
  a pull request. "Up next" shows the queue, and you can change its order.
- **Where agents work** is in the board's Settings: the machine, the folders, how many at once, a setup script, the checks and
  the model. Only people who may use that machine can set it or queue issues.
- **Questions come to you:** an agent that is blocked or needs a decision shows under "Needs you" with a field to answer. The
  same agent goes on with your answer.
- **Nothing of yours is touched:** the board never resets, removes or overwrites anything on the machine. When something is in
  the way, the run fails and says what you can do.
- **Nothing is taken on trust:** a reported pull request counts only once GitHub shows that it is open, from the right branch,
  into the right base, and closes the issue.
- **A failure pauses the queue**, with the reason and a way to resume. "Stop" keeps the worktree, so the work can go on later.
- "In progress" is now called "Working now".
- A verdict you applied no longer stays on the board for two more minutes when the next look came at once.
- Boards, triage results and settings from 0.3.0 keep what they have.

## [0.3.0]

- **Freeze:** the board's Settings can say that the default branch is frozen, such as during a release. Pull requests into
  it that could be merged then wait under "On hold", and a line at the top says so. Agents see it but can't change it.
- **Your own verdict:** "Change verdict…" on a triage result, or "Set a verdict…" where triage came to none, lets you say
  what is right and applies it with one press. What the agents found stays beside it.
- **Better triage:** agents read an issue's epic, check that what an issue builds on is really in the default branch, and
  no longer ask for facts they can find themselves.
- **Copy results** copies every triage result as text, with your own verdicts.
- Boards and triage results made with 0.2.0 keep what they have.

## [0.2.0]

- Triage: pick issues on a board, and agents judge each one with evidence. A verdict that would close an issue is checked by
  a second model.
- You apply a verdict with one press: it closes the issue with the comment you saw, or changes its triage labels.
- The board's Settings choose the models for triage and for the second look.
- Boards made with 0.1.0 keep what they have.

## [0.1.0]

- An issue board that follows a GitHub repository: its issues, pull requests, checks and epics.
