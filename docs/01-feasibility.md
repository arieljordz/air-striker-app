# 1. Feasibility

Checked 27 December 2026.

## Verdict: achievable

Every feature in the spec can be built with the chosen stack. Nothing depends on unproven technology, and the scope is well contained: no accounts, chat, payments or store builds.

The hard parts are feel and network smoothness, not whether it can be done. Those need playtesting on real devices, which no document can replace.

## Feature by feature

| Part | Verdict | Why |
|---|---|---|
| 3D flight in the browser | Yes | Low-poly scenes with 8 planes suit Three.js well |
| Custom flight and collision, no physics library | Yes | Planes never stall, and shapes are simple (terrain height, boxes, spheres) |
| Bots | Yes | Three states that only produce inputs |
| Offline practice | Yes | The same room code runs in the browser tab |
| Online play for 8 | Yes, hardest part | Prediction and lag compensation need careful tuning |
| Mobile at 30 fps | Likely | Must be measured on a real mid-range Android phone from Phase 1 |
| First screen under 1 MB (spec: 3 MB) | Likely | Models, terrain and sounds are made in code, so there is little to download. Measured from Phase 1 |
| Leaderboard | Yes | Few writes, so a free hosted database is enough |
| Render free tier | Yes, for a small launch | Tight CPU and traffic limits. See [Render deployment](05-render-deployment.md) |
| Always finding a match | Yes | Bots fill seats after 15 s, so it works with one player online |

## Numbers checked

| Question | Result |
|---|---|
| Bullets alive at once, worst case | 8 planes x 11/s x 1.5 s = **132**. Easy to draw with instancing |
| Gun range | 430 x 1.5 = **645 m**, before adding any plane speed |
| Fastest elimination | 10 hits, about **0.8 s** of perfect fire. Short, so watch this in playtests |
| Bullet travel per tick | **7.2 m**. Whole-path hit testing is needed, as the spec says |
| Full round | **18,000 ticks**. Fast-forwarding must be split up so it does not freeze other rooms |
| JSON snapshot | About **1.5 KB** for a sample with 8 planes and 5 bullets |
| Traffic per player | About **30 KB/s** at 20 snapshots/s |
| Traffic per full room | About **240 KB/s**, or **0.86 GB per hour** |

Render's free tier includes 5 GB a month, which JSON would use up in about 46 player-hours. Compact binary snapshots are therefore planned from Phase 4. Sending bullets once, when fired, saves traffic from the start.

**Lag compensation:** a player with 150 ms round-trip delay sees enemies about 250 ms in the past (150 + 100 interpolation), but the spec caps compensation at 200 ms. The missing 50 ms is about 5 m of target movement at normal speed and 8 m at boost. Aim assist should hide most of this, and the cap stays. Slower connections will need to lead their shots more.

## Platform limits

| Limit | Effect | Answer |
|---|---|---|
| iPhone Safari appears to allow fullscreen only for video ([WebKit bug](https://bugs.webkit.org/show_bug.cgi?id=310661)) | Browser bars may stay visible | Fit the layout to the visible area. Suggest adding to the home screen |
| Orientation lock can [require fullscreen](https://www.w3.org/TR/screen-orientation/) | Cannot force landscape on iPhone | The spec's "rotate your phone" screen is the right answer |
| WebSocket runs over TCP, so a lost packet delays those behind it | Short stutters on weak mobile data | Interpolation and smooth correction. Test with packet loss as well as delay |
| [WebTransport](https://webrtc.ventures/2026/04/webtransport-is-now-baseline-what-it-means-for-real-time-media/) avoids that, but only reached Safari in 26.4 | Older iPhones lack it | Stay with `ws`. Keep the network layer replaceable |
| Tapping Shift five times opens Sticky Keys on Windows | Boosting can interrupt play | Add a second boost key (Decision 3) |

## Risks, highest first

| Risk | Plan |
|---|---|
| Flight does not feel good | Phase 1 is only flight. Do not continue until it is fun |
| Online play feels unfair or jumpy | Build delay, jitter and loss simulation at the start of Phase 4 |
| Weak phones run too slowly | Test a real phone in every phase, not only Phase 7 |
| Few players online | Bots, friend links and practice all work without a crowd |
| Players far from the server have high delay | Host near the first players. One region at launch |
| Leaderboard cheating | Server-only scores, and matchmade games only (Decision 1). Aim bots remain possible |
| Free tier runs out of CPU or traffic | Measure on Render in Phase 4, limit rooms, and use compact snapshots |
| Scope growth | Section 16 of the spec is a firm limit |

## Tools and dependencies

| Item | Found | Action |
|---|---|---|
| Node.js | 22.18.0 | Fine to start. Version 22 reaches [end of life on 30 April 2027](https://versionlog.com/nodejs/22/), so move to 24 before Phase 4 |
| npm, Git | 11.5.2, 2.45.2 | Ready. The folder is not a Git repository yet |
| three, vite, ws, vitest | Current on npm, all MIT | No licence problem |
| typescript | Current on npm, Apache-2.0 | No licence problem |

**You will need to provide:** a mid-range Android phone, ideally an iPhone too, and accounts for a Git host, Render and Neon. A custom domain is optional.

## The name

**Checked again on 27 December 2026, before launch:** other games already use this exact name.

| Found | Why it matters |
|---|---|
| [Air Striker](https://play.google.com/store/apps/details?id=com.goldenclay.air.striker) on Google Play, a plane shooter | Same name, similar kind of game |
| [Air Striker](https://apkpure.com/air-striker/com.net5.airstriker) on APKPure, from 2016 | Same name |
| [Air Striker: Helicopter](https://laurence-lgames.itch.io/air-striker-helicopter) on itch.io | Nearly the same name |
| [Air Strike](https://store.steampowered.com/app/1741520) on Steam | Close, and also about planes |
| US trademarks for AIR STRIKER ([one](https://trademark.justia.com/745/75/air-striker-74575849.html), [two](https://trademarks.justia.com/745/72/air-striker-74572917.html)) | Both listed as no longer active |

The name is fine for playing with friends. For a public launch a more distinctive name is safer, and easier to find in a search. This was a web search, not legal advice or a full trademark check. The [README](../README.md) says how to rename the game.

**Decision:** the name stays "Air Striker".

## Not verified

- Frame rate and download size: there is nothing to measure yet.
- iPhone behaviour: based on published reports, not a device test.
- Server capacity: how many rooms one server can run is measured on Render in Phase 4.
