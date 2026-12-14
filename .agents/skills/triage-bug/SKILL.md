---
name: triage-bug
description: "Record a bug outside your task in a GitHub issue instead of fixing it, then continue your task. Use when you find a bug that your task does not need fixed. People can also call it with /triage-bug <symptom>."
---

# Triage bug

A fix for a bug outside your task makes the pull request bigger, mixes unrelated changes, and leaves no record of what you found. Look at the bug briefly, record it in an issue, and keep your task on track.

## Steps

1. **Check scope.** The bug blocks your task when your task cannot work, or its checks cannot pass, without the fix. Then fix it and say so in the pull request. A bug in code you touch that your change does not need fixed is not blocking. Otherwise, triage.
2. **Search first.** Run `gh issue list --search "<words from the symptom>" --state all`. If an open issue covers the bug, add what you found as a comment and stop. If a closed issue covers it, file a new issue and link the old one.
3. **Reproduce.** Use a command, a request, or a failing test. Put the test in the issue. Do not commit it to your branch.
4. **Narrow it down.** Find the file and line. Mark the cause as *confirmed* or *suspected*. Limit the time: if the cause is still unclear after a short look, file what you have.
5. **Assess the impact.** Can the bug corrupt data or money? Can it cross tenant boundaries? If yes, start the title with `Urgent:` and tell the user in your reply.
6. **File the issue.** The [bug template](../../../.github/ISSUE_TEMPLATE/bug.md) holds the fields. Write a body file with its headings, fill every field, and add the `bug` label:

   ```bash
   gh issue create --label bug --title "<symptom>" --body-file <file>
   ```

   For "Found while", link your task's issue or pull request.
7. **Return to your task.** Do not change files for the bug.
