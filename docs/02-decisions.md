# 2. Decisions

The spec leaves these points open. Each has a proposed default, used unless you change it.

## Please look at these

| # | Question | Proposed default | Why |
|---|---|---|---|
| 1 | Do private rooms count for the online leaderboard? | **No, only Find match.** This changes the spec | Two friends could farm easy bots or let each other win |
| 2 | Where are online scores kept? Render's free tier deletes local files | **Neon's free Postgres, using the `pg` package.** This replaces SQLite in the spec | Scores survive restarts. `pg` is a new dependency, so it needs your approval |
| 3 | Is Shift the only boost key? | **Shift, plus right click and E** | Avoids the Windows Sticky Keys popup |
| 4 | What happens when two planes touch? | **They pass through each other** | Stops ramming, and avoids unfair crashes caused by delay |

**Decided by you:** Render's free tier, deployed by hand, without Docker. This replaces Docker in the spec's Phase 8.

**These follow from the free tier:**

| # | Change | Why |
|---|---|---|
| 27 | Binary snapshots from Phase 4, instead of starting with JSON. Other messages stay JSON | JSON would use the monthly traffic about six times faster |
| 28 | First screen target under 1 MB, instead of 3 MB | Page downloads share the same 5 GB |
| 29 | The page is a separate static site | It should open while the game server sleeps |
| 30 | A limit on rooms, with a "servers are full" message that offers practice | 0.1 CPU can run only a few matches |
| 31 | If 60 ticks is too heavy for the server, lower the tick rate everywhere | Client and server must keep the same rules |

Development-only type packages (`@types/node`, `@types/three`, `@types/ws`, `@types/pg`) are also needed. They add nothing to the game download.

## Flight and maps

| # | Gap | Default |
|---|---|---|
| 5 | The ground pulls planes up but mountains destroy them. Where is the line? | Water and gentle slopes push up. Steep slopes (above about 35°) and all obstacles destroy |
| 6 | How does mouse steering work? | The mouse moves an on-screen aim point, and the plane turns towards it. The pointer is locked during play |
| 7 | Do bullets gain the plane's speed? | Yes, so boosting never catches your own bullets |
| 8 | What do clouds hide? | Planes in thick cloud leave the radar and enemy arrows. Aim assist and bots cannot lock on to them |

**Added while building Phase 1**

| # | Point | Choice |
|---|---|---|
| 32 | Map size | Coral Islands is 1,800 m in radius with a 700 m ceiling, about 38 s to cross at normal speed |
| 33 | Can planes loop? | No. Climbing and diving stop at 65°, which keeps the view readable |
| 34 | Which way is up? | W, Up and pushing the thumb up all climb. An invert setting comes in Phase 7 |
| 35 | Boost runs out while held | It stops until the button is released, so it does not flicker |
| 36 | Rock colour | Land turns grey exactly where it becomes deadly, so players can see the danger |
| 37 | Pickups and storm points in map files | Added in the phases that use them |

**Added while building Phase 2**

| # | Point | Choice |
|---|---|---|
| 38 | How do players know where to shoot? | A diamond shows where to aim to hit a moving enemy. It turns red when aim assist will bend shots onto it |
| 39 | Finding enemies before the radar exists | Coloured pointers above enemies, and edge arrows for those within 1,100 m. Reviewed when the radar arrives in Phase 3 |
| 40 | How big a target is a plane? | Bullets within 5 m of its centre hit, which is a little generous |
| 41 | Do pickups get used up when not needed? | Repair and boost stay for others if the plane is already full |
| 42 | Can bots see perfectly? | No. They act on where an enemy was at their last decision, and get no aim assist |
| 43 | Choosing bot skill before menus exist | From the page address, until the practice menu in Phase 3 |
| 45 | What does the title scene show? | Eight bots in a real fight, seen from in front of one plane |
| 46 | Which ways to play are on the title screen? | Only Practice for now. Find match and Play with friends appear when they work |
| 47 | Enemy pointers now that there is a radar | Kept, because both are useful. The radar reaches 1,200 m and shows the leader with a gold ring |
| 48 | Personal best | Kept for each place and bot skill. Rounds you leave early do not count |
| 44 | Auto-fire on touch | On, and it pauses before the gun overheats. The setting to turn it off comes in Phase 7 |

**Added while building Phase 4**

| # | Point | Choice |
|---|---|---|
| 49 | New library | `ws`, the usual WebSocket library for Node |
| 50 | Host settings | Bot skill and storm speed (slow, normal, fast). Place is fixed until there is a second one |
| 51 | Joining during a round | The player watches, and flies in the next round |
| 52 | All humans are out | The server finishes the round at 10 times speed, after 3 s |
| 53 | Names | Up to 14 characters, with hidden and direction-changing characters removed. The word filter comes with the leaderboard |
| 54 | Personal best online | Not saved. It is for practice only |
| 55 | Pausing online | The menu opens, but the plane flies on without you |
| 56 | Losing the connection | The player returns to the title and the old room code is kept. Since Phase 5 the game first tries to get the same seat back |
| 57 | Limits | 80 connections, 12 per address, 4 rooms unless `MAX_ROOMS` says otherwise. Rooms close after 15 idle minutes |

**Added while building Phase 5**

| # | Point | Choice |
|---|---|---|
| 58 | Find match when a match is already on | The player joins one with a free seat and watches until the next round. Waiting up to 15 s for a new match comes second. This brings the few early players together |
| 59 | Find another match | Never leads back to the same round, unless the server has no space for a new one |
| 60 | How long is a seat kept? | 30 s during play. 5 minutes in the room screen, because people switch apps to send the invite |
| 61 | Connected but silent, such as a hidden computer tab | A bot takes over after 1.5 s without input. After 2 minutes the seat is lost |
| 62 | The score while a bot flies | Stays as it was. The player earns again once they are back |
| 63 | Returning after a page reload | Works in the same tab, because the secret key is kept for that tab only |
| 64 | The same player in two tabs | The newest one gets the seat, and the other says so |
| 65 | Breaking the rules, such as damaged messages | The player is removed and the seat is not kept |
| 66 | Choosing modes and places in Find match | Tick any places, or "Any place", and pick free for all, two teams or either. Searching starts when the player presses the button, not when the screen opens |

**Added while building Phase 6**

| # | Point | Choice |
|---|---|---|
| 67 | Where are practice choices made? | On a screen of their own, with place cards, mode and bot skill. They no longer fit on the title screen |
| 68 | Personal bests | Kept apart for each place, mode and bot skill. Earlier Coral Islands bests stay |
| 69 | Points for winning as a team | 300 for each player on the winning team, including those already shot down |
| 70 | Places in team mode | The winning team is 1st and the other 2nd, decided when the round ends |
| 71 | Telling teams apart without colour | Red planes have wing stripes and blue planes have discs. Teammates have round markers, enemies have triangles |
| 72 | Shots and teammates | Bullets pass through teammates, so nobody can block or hurt their own side |
| 73 | Spectating in team mode | Only teammates while any of them flies, then everyone |
| 74 | Uneven teams | The server moves the newest player when Find match teams are uneven. Private rooms allow up to 4 on each side, and bots fill the rest |
| 75 | Canyon walls near the edge of the arena | The canyons close gently before the edge, because the automatic turn back steered planes into the walls |
| 76 | Card pictures | Small pictures taken from the game itself, about 35 KB for all four |

## Phase 7

| # | Point | Choice |
|---|---|---|
| 77 | Everyone leaves a match that counts | The server plays the rest quickly without them, so their scores are still saved |
| 78 | Scores of 0 | Not saved |
| 79 | Order of level scores | More planes shot down first, then the earlier one |
| 80 | The database is away | Matches go on. Scores wait in memory and are tried again, up to 500. A server that stops for good loses them |
| 81 | No database set | Scores are kept in memory, and the screen says they are cleared when the server restarts |
| 82 | Old scores | Those outside the best 100 of a map are deleted after 2 days |
| 83 | Automatic quality | Four steps of resolution, effects, trees and small clouds. Phones start on the second. It ignores time when the page is not in front, and does not lower looks for a device that is capped at 30 fps |
| 84 | Reduced motion | No camera tilt, no widening view on boost, no circling at the results, and a softer red flash. Follows the device until the player chooses |
| 85 | Playing without a connection after installing | Not included. The home screen icon opens the normal page |
| 86 | Settings during an online round | The round goes on and the plane flies straight, the same as the pause menu |

## Phase 8

| # | Point | Choice |
|---|---|---|
| 87 | The server is told to stop during a match | Players see a banner. The match gets up to 25 s to finish. If it does not, its scores are not saved |
| 88 | After a restart | Players go to the title screen with the reason, instead of trying to get back into a room that is gone |
| 89 | Backups | Made by hand with `npm run scores`, as a file on your computer. A restore only adds missing scores and never changes one |
| 90 | Testing a restore | `npm run scores -- test` uses a separate table in the same database and removes it afterwards |
| 91 | Testing the database code | PGlite, real Postgres that runs inside the tests. Development only, approved by you |
| 92 | The name | **Decided by you:** it stays "Air Striker", knowing that other games use it |

## Rounds and storm

| # | Gap | Default |
|---|---|---|
| 9 | A random storm centre could land inside a mountain | Each map lists safe end points, and the seed picks one |
| 10 | How fast is the final health loss? | Starts at 1/s at 4:30 and rises by 0.2/s each second. A full-health plane falls after about 27 s, at 4:57 |
| 11 | Is the final health loss "the storm" for crash credit? | Yes |
| 12 | Does double damage count towards the 30 needed for an assist? | Yes, actual health removed counts |
| 13 | Two players damaged a plane before it crashed. Who gets it? | The most recent one. The other can earn an assist |
| 14 | Finishing-place points when planes fall in the same tick | Order by the spec's tie rules. A full tie shares the higher place |

## Matches and players

| # | Gap | Default |
|---|---|---|
| 15 | Someone quits while still flying | A bot takes over for the rest of the round. Their score stops there |
| 16 | A dropped player does not return within 30 s | The bot keeps flying. Their seat is released |
| 17 | Do points earned by the stand-in bot count? | No. The player keeps the score they left with |
| 18 | Players in one group ticked different places | Group only players who share a place. "Any" matches everything |
| 19 | What happens after a matchmade round? | The room stays together. Newcomers replace bots before the next round |
| 20 | How are teams chosen? | Matchmaking balances humans. In private rooms players choose |
| 21 | Bot skill in Find match | Normal |
| 22 | The private room host leaves | The longest-present player becomes host |

## Leaderboard

| # | Gap | Default |
|---|---|---|
| 23 | When does "today" start? | Midnight UTC |
| 24 | Names are not unique without accounts | Several entries can share a name. Store only name, score, map, mode and time |
| 25 | Offensive names | A small server-side word filter, replaced with "Pilot" and a number |
| 26 | Is "2 human players" counted at the start or end? | At round start |
