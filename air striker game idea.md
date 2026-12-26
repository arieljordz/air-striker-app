# Build prompt: Air Striker (3D multiplayer airplane dogfight)

You are a senior game developer. Build the game described below, one phase at a time. "Air Striker" is a working title, so keep the name in one constant.

## 1. The game

- A free 3D arcade dogfight that runs in the browser, on desktop and mobile, with no install and no account.
- Up to 8 players fly small propeller planes in one sky and shoot each other down. There are no respawns: the last plane standing wins the round. Every round also earns a score, which counts towards the high-score boards.
- Players choose the place they fight in. Bots fill empty seats, so a match can always start.
- It should feel fast, readable and forgiving. This is an arcade game, not a flight simulator.
- All names, code, art, maps and sounds must be original. Do not copy code or assets from any existing game.

## 2. Tech stack

| Part | Use |
|---|---|
| Language | TypeScript (strict) everywhere |
| Client | Vite, Three.js (WebGL), plain HTML and CSS for menus and HUD |
| Server | Node.js with the `ws` WebSocket library |
| Leaderboard | SQLite behind a small repository interface, so it can be swapped later |
| Audio | Web Audio API, sounds synthesized in code |
| Tests | Vitest |

Do not add a game engine, a UI framework or a physics library. Ask before adding any other dependency.

## 3. Structure

```
src/
  sim/       game rules only: const, flight, weapons, bots, maps, scoring, match, room
  client/    render, camera, input, touch, hud, menu, net, sound, effects
  server/    http, websocket, matchmaking, rooms, leaderboard
  shared/    message types and protocol version
tests/
```

Rules that must never be broken:

1. `sim/` never imports from `client/` or `server/`, and never touches Three.js, the DOM or the network.
2. The server and the client run the same `sim/` code. Solo practice runs the same room inside the browser tab.
3. Every balance number lives in `sim/const.ts`.
4. Players and bots use the same flight function. Bots only produce inputs, exactly as a player does.
5. The simulation uses a seeded random generator, never `Math.random()`.

## 4. Flight and controls

The plane always flies forward. The player steers, fires and boosts.

- Steering turns and climbs the plane, and it banks by itself. It levels out slowly when the player lets go.
- Planes cannot stall. Near the ground they pull up automatically. Hitting a mountain or building destroys the plane.
- At the edge of the arena, show "Turn back" and steer the plane towards the centre. Above the ceiling, push the nose down.
- Chase camera behind the plane, smoothed, with a wider view while boosting.

| Action | Desktop | Mobile |
|---|---|---|
| Steer | Mouse, or WASD / arrow keys | Left thumb: floating joystick |
| Fire | Hold left click or Space | Fire button, with an auto-fire option (on by default) |
| Boost | Shift | Boost button |
| Scoreboard | Tab | Scoreboard button |
| Menu | Esc | Menu button |

Settings, saved on the device: invert vertical, sensitivity, auto-fire, volume, graphics quality, left-handed touch layout.

## 5. Combat

Starting values, to be tuned by playtesting:

| Rule | Value |
|---|---|
| Health | 100 |
| Normal / boost speed | 95 / 160 m/s |
| Boost | About 3 s when full, refills in about 8 s |
| Gun | About 11 shots/s, 10 damage, 430 m/s bullets, 1.5 s life |
| Overheating | About 3 s of constant fire, then 1.5 s cooldown |
| Aim assist | Bends shots towards a target within about 4° (6° on touch) |
| Healing | None over time. Only repair pickups restore health |
| Respawn | None. One life per round |
| Start of round | Planes start evenly spaced around the map, facing the centre, with guns locked for the first 3 s |

Bullets are real moving projectiles, tested along their whole path each tick so they never skip through a plane.

Pickups float at fixed places on each map and return after 30 s: repair (+40 health), full boost, and double damage for 8 s.

## 6. Rounds and scoring

**Modes**
- **Free for all:** 8 planes, one life each. The last plane standing wins.
- **Two teams:** 4 against 4, no friendly fire. The last team with a plane flying wins, and shot-down teammates share the win.

**Flow:** lobby, 5 s countdown, round of up to 5 minutes, results for 12 s, then next round. Nobody joins a running round. Late arrivals watch and play in the next one.

**The storm** stops players from winning by hiding:
- At 1:30 a storm wall appears and shrinks the safe area towards a random point, reaching a radius of about 300 m at 4:00.
- Outside it, planes lose 5 health/s, rising to 15 health/s by 4:00.
- At 4:00 repair pickups stop. From 4:30 every plane loses health, slowly at first and then faster, so the round always ends by about 5:00.
- The radar shows the current safe area and where it is shrinking to. Warn the player clearly when they are outside it.

**After being shot down,** the player sees their place and score, then can watch the remaining planes, switch between them, or leave for a new match at once. Leaving does not cancel their score. In team mode, players may watch only their own teammates while any are alive.

If every human is out, simulate the rest of the round quickly and show the results instead of making people wait.

| Event | Points |
|---|---|
| Elimination | 100 x multiplier |
| Assist (30+ damage within 8 s before the elimination) | 40 |
| Shooting down the current score leader | +50 |
| Finishing place, free for all | 1st 500, 2nd 250, 3rd 100 |
| Winning team | +300 for each member |

- The multiplier is x1 for the first elimination of the round, x2 for the second, and so on up to x5.
- A crash, or a loss to the storm, within 6 s of taking damage from a player counts as an elimination for that player.
- Survival decides the winner, even if another player has a higher score. The results screen shows both.
- If the last planes fall in the same tick, the higher score wins, then more eliminations, then a shared win.
- The current score leader has a small crown visible to everyone.

**High scores**
- Save a personal best on the device.
- Keep an online top 100 per map, for today and all time.
- Only the server writes scores, and only from online matches with at least 2 human players. Never accept a score sent by a client.

## 7. Places

The player sees each place as a card with a picture, a name and a one-line description.

| Place | Look | What makes it play differently |
|---|---|---|
| Coral Islands | Bright noon, turquoise sea, green islands | Open sky, best for beginners |
| Red Canyon | Desert sunset, deep canyons, stone arches | Low chases through tight gaps |
| Frost Peaks | Pale morning, snowy mountains, cloud banks | Clouds hide planes, peaks block shots |
| Neon Harbor | Night city, towers, bridges, searchlights | Cover between buildings, planes easy to spot by their lights |

**How a place is chosen**
- Find match: players tick one or more places, or "Any". The matchmaker picks one that suits the group.
- Private room: the host picks.
- Practice: the player picks.

Each map is a data file: size, ceiling, terrain, obstacles, spawn points, pickups, lighting and sky. Adding a map must not require changes to game code. Collision and visuals must come from the same data.

## 8. Ways to play

1. **Find match:** choose modes and places. Start when 8 players are found, or after 15 s with bots filling the rest.
2. **Play with friends:** create a room with a 4-letter code and a shareable link. The host sets mode, place, bot skill and storm speed.
3. **Practice:** offline against bots, at easy, normal or hard.

Players type a name of up to 14 characters. Clean it on the server and show it as text, never as HTML.

## 9. Bots

- Three states: roam, hunt, and break away when too close or badly hurt.
- At most 3 bots may hunt the same player at once.
- Skill changes reaction time, aim error and turn sharpness. Bots never get extra health, speed or damage.
- Bots avoid terrain, stay inside the safe area, collect pickups and fight each other as well as humans.
- Bots are labelled as bots on the scoreboard.

## 10. Networking

- The server decides everything. Clients send inputs only (steer, fire, boost, sequence number), never positions, hits or scores.
- Fixed simulation at 60 ticks/s on client and server. Send snapshots about 20 times/s.
- The client predicts its own plane, then corrects smoothly when the server disagrees.
- Other planes are drawn about 100 ms in the past, interpolated between snapshots.
- The server checks hits with limited lag compensation, up to 200 ms.
- Start with JSON messages. Switch snapshots to binary only if measurements show it is needed.
- Include a protocol version. An outdated page is told to reload.
- On disconnection, a bot flies the plane for 30 s while the client reconnects with a secret session key. If the plane is shot down meanwhile, the player returns as a spectator.
- Validate every message, limit message size and rate, limit connections per address, and check the WebSocket origin.

## 11. Look, sound and interface

- Bright, toy-like, low-poly style with a clear silhouette for every plane. Each player has a colour, and teams also have distinct wing markings so colour is not the only cue.
- Effects: tracers, hit sparks, smoke below 40% health, spinning falls, explosions, wing trails while boosting.
- Sounds: engine that follows speed, guns, hit confirmation, damage, explosion, pickup, countdown, storm warning, victory. Start audio only after the first tap or click.
- HUD: health, boost, gun heat, score, multiplier, planes left, storm timer, elimination feed, radar, and arrows pointing to off-screen enemies.
- Title screen: the game name over a live scene of planes flying, with the three ways to play.
- Support reduced motion (no camera shake), keyboard-usable menus and readable contrast.

## 12. Mobile

- Landscape for play, with a "rotate your phone" screen in portrait. Menus work in both.
- Respect safe areas and notches. Touch targets are at least 44 px. Prevent page scrolling, zooming and text selection during play.
- Installable as a home screen web app.
- When the phone is locked or the app is switched, disconnect cleanly and resume on return.

## 13. Performance targets

- 60 fps on an ordinary laptop, and at least 30 fps on a mid-range Android phone.
- First playable screen under 3 MB downloaded.
- Use instancing for bullets, particles, clouds and props. Pool objects, and create none per frame.
- Lower resolution and effects automatically when the frame rate drops.

## 14. Build order

Complete one phase, run it, test it, show the result, then stop and wait for approval before starting the next.

| Phase | Build | Done when |
|---|---|---|
| 1 | One plane flying over Coral Islands, camera, desktop and touch controls | Flying feels good on a computer and on a phone |
| 2 | Guns, damage, crashes, bots, effects, quick restart | A one-life fight against 7 bots is fun with no menus or score |
| 3 | Rounds, storm, scoring, finishing places, spectating, HUD, results, sound | A full practice round works offline and always ends with a winner or a shared win |
| 4 | Server, rooms by code, prediction, interpolation | Two devices play together, and stay smooth with 150 ms of simulated delay |
| 5 | Matchmaking, bot filling, waiting for the next round, reconnection | A dropped player returns to the same plane and score, if it is still flying |
| 6 | The other three places, place selection, team mode | All places work in every way to play |
| 7 | Online leaderboard, settings, mobile polish, performance | Targets in section 13 are met |
| 8 | Deployment with Docker, HTTPS and WSS, health check, README | A new developer can run and deploy it from the README |

## 15. Tests

Write automated tests for flight limits, bullet hits, scoring and multiplier, assists and crash credit, finishing places, storm damage, rounds always ending, simultaneous eliminations, team wins, bot hunting limits, message validation, and the same seed and inputs producing the same result in the same runtime.

## 16. Not in this version

Accounts, chat, payments, ads, skins shop, native app store builds and voice. Do not build these or prepare for them.

## Start now

1. Reply with a short plan for Phase 1 and any question that truly blocks you. For everything else, choose a sensible default and list it.
2. After I approve, build Phase 1 only.
