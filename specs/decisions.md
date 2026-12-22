# Decisions (append-only)

Newest at the bottom. Never edit an old entry; add a new one that supersedes it.

| Date | Decision | Why | Supersedes |
|---|---|---|---|
| 2026-12-04 | DDGD.io template applied (specs, issue templates); gameplay `shots` block added for the hub | Repo predated the template update | |
| 2026-12-05 | `version: "1.0"` in `ddgd.json`; hub `/ddgd-version.js` shows tiny "Title v1.0" bottom-right while playing. Badge lifted 40px (`--ddgd-version-bottom`) to clear the bottom-right Quit button. Checked at 1440×900 and 390×844 touch: no sideways scroll, no overlap | Dan: version every game. Rule: live 1.0, wip/with repo 0.2, other 0.1 | |
| 2026-12-22 | Split `index.html` into `style.css`, `js/`, `data/*.json`; added `npm test`; synced `CLAUDE.md`, validator and deploy workflow with DDGD.io. No art modules: characters are drawn in code and must look identical, so there are no sprites to swap | Template rule: content is data rows, feel constants in `data/tunables.json` | |
| 2026-12-22 | Smoke bombs only for a ninja role, if one is built. Role-based modes are not being built until their design is reviewed (#11) | Dan: not keen on any proposed role mode; smoke is something only humans would use, so it gives them away | |
| 2026-12-22 | Touch: drag = stick (further = run), tap = aim, double tap = shoot; taps snap to the nearest character within 24 px. Portrait turns the arena a quarter turn. HUD is one wrapping bar above the arena. Checked at 1440×900, 390×844 and 844×390 | #7. Unrotated, characters were 7 px wide on a phone, too small to hit; the old roster box covered the finish line | |
| 2026-12-22 | Blackout mode: darkness with a lit circle at every crosshair, lit for everyone. Shots flash. Touch never snaps to a character outside a torch. Room prefix bumped to v2 so cached old pages can't join new rooms | #2 A1: matches the name, and aiming now costs you something | |
| 2026-12-22 | Hunt mode removed; saved lobbies set to Hunt fall back to Race. Whether anything replaces it is #12 | Dan: Hunt made no sense, it gave nobody a reason to act | |
| 2026-12-22 | Crowd commands, Armoury and Closing walls are lobby checkboxes that stack on any mode, off by default. Commands are freeze, run and walk up/down: no "face north", because a player can't turn without stepping and NPCs would give humans away | #2 A4-A6; its task list asked for lobby toggles | |
| 2026-12-22 | Version 1.1: touch controls, Blackout, lobby add-ons, Hunt removed, polish pass | Dan asked for a .1 bump | |
| 2026-12-22 | Polish: shadows, paving, sparks, warm torchlight, volume steps, shots panned to where they land, optional screen shake (off for reduced motion), larger crosshairs, settings on the title screen. Shadows and outlines are the same for every character | Every visual must keep humans and NPCs identical | |
| 2026-12-22 | Menu button sits top-right in the lobby and top-left in play; result box sits low | It covered the room name, and the box hid the reveal rings | |
