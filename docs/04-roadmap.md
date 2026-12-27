# 4. Roadmap

The eight phases and their order come from the spec. Each one ends with something you can play, and **work stops until you approve it**.

## Overview

| Phase | Result | Claude's build time (rough) | You test |
|---|---|---|---|
| 1. Flight | One plane over Coral Islands | 10-20 min | Computer and phone |
| 2. Combat | One-life fight against 7 bots | 15-25 min | Is it fun? |
| 3. Full round | Complete offline game | 15-30 min | Several full rounds |
| 4. Online | Friends play by room code | 20-35 min | Two devices |
| 5. Matchmaking | Find match and reconnection | 15-25 min | Drop and return |
| 6. Places and teams | Four maps, 4 against 4 | 20-35 min | Every map |
| 7. Polish | Leaderboard, settings, performance | 15-30 min | Real phones |
| 8. Launch | Live on Render | 5-15 min | You deploy by the guide |

That is roughly 2 to 3.5 hours of Claude working. It is an estimate, and it leaves out your playtesting, tuning rounds, and your Render setup. Those will decide the real calendar time, especially in phases 1, 2 and 4.

**Milestones:** after Phase 3 there is a complete offline game. After Phase 5 it is a real online game. After Phase 8 it is public.

## Every phase

- [ ] Type check, tests and production build pass
- [ ] Tried in a real browser with no console errors
- [ ] Frame rate and download size recorded
- [ ] Balance numbers are only in `sim/const.ts`
- [ ] Changes from the plan are written in [Decisions](02-decisions.md)
- [ ] Shown to you, then stop

---

## Phase 1: Flight

**Status (27 December 2026):** approved. A real phone has not been tested yet.

| Measured | Result | Target |
|---|---|---|
| Frame rate, GTX 1050 Ti desktop | About 68 fps in the preview, 3 ms to draw a 1080p frame | 60 fps on an ordinary laptop |
| Download, compressed | About 150 KB | Under 1 MB |
| One simulation tick, one plane | About 0.004 ms on the same computer | Leaves room for 8 planes |
| Mid-range Android phone | Not measured | 30 fps |

- [x] Project setup, folder structure, import-rule test, Git repository
- [x] Fixed 60-tick loop, seeded random generator, `const.ts`
- [x] Flight: steering, banking, levelling, boost, edge and ceiling rules, ground pull-up
- [x] Map format, with Coral Islands as the first map
- [x] Plane model, sea, islands, sky and chase camera
- [x] Mouse, keyboard and touch controls, rotate screen
- [x] Debug overlay

Mountain hits simply reset the plane until Phase 2.

**Tests:** speed and turn limits, boost drain and refill, edge and ceiling behaviour, never sinking through the ground, same seed gives same result.

**Done when:** flying feels good on a computer and on a phone, and the phone holds 30 fps.

## Phase 2: Combat

**Status (27 December 2026):** approved. A real phone has not been tested yet.

| Measured | Result |
|---|---|
| Download, compressed | About 158 KB |
| Drawing a 1080p frame, GTX 1050 Ti | About 4 ms |
| One simulation tick with 8 planes, same computer | About 0.04 ms |
| Bot crashes in 36 bot-only fights | 0, against 223 planes shot down |

A simple scripted player stood in for a human, 16 fights at each skill. It aims better than most people and never dodges, so treat these as a rough guide:

| Bot skill | Fights won | Planes shot down per fight | Average time alive |
|---|---|---|---|
| Easy | 14 of 16 | 4.9 | 58 s |
| Normal | 13 of 16 | 3.8 | 53 s |
| Hard | 7 of 16 | 2.4 | 29 s |

Easy bots left alone often do not finish a fight within 5 minutes. The storm in Phase 3 will end those rounds.

- [x] Guns, overheating, moving bullets and aim assist
- [x] Damage, crashes and pickups
- [x] Bots: roam, hunt, break away, avoid terrain, three skill levels
- [x] Tracers, sparks, smoke, falls and explosions, all pooled
- [x] Basic health display and quick restart

**Tests:** bullets never skip through planes, heat, pickups, at most 3 bots hunting one player, bots get no unfair advantage, bots rarely crash over many simulated fights.

**Done when:** a fight against 7 bots is fun with no menus or score.

## Phase 3: Full round

**Status (27 December 2026):** approved. A real phone has not been tested yet.

| Measured | Result |
|---|---|
| Simulated rounds | 1,002 of 1,002 ended with a winner or a shared win, all under 5 minutes |
| Average round, 8 bots | Easy 217 s, normal 107 s, hard 59 s (20 rounds each) |
| Download, compressed | About 166 KB |
| Drawing a 1080p frame with the storm, GTX 1050 Ti | About 1.7 ms |
| Skipping to the results | About 1 s |

In those rounds the storm took 57 of 140 easy bots, 2 normal and no hard ones. The likely cause is that easy bots turn too gently to stay inside the small final area. This has not been checked.

- [x] Round flow: countdown, gun lock, round, results, next round
- [x] Storm, final health loss and warnings
- [x] Scoring, multiplier, assists, crash credit, places, crown
- [x] Spectating and fast-forward
- [x] Full HUD, radar, scoreboard, title screen and practice menu
- [x] All sounds, and personal best saved on the device
- [x] Room connection interface, ready for Phase 4

**Tests:** all scoring rules, same-tick ties, storm damage, and 1,000 simulated rounds that all end with a winner or a shared win.

**Done when:** a full practice round works offline and always ends correctly.

## Phase 4: Online

**Status (27 December 2026):** approved and live on Render. A real phone and two real devices together have not been tested yet.

| Measured on the development computer | Result |
|---|---|
| Biggest correction in 22 s of browser play with 150 ms delay | 1.6 m, and 95% were practically zero |
| Traffic from the server, per player in a full room | 3.6 KB/s, about 13 MB an hour, before network overhead |
| Processor time for one full room, without network handling | About 0.3% of one core |
| Server memory with 4 full rooms | About 62 MB |
| Download, compressed | About 172 KB |
| On Render: one player and 7 bots | 1.3% to 3.5% of a processor, where the free tier allows 10% |
| On Render: slowest server step | 190 ms once near the start, then under 2 ms |

- [x] Delay, jitter and packet-loss simulator, built first
- [x] Server, message checks, limits and protocol version
- [x] Rooms with 4-letter codes, links and host settings
- [x] Prediction, correction, interpolation and lag compensation
- [x] Compact binary snapshots, with traffic measured
- [x] `/healthz`, waking message and room limit
- [ ] Node 24, set on Render. Development so far used Node 22
- [x] First manual deploy to Render, done by you with [the guide](05-render-deployment.md)
- [ ] CPU use measured on Render with full rooms, to set the room limit. Only one player has been measured so far

**Tests:** bad messages are rejected, prediction matches the server, compensation never exceeds 200 ms, and two automated clients finish a round.

**Done when:** two devices play together smoothly with 150 ms of simulated delay, and one full match runs on Render.

Deploying this early matters. The free tier's limits could change the design, and it is cheaper to learn that before Phase 5.

## Phase 5: Matchmaking

**Status (27 December 2026):** approved. Not on Render yet, and tested in a phone-sized browser rather than on a real phone.

| Measured on the development computer | Result |
|---|---|
| 4 full rooms, 32 connected players, about 35 s | Nobody dropped, slowest server step 4.9 ms |
| Getting the plane back after a drop, in the browser | Same seat, round and plane |

- [x] Queue by mode and place, start at 8 players or after 15 s
- [x] Bots fill seats, newcomers replace bots between rounds
- [x] Waiting players watch the current round
- [x] Stand-in bot, session key and return within 30 s
- [x] Clean pause when a phone locks or switches app
- [x] Load test at the room limit, on the development computer
- [ ] The same on Render, once this version is deployed

**Tests:** grouping, timeouts, returning alive, returning after being shot down, expired and invalid session keys.

**Done when:** a dropped player returns to the same plane and score if it is still flying.

## Phase 6: Places and teams

**Status (27 December 2026):** approved. Tested in a phone-sized browser rather than on a real phone.

| Measured on the development computer | Result |
|---|---|
| Bot crashes in 24 rounds of each mode | Neon Harbor 0, Frost Peaks 2 and 3, Red Canyon 2 and 2, of roughly 105 to 145 planes lost in each set |
| Longest simulated round | Under 5 minutes in every place and mode |
| Full practice rounds in the browser | All 8 combinations of place and mode reached the results |
| Draw calls | 77 on Coral Islands, up to 149 elsewhere |
| Switching places back and forth | Memory use stays level |
| Building a place | 0.1 to 0.35 s |
| 4 full rooms, one on each place, 32 connected players | Nobody dropped, slowest server step 5.4 ms, 3.6% of one processor, 75 MB |
| Download, compressed | About 187 KB, plus 35 KB for the place pictures |

- [x] Red Canyon, Frost Peaks and Neon Harbor
- [x] Place cards and selection in all three ways to play
- [x] Cloud hiding rules
- [x] Team mode: markings, no friendly fire, shared win, limited spectating
- [x] Bots tuned for tight spaces
- [ ] Frame rate on a real phone, where the new places are heavier than Coral Islands

Red Canyon is the hardest map for bots, so build it first.

**Tests:** map checks, team wins, no friendly damage, simulated rounds on every map in both modes.

**Done when:** all places work in every way to play.

## Phase 7: Polish

**Status (27 December 2026):** approved. The frame rate on a real phone and an ordinary laptop is not proven yet. The database commands were proven against real Postgres in Phase 8.

| Measured on the development computer (GTX 1050 Ti) | Result |
|---|---|
| Time for one frame at 1920x1080, High graphics | Usually 4 to 6 ms, and 95% under 8.5 ms. 60 fps allows 16.7 ms |
| Game work in each frame, without drawing | About 1.5 ms |
| Most drawn in one frame | 143 draw calls and 322,000 triangles |
| Building a place, first visit | 0.12 to 0.4 s, plus up to 0.12 s for the first frame |
| 4 full rooms, one on each place, 32 connected players | Nobody dropped, slowest server step 7.4 ms, 4.6% of one processor, 75 MB |
| Download, compressed | About 191 KB, plus 35 KB for the place pictures |
| Lowest text contrast on buttons, over snow | 4.6 to 1 |

- [x] Leaderboard and its screens
- [ ] Leaderboard checked on Neon. Needs the database from [Render deployment](05-render-deployment.md), step 1
- [x] All settings, left-handed layout, reduced motion, keyboard menus, contrast
- [x] Automatic quality and home screen files. Menus and controls keep clear of notches
- [x] Performance work based on measurements
- [ ] 60 fps on an ordinary laptop and 30 fps on a mid-range Android phone
- [ ] Added to the home screen of a real phone

**Tests:** only eligible matches save scores, client scores are refused, today and all-time lists are correct.

**Done when:** 60 fps on an ordinary laptop, 30 fps on a mid-range Android phone, and under 1 MB for the first playable screen.

## Phase 8: Launch

**Status (27 December 2026):** built, waiting for approval.

- [x] Final Render settings and deployment guide
- [x] Leaderboard backup and restore, tested against real Postgres on the development computer
- [x] Clear message to players when the server restarts
- [x] Check of traffic use against the 5 GB limit: about 450 hours of online play a month for one player, or 56 hours with all 8 places taken by people
- [x] README for developers
- [x] Name check. **Other games already use this name**, see [Feasibility](01-feasibility.md#the-name)

**Only you can do these:**

- [ ] Decide on the name before sharing the game publicly
- [ ] Create the Neon database, deploy both parts, and do the launch check in [Render deployment](05-render-deployment.md)
- [ ] Try it on a real Android phone, an iPhone if possible, and an ordinary laptop
- [ ] Play with two devices on different networks
- [ ] Decide to share it publicly

**Done when:** a new developer can run it and deploy it to Render from the README and guide alone.

---

## Before Phase 1

1. Review the first four [Decisions](02-decisions.md), or accept the defaults.
2. Have a phone on the same Wi-Fi as this computer.
3. Say "start Phase 1".
