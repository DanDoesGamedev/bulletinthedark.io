# Bullet In The Dark

> Blend into a crowd of NPCs. One bullet each. Play with friends.

**[▶ Play in your browser](https://dandoesgamedev.github.io/bulletinthedark.io/)** · [Hub](https://dandoesgamedev.github.io/) · [Roadmap & issues](https://github.com/DanDoesGamedev/bulletinthedark.io/issues)

![Bullet In The Dark gameplay](docs/screenshot.jpg)

## How it works

- Every player looks identical to a crowd of AI-controlled NPCs.
- Modes: **Race**, **Statues** (touch all five) and **Blackout** (last standing, lit only by crosshairs).
- Add-ons for any mode: crowd commands, a reload crate, closing walls.
- Host a room and send friends the link. No server needed.

Inspired by *Hidden in Plain Sight*.

## At a glance

| | |
|---|---|
| **Status** | Live |
| **Players** | Online party game (PeerJS) or solo practice |
| **Stack** | Vanilla JS modules + canvas, no build step |

## Development

| Need | Where |
|---|---|
| Rules core (no DOM, tested) | `js/sim.js` |
| Networking, drawing, UI | `js/app.js` |
| Modes, add-ons, tunables, colours, lobby settings | `data/*.json` |
| Tests | `npm test` |
| Design | `specs/design.md` |
| Decisions (append-only) | `specs/decisions.md` |
| Project rules for agents | `CLAUDE.md` |
| Hub card | `ddgd.json` (synced hourly by the hub) |

Static site with no build step. Run it from any static server (it fetches `data/*.json`, so opening the file directly won't work). Deployed to GitHub Pages on push to `main`.

---
Part of [DanDoesGamedev](https://dandoesgamedev.github.io/) · Built from the [DDGD.io template](https://github.com/DanDoesGamedev/DDGD.io).
