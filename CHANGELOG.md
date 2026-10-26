# Changelog

All notable changes to this project. Format follows [Keep a Changelog](https://keepachangelog.com/),
versions follow [SemVer](https://semver.org/).

## [0.3.3] - 2026-10-26

### Fixed

- **A finished member card could stay forever.** The 20 s linger needs a stable
  `endedAt`, but the "this member finished" record was only written when the previous
  tick had seen it running. After a page/session reload the first sight of an
  already-finished child has no previous tick, so `endedAt` was re-stamped to `now`
  on every poll: `now - endedAt` stayed 0 and the card never expired. The record is
  now written on first sight whenever the member is known to have run.

### Note

- Version 0.3.2 fixed *stuck-running* children (heartbeat rule). This fixes the other
  half: children the host correctly reports as finished but whose `endedAt` never stuck.

## [0.3.2] - 2026-10-26

### Fixed

- **Zombie member cards (first attempt was wrong, this is the real fix).** A card is only
  removed 20 s after `running` turns false, and a child's `running` came straight from the host
  fold. A subagent session that died mid-turn kept `running: true` host-side, so the card and its
  timer lived forever (observed: 54 minutes, "+45:49 over estimate").

  The first fix gated that on "is the root busy" — useless, because the root is busy almost all the
  time, so the zombie survived. **A child is now judged only by its own heartbeat:**

  | 情况 | 判定 |
  |---|---|
  | 宿主报 running，且自己的心跳 < 5 分钟 | 在跑（转圈 + ETA） |
  | 宿主报 running，有心跳但已过期 | **失联**（灰点 + "失联 · 已 Nm 无事件"），不再假装在跑 |
  | 宿主报 running，从来没有过事件 | 看父代理：父忙 → 在跑（刚拉起），父闲 → 不算 |
  | 失联超过 30 分钟 | 自动丢卡 |

- `test/child-state-check.mjs` pins that decision table (5 cases + expiry).

### Fixed (tooling)

- **UTF-8 BOM broke profile preflight.** `package.json` written with a BOM makes the strict JSON
  parse fail (`Unexpected token '\ufeff'`), and DSH drops into Safe Mode with
  "failed to prepare profile bundle dsh-group-tab". All touched files were re-saved without a BOM.

### Added

- `tools/record-demo.py` — one-command recorder that captures the sidebar region and writes
  `preview/workgroup-demo.gif` (Pillow, no ffmpeg). `--roi l,t,r,b` crops exactly; it tolerates
  Electron windows that report no title and `IsWindowVisible === false`.
- `preview/workgroup-demo.gif` — real-screen recording of the live tab.
- This changelog.

## [0.3.1] - 2026-10-26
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
