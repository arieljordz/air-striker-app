# 3. Architecture

## Overview

```
Online                                    Practice

Browser              Server               Browser tab
+----------------+   +----------------+   +------------------+
| client/        |   | server/        |   | client/          |
|  render, input |   |  matchmaking   |   |  render, input   |
|  prediction    |<->|  rooms         |   |        |         |
|  sim/ (own     |ws |  sim/ (whole   |   |  sim/ (whole     |
|  plane only)   |   |  round)        |   |  round)          |
+----------------+   |  leaderboard   |   +------------------+
                     +----------------+
```

The client talks to a small **room connection** interface: send input, receive snapshots and events. Practice connects it to a local room, online play to a WebSocket. Rendering and HUD code do not know which is in use, so Phase 4 adds networking without rewriting the game.

## Module rules

| Folder | May import | Must not touch |
|---|---|---|
| `shared/` | nothing | everything else |
| `sim/` | `shared/` | Three.js, DOM, network, clock, `Math.random()` |
| `client/` | `sim/`, `shared/` | `server/` |
| `server/` | `sim/`, `shared/` | `client/` |

A test scans the imports and fails if these rules are broken.

## Simulation

One tick is 1/60 s, always in this order:

1. Read one input per plane. Bots produce theirs here.
2. Move planes: steering, boost, edge and ceiling rules.
3. Fire guns, move bullets, and test each bullet's whole path.
4. Test terrain and obstacle crashes.
5. Apply pickups, then storm damage.
6. Resolve all eliminations together, then credit, score and places.
7. Check for the end of the round.

Resolving eliminations together is what makes same-tick ties fair. State is plain data, so it can be copied for tests, snapshots and prediction. Rendering blends between ticks, so any screen refresh rate works.

"Same seed, same result" is promised within one runtime only. Different browsers may round maths differently, and the server's corrections cover that online.

## Maps

Each map is one data file: size, ceiling, terrain, obstacles, spawns, pickups, storm end points, clouds, lighting and sky.

- Terrain is a height function built from data and a seed. Collision and visuals both use it.
- Places on land start from level ground, with canyons and rivers cut along paths. Each map is prepared once, so height lookups stay quick.
- Cloud banks are part of the map. The same shapes hide planes from radar, arrows, aim assist and bots, and are drawn on screen.
- Cover points tell bots where low flying is safe between walls and towers.
- The page builds one place at a time and gives the memory back when it changes.
- Obstacles are boxes, cylinders and spheres. Arches and bridges are made from several.
- A test checks every map: spawns are in open air, pickups are reachable, and storm end points are flyable.

## Network messages

| From client | Contents |
|---|---|
| `hello` | protocol version, name, optional session key |
| `find` / `create` / `join` / `leave` | modes and places, room settings, or code |
| `set` / `start` | the host changes the settings or starts |
| `team` | the player moves to the other team in a private room |
| `input` | sequence number, steer x and y, fire, boost, time of the view the player saw |

| From server | Contents |
|---|---|
| `welcome` / `reload` | session key, or "please reload" for an old version |
| `room` | players, bots, settings, state, countdown |
| `snapshot` (binary) | tick, last input used, planes, storm, about 20/s |
| `event` | shots, hits, eliminations, pickups, warnings |
| `results` | places, scores, winners |

**Own plane:** apply input at once, keep it, then replay unconfirmed inputs when a snapshot arrives. Small errors blend away and large ones snap.

**Other planes:** drawn 100 ms in the past, between two snapshots.

**Hits:** the server tests bullets against where targets were in the shooter's view. It works out that delay itself, limits it to 200 ms, and never trusts the client's time alone.

**Shots:** sent once when fired. Clients draw the flight themselves, and only the server decides hits.

## Server

The page is a static site. One Node.js process handles WebSockets, the leaderboard and `/healthz`, and holds rooms in memory. It accepts connections only from the page's address. A restart ends current matches, which is acceptable for this version. On a shutdown signal, the server stops new matches, tells players it is restarting, and gives running matches up to 25 s. Then it closes connections with code 1012, and the page explains what happened instead of trying to get back in.

Fast-forwarding a round runs in short slices so other rooms stay on time. On a slow server it may take a while, so players can leave at once and their score is still saved.

When the server is asleep, the client keeps retrying with growing delays, shows "Waking the server", and offers practice. It never runs while a human is still flying.

**Safety**
- Check message shape, size, rate, connections per address, and origin.
- Steering values are limited to their valid range. Non-numbers are rejected.
- Session keys are random, secret, and never sent to other players.
- Names are cleaned on the server and shown as text only.
- Behind a proxy, trust the forwarded address only from that proxy.

## Leaderboard

One `scores` table: id, name, score, eliminations, map, mode, time. Indexed by map and score, and by map and time. The game uses a small interface with `add` and `top(map, period)`, so the database can be replaced. Online it uses Postgres on Neon, and tests use memory. A failed save is retried and never interrupts a match.

The page reads lists with `GET /scores?map=red-canyon&period=today`. There is no way to send a score: the server writes them itself when a Find match round ends that began with at least 2 real players. Lists are kept in memory until a new score or a new day changes them, so readers rarely wake the database.

## Client performance

- One instanced mesh each for bullets, particles, clouds and prop types.
- Objects are created at load and reused. None are created per frame.
- Quality drops in steps: resolution, effects, then trees and small clouds. It recovers slowly to avoid flicker. Nothing that matters to the rules is ever hidden.
- A hidden debug overlay shows fps, draw calls, delay and correction size from Phase 1 onwards.
- In development, `?debug&lag=150&jitter=30&loss=2` in the page address shows it and pretends the connection is bad.
