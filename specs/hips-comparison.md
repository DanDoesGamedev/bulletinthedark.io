# How our modes differ from Hidden in Plain Sight

Bullet In The Dark is inspired by **Hidden in Plain Sight** (HiPS). This records the differences so changes are deliberate. HiPS descriptions are summarised from the sources below and **not independently re-checked**.

## Mode-by-mode comparison

| HiPS mode | HiPS rules (summary) | Our equivalent | Differences |
|---|---|---|---|
| **Ninja Party!** | Last ninja standing **or** first to touch all five statues. Melee strikes and smoke bombs. | Split into **Blackout** (last standing, in the dark) and **Statues** (touch all 5) | Guns (one instant-hit bullet) instead of melee strikes. No smoke bombs. The two win conditions are separate modes rather than one. Statue touches are shown differently (below). |
| **Catch a Thief!** | Asymmetric: 1–2 thieves collect coins; everyone else controls a sniper crosshair. | None | Not built.  |
| **Death Race!** | Race to a finish line at the top or bottom of the screen. One-bullet gun. Walk to blend in or sprint to win. | **Race** | Closest match. Our finish line is on the right (better fit for widescreen). One bullet per round. Shift to run. NPCs mostly walk toward the finish and loop from the right edge to the left. |
| **Assassin!** | Assassins kill NPCs or each other while designated snipers try to spot them. | None | Not built. Needs a separate role for snipers plus a contact kill. |
| **Knights vs Ninjas!** | Teams: knights protect royals in the centre; ninjas try to assassinate them. | None | Not built. Needs teams, a protected target and melee. |

## Rules that apply across all our modes

| Area | Bullet In The Dark | Reason |
|---|---|---|
| Play setting | Online, each player on their own screen (PeerJS peer-to-peer; the host's browser runs the game) | Playing with friends remotely. HiPS is local multiplayer on one shared screen. |
| Finding yourself | Optional private marker on your own character (host setting `selfMarker`) | Private screens mean the marker leaks nothing to other players |
| Gun | Every player aims a crosshair with the mouse, separate from the character they move with the keyboard. Everyone sees every crosshair, coloured and named. | Core rule |
| Ammo | One instant-hit bullet per round. Hitting an NPC or empty ground wastes it. | Core rule: pretend to be an NPC so others waste their shot |
| Death | Shot = out for the round. No respawns in any mode. | Core rule |
| Dead players | Keep their crosshair and, if they haven't fired, their bullet | Dead players stay involved |
| Public HUD | Shows who is alive and who still has a bullet | Lets players read the state of the round |
| Statues | Statues you've touched turn your colour **on your screen only**. Every touch, by a player or an NPC, makes the statue pulse quietly. Each character shows one pip per statue touched, visible to everyone. | Shows who is close to winning without separating humans from NPCs |
| Movement | Players and NPCs both move in the same 8 directions; the order characters are stored in is shuffled each round | Stops movement angle or data order from giving players away |

## Gaps

| Gap | Decision (Dec 2026) |
|---|---|
| Smoke bombs | Ninja role only, if that role is ever built |
| Either win condition counts (last standing or all statues) | Open: [#12](https://github.com/DanDoesGamedev/bulletinthedark.io/issues/12) |
| Asymmetric, team and melee modes | Not built; design under review in [#11](https://github.com/DanDoesGamedev/bulletinthedark.io/issues/11) |

## Sources (as supplied)

- https://www.youtube.com/watch?v=fokrfcFLR8k&t=15
- https://www.gamegrin.com/reviews/hidden-in-plain-sight-review/
- https://solomonrambling.com/hidden-in-plain-sight/
- https://store.steampowered.com/app/303590/Hidden_in_Plain_Sight/
- https://gamicus.fandom.com/wiki/Assassin_(Hidden_in_Plain_Sight)
- https://www.xbox.com/en-CA/games/store/hidden-in-plain-sight/9pl5qdvrx9sr
