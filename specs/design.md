# Bullet In The Dark — Design

> **One line:** Blend into a crowd of NPCs. One bullet each. Play with friends.

| Status | Size | Players | Stack | Based on |
|---|---|---|---|---|
| live | shipped | 1-8 online / solo practice | Vanilla JS modules + canvas, PeerJS | Hidden in Plain Sight |

---

## 1. Core loop

```mermaid
flowchart LR
  A[Countdown] --> B[Walk among NPCs] --> C{Spot a human?}
  C -- no --> B
  C -- yes --> D[Spend your one bullet]
  D --> B
  B --> E{Goal reached or time up?}
  E -- yes --> F[Reveal, score, next round]
```

- **Hook:** everyone looks the same, everyone sees every crosshair, and you get one bullet
- **Fail state:** shot = out for the round. Dead players keep their crosshair and any unspent bullet
- **Win state:** the mode's goal scores a point; first to `pointsToWin` takes the match

## 2. Rules

- **The one rule every feature must keep:** nothing may let a player tell a human from an NPC, unless the player gave it away through their own actions. An action an NPC can't also do needs an NPC counterpart.
- How we differ from Hidden in Plain Sight, mode by mode: [`hips-comparison.md`](hips-comparison.md)
- The host's browser runs `Sim`; clients send input and draw snapshots.
- A client's own pick of target is accepted if it was within `shotValidateRadius` of the shot (favour the shooter).
- A player who leaves mid-round becomes an NPC.

### Add-ons (lobby toggles, any mode)

- **Crowd commands:** NPCs obey 0.2-1.0 s after the call. Nothing punishes a player who ignores it, except being seen.
- **Armoury:** anyone who stands at the crate for 2 s uses it up, NPCs included. Players get a bullet back, up to the round's limit. Running out of bullets no longer ends a Blackout round.
- **Closing walls:** everyone is pushed inward at the same rate.

### Controls

| | Keyboard + mouse | Touch |
|---|---|---|
| Move | WASD / arrows | drag anywhere (8 directions, same as NPCs) |
| Run | Shift | drag further |
| Aim | mouse | tap, or drag a second finger |
| Shoot | click | double tap |

Portrait screens draw the arena turned a quarter turn, so Race runs downwards.

## 3. Content as data

| File | One row is | Key fields |
|---|---|---|
| `data/modes.json` | a mode | `id`, `name`, `blurb`, `spawn` (startZone, anywhere), `win` (finish, lastAlive, allStatues), `npcBias`, `statues`, `dark` (only crosshairs light the arena), `wallsTo` (share of width and height left when the walls finish closing; must keep the goal reachable) |
| `data/addons.json` | a rule the host can add to any mode | `id`, `name`, `blurb`; Crowd commands also lists its `commands` (`text`, `move`, `run`, `dir`) |
| `data/lobby-settings.json` | a tunable the host can edit | `key`, `label`, `min`, `max`, `step` |
| `data/fx.json` | drawing constants and colours | |

### Tunables (`data/tunables.json`)

| Key | Meaning |
|---|---|
| `walkSpeed`, `runSpeed` | px per second; NPCs and players share them |
| `npcWalk*`, `npcIdle*`, `npcRun*` | how long NPCs do each thing, and how often |
| `shotTolerance` | extra px around a character that still counts as a hit |
| `torchRadius` | Blackout: how far each crosshair lights |
| `command*` | Crowd commands: gap between calls, how long each lasts, how slowly NPCs react |
| `crate*` | Armoury: how often, how long it stays, seconds to claim, NPC interest |
| `raceEastBias` | chance an NPC decision points toward the finish |
| `touchDragPx`, `touchRunPx` | finger travel (screen px) before the stick starts, and before it runs |
| `touchTapMs`, `touchDoubleTap*` | what counts as a tap and a double tap |
| `touchSnapPx` | a tap snaps to the nearest character this close (screen px) |
| `selfMarker` | 1 = private ring on your own character |

### Player settings (saved on the device)

Rows of `SETTINGS` in `js/app.js`: sound level, screen shake, crosshair size. Shown on the title screen and in the pause menu.

## 4. Screens

```mermaid
flowchart LR
  T[Title] --> L[Lobby] --> P[Round] --> R[Reveal] --> P
  R -- match won --> L
```

## 5. Open questions

Tracked as [issues](https://github.com/DanDoesGamedev/bulletinthedark.io/issues).

---

Decisions go in [`decisions.md`](decisions.md) (append-only).
