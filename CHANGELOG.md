# Changelog

All notable changes to this project. Format follows [Keep a Changelog](https://keepachangelog.com/),
versions follow [SemVer](https://semver.org/).

## [0.3.2] - 2026-10-26

### Fixed

- **Zombie member cards.** A card is only dropped 20 s after `running` turns false, and a child's
  `running` was taken straight from the host fold. When a subagent session died mid-turn (no terminal
  event — common when a child is killed or its provider call fails), the host kept reporting
  `running: true`, so the card and its timer stayed forever (observed: 54 minutes, "+45:49 over
  estimate"). Subagents are synchronous tool calls, so **a child cannot be working after its parent's
  turn is over**: a child now counts as running only while the root is busy, or while its own
  heartbeat is younger than 90 s. Stuck children now fall out of the list 20 s later, like any
  finished member.

## [0.3.1] - 2026-10-26

### Fixed

- **Jump-to-member opened the wrong thing.** Clicking the arrow on a member row used the
  `betterSidebar` `type: 'subagent'` seed, which is the *Tasks* page, not that child's
  conversation — so it only focused an already-open task list and looked like a dead button.
  It now calls the native `uiWorkspace.openSession(id)` first, which switches the main panel to
  the child's own session: that is the only place you can actually read it, reply to it, or stop it.
  Falls back to the old sidebar behaviour only when the workspace service is unavailable.
- Tooltip wording now says what the button does: "open this subagent's session (reply or stop it)".

### Added

- `tools/record-demo.py` — one-command recorder that captures the sidebar region and writes
  `preview/workgroup-demo.gif` (Pillow, no ffmpeg). Run it while the Workgroup tab is on screen.
- This changelog.

## [0.3.0] - 2026-10-25

- Per-member ETA from local history (median of the last 20 finished runs), labelled when no history exists.
- Members waiting on a question/approval are pinned with a red badge, a header count and an optional chime.
- Background jobs folded onto the member that owns them; merged timeline of tool switches and messages.
