## 15 Dec 2026: chat prompts must grant every access up front
A chat can do only what its own prompt grants. A Control note or answer in QUESTIONS does not approve anything for the chat, so the Owner has to approve it himself, and each approval cost him extra chats (about 500 rs). Every builder or reviewer prompt must therefore carry an explicit "ACCESS GRANTED BY THIS PROMPT" section listing everything the work needs: Drive, anonymous public clones, the public package registries for pinned build dependencies (Gradle, Maven, Google Maven, Mozilla Maven, npm, PyPI, OS mirrors), read-only official docs and source, temp directories, and local tools. It also says what stays forbidden (GitHub logins and writes, new code dependencies). Check each prompt against the full list of tasks before sending it.

## 15 Dec 2026 (second time): Gradle redirect to GitHub cost another chat
Gradle's official download (services.gradle.org) redirects to GitHub's public release files. The prompt said "never use GitHub", so the chat refused, and Mayank had to approve in each chat, which cost another chat.

PROMPT ACCESS CHECKLIST: check every item before sending any builder or reviewer prompt.
1. Drive folder: read and write.
2. Anonymous public clones: lemma-control, lemma-android.
3. Public registries for pinned dependencies AND their redirects. Gradle (services.gradle.org, which redirects to github.com releases, objects.githubusercontent.com and release-assets.githubusercontent.com), Maven Central, Google Maven and the Android SDK (dl.google.com), maven.mozilla.org (GeckoView), the Gradle plugin portal, npm, PyPI, Debian/Ubuntu mirrors (PostgreSQL 17, pgTAP, Chromium, JDK). Every download is checked against the repo's recorded checksums.
4. Read-only docs and source: developer.android.com, kotlinlang.org, searchfox.org, hg.mozilla.org, firefox-source-docs.mozilla.org, supabase.com/docs, postgresql.org/docs.
5. Writable temp directories (the workspace has turned read-only before).
6. The delivery format, including exact-history git bundles when merges are involved.
7. Say plainly that "GitHub forbidden" means no login, token, push, API write or comment; anonymous public downloads are allowed.
8. Any Scope extensions already decided, written into the prompt itself rather than only into QUESTIONS.
Rule: a Control note in QUESTIONS never grants a chat anything. If new access is needed mid-run, give Mayank one paste-ready approval line covering it all, once, for every chat at the same time.

## 15 Dec 2026: reviewers never touch GitHub
Reviewer prompts get every repository from Drive repos/: the lemma-browser v2 bundle, core.bundle.part00-30, lemma-android-2026-12-15.bundle.part00-01 (cat, sha256 284e73ff…5673, 99 branches) and lemma-control-docs-2026-12-15.tgz (RULES, REVIEW, roles, specs, board, gate). The task's own delivery bundle comes from patches/<ID>/. No GitHub access at all, not even anonymous clones, so the repos see no extra traffic. Refresh the Android bundle and control docs when they change.

## 15 Dec 2026: v2 flow for fresh chats (wave-prompts-v2.md)
- Cross-review: each wave reviews the other wave's tasks, never its own chat's. Reviews outrank new build work, and one lane reviews full-time while 2 or more reviews are pending. Tasks needing 2 approvals get them from two different sub-agents on two orders.
- Pre-review offline BEFORE any push. Control pushes only after PRE-REVIEW CLEAR: one push per task, plus pushes for device-only failures.
- Prompts point to repos/STATE.md for live state (never hard-code state). Before starting any chat, refresh the bundles in repos/ (browser, core, android parts, control-docs) and test-clone each one.
- Blocker protocol: a `BLOCKER <ID>:` line with evidence and the narrowest fix, then the lane keeps working. Control answers blockers first at each check-in.

## Keep prompts close to v1; no machine talk, no bans (16 Dec 2026)
The v2 prompts made the chats stop twice, at about $10 each time. The first time, the chats claimed "no computer attached". The second time, every command failed with "No execution environment is selected for this turn". Every chat gets the same environment as the v1 chats, which ran for hours, and there is no environment picker.
- The web reports of that error (Codex tasks: mightyrochy/kod-shi-data issues #5396 and #5399) give no fix from the prompt side.
- What changed between v1 and v2 was the wording. v2 banned github.com outright, named no repositories, and described the "sandbox" and "build machine".
- The rules now:
  - Keep the v1 structure and wording.
  - Name the GitHub repositories, and allow anonymous read-only GitHub access.
  - Say nothing about the chat's machine, sandbox or environment.
  - Avoid "stop on …" phrases anywhere, including setup docs.
  - Give every lane work from minute one (reviews from Drive diffs).
  - Say that a failed command or tool means retry or other work, never the end of the turn.
  - Put the stopping rules first, marked mandatory, and repeat them at the end.
  - Never write a chat's setup troubles into QUESTIONS, where new chats would copy them.

## Chats must never stop to ask the Owner (16 Dec 2026)
Both fresh v2 chats ended their turn to ask Mayank to "attach a computer". Each restart costs a chat. Every prompt now says: never stop to ask Mayank in the chat; post a BLOCKER in QUESTIONS, switch lanes and keep working. When a chat must be resumed, give one paste-ready continuation message, never a new chat.

## What the chats' sandbox actually is (16 Dec 2026)
The logs of the v1 wave 1 chat (recovery-wave1-chat-734177-0kvs-2.zip, Gradle gate logs) list the environment variables of the container it ran in:
- CODEX_ENVIRONMENT_ID, CODEX_EXEC_SERVER_REMOTE_BASE_URL and CODEX_THREAD_ID;
- SITES_MANAGED_LINUX_CONTAINER;
- package proxies (npm_config_https_proxy, PIP_PROXY);
- the working directory /workspace.

So the "ordinary chat sandbox" that built for hours is a Codex-backed managed container. "No execution environment is selected for this turn" means that container was not assigned to the chat. The plain fallback sandbox a test chat reports (Node only, no npm registry, no internet) cannot run the Gradle or npm builds.
- Check the account's Codex usage limit and Codex environments first. A prompt cannot fix either.
- Until the container is back, chats can still review from Drive (reviews/text/).
- Confirmed by the Owner on 16 Dec: he disconnected the ChatGPT GitHub connection between the working v1 chats and the failing v2 chats. Keep a GitHub connection in place, with the Owner account and only selected repositories, because the chats' build container depends on it. Before starting a builder chat, test with a throwaway chat: `pwd; echo $CODEX_ENVIRONMENT_ID; npm ping`.
