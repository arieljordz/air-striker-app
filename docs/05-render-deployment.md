# 5. Deploying on Render (free tier, by hand)

Render facts checked 27 December 2026. These steps were used for the first deploy.

## Verdict

The free tier suits testing and a small launch with friends. It does not suit a busy public game. Practice mode is unaffected, because it runs in the player's browser.

## What the free tier means for the game

| Free tier limit | Effect | Our answer |
|---|---|---|
| [Sleeps after 15 minutes](https://render.com/docs/free) without traffic, and takes about a minute to wake | The first online player waits | Host the page separately, show "Waking the server", and offer practice meanwhile |
| [0.1 CPU and 512 MB memory](https://render.com/docs/free) | Few matches at once | `MAX_ROOMS` limits the number of rooms. Step 5 below shows how to choose it |
| [5 GB of outbound traffic a month](https://render.com/docs/outbound-bandwidth), shared by all services, WebSocket included | The tightest limit | Compact binary snapshots and a small download |
| [Local files are lost](https://render.com/docs/free) on sleep, restart or deploy | A SQLite file would lose all scores | Keep scores in an outside database |
| Render may restart free services at any time | Running matches end | Tell players, then let them find a new match |
| 750 running hours a month | Enough for one server | Run only one free web service |

## How far 5 GB goes

Measured on the development computer in two full rooms, at the network connection itself: **3.1 KB a second for each player**.

| Use | Traffic | In 5 GB |
|---|---|---|
| One player online for an hour | About 11 MB | About 450 player-hours |
| A room with 8 real players for an hour | About 90 MB | About 56 hours |
| One first visit to the page | About 0.23 MB | About 22,000 visits |
| Practice | Nothing after the page has loaded | No limit |

Example month: 1,000 first visits and 300 player-hours use about 3.5 GB. That is an average of 10 player-hours a day.

To check it: `/healthz` shows `sentMb`, the game traffic since the server started, and `hoursUp`. The monthly total for both services is in Render's dashboard, and that is the number that counts.

**Billing:** without a payment method, Render [stops services](https://render.com/docs/outbound-bandwidth) once the limit is passed. With one, it charges $0.15 per GB.

## Setup

```
Player's browser
   |-- page and game files --> Render Static Site (free)
   |-- online play (wss) ----> Render Web Service (free, Node)
                                   |-- scores --> Neon Postgres (free)
```

- **Static site:** [free and served from a CDN](https://render.com/docs/static-sites), so the game should open even while the server sleeps.
- **Neon for scores:** its [free plan](https://neon.com/pricing) is permanent, needs no card and does not remove idle projects. Render's own free Postgres [expires after 30 days](https://render.com/docs/free).
- If the database is unreachable, matches still work and only the online boards are unavailable.

## Manual steps

**Before you start:** the code must be in a GitHub, GitLab or Bitbucket repository. You also need Render and Neon accounts. Create the accounts and enter all secrets yourself.

**1. Database, for high scores**
1. Create a free Neon project, in the region closest to your Render server.
2. Copy its connection string. Keep it secret and never commit it.
3. Add it to the game server as `DATABASE_URL` (step 2). The server makes its own table, so there is nothing to run.

Without it the game still works, but high scores are cleared at every restart.

**2. Game server**
1. In Render, choose **New > Web Service** and connect the repository.
2. Pick the region closest to your players, such as Singapore for Southeast Asia. It [cannot be changed later](https://render.com/docs/regions).
3. Use these settings:

| Setting | Value |
|---|---|
| Runtime | Node |
| Build command | `npm ci --include=dev && npm run build:server` |
| Start command | `npm run start` |
| Instance type | Free |
| Health check path | `/healthz` |
| Auto-deploy | Off, so you choose when to deploy |

4. Add environment variables:

| Name | Value |
|---|---|
| `NODE_VERSION` | `24` |
| `ALLOWED_ORIGIN` | The static site address, added after step 3 |
| `MAX_ROOMS` | `2` to start with. Raise it after step 5 |
| `DATABASE_URL` | The Neon connection string. Secret |

Render sets `PORT` itself, and the server must use it.

**3. Game page**
1. Choose **New > Static Site** and connect the same repository.
2. Build command: `npm ci --include=dev && npm run build:client`. Publish directory: `dist/client`.
3. Add these environment variables:

| Name | Value |
|---|---|
| `NODE_VERSION` | `24` |
| `VITE_SERVER_URL` | The server address, such as `wss://your-server.onrender.com`. It is public, so never put a secret in a `VITE_` variable |

4. Copy the site address, such as `https://your-game.onrender.com`, into the server's `ALLOWED_ORIGIN`, then deploy the server again. Until then online play is refused.

`VITE_SERVER_URL` is built into the page. If you change it, deploy the static site again.

**4. Check it**
1. Open `/healthz` on the server address. It should show `"ok":true`.
2. Open the game and play a practice round.
3. Play online from two devices, one on mobile data.
4. Finish a Find match round with 2 real players and at least one point, then open **High scores**. It should not say that scores are cleared at a restart. Restart the server and check that the score is still there.
5. Leave it for 20 minutes and check that the waking message works.

**5. Measure it**
1. While a round is being played, open `/healthz` and look at `lastTenSeconds`:

| Number | Meaning | Good |
|---|---|---|
| `cpuPercent` | Share of one whole processor. The free tier allows 10 | Under 5 |
| `latestByMs` | How late the server's clock ran at worst | Under 50 |
| `kbPerSecond` | Game traffic to all players | About 3 to 4 for each player |

2. If they stay good with every allowed room playing, raise `MAX_ROOMS` by one and repeat. If not, lower it.

**6. Updating**
1. Push the code, then use **Manual Deploy** on the server first and the static site second.
2. Deploy when nobody is playing, because it ends running matches.
3. Always deploy both. If the message format changed, an old page is told to reload, and cannot play online until the new page is up.
4. If it goes wrong, roll back to the previous deploy in the dashboard.

Players in a match see "The server is about to restart", and the match gets up to 25 seconds to finish. Afterwards they are told that the server restarted.

HTTPS is included, so there is no certificate to set up. A custom domain is optional.

## Launch check

Do these in order, before sharing the address.

1. Run `npm run check` on your computer. Everything must pass.
2. Set `DATABASE_URL` on the server, then deploy the server and the page.
3. Open `/healthz`. It should show `"ok":true`.
4. Play one Find match round with 2 real players, one of them on mobile data. Score at least one point.
5. Open **High scores**. The score should be there, without a note that scores are cleared at a restart.
6. Restart the server in Render during a private match. The banner should appear, and the score from step 4 should still be there afterwards.
7. Make a backup and test it, as described below.
8. Try the game on an Android phone and, if you can, an iPhone. Add it to the home screen.
9. Decide on the name. See [Feasibility](01-feasibility.md#the-name).

## Backups

High scores are the only thing the game stores. Make a backup before each deploy that changes the server, and about once a month.

**Once:** add a line `DATABASE_URL=` with your Neon connection string to `deploy/.env.server` on your computer. Git ignores that file. Never put the string anywhere else in the project.

| Command | What it does |
|---|---|
| `npm run scores -- backup` | Saves every score to a new file in `backups/`. Changes nothing in the database |
| `npm run scores -- test backups/<file>` | Restores into a separate table, compares every score, and removes that table. The real scores are not touched |
| `npm run scores -- restore backups/<file>` | Adds the scores that are missing. Safe to repeat |

Backup files contain player names and scores. Git ignores the folder, so copy the files somewhere safe yourself.

**If the database is lost:** create a new Neon project, put its connection string in Render and in `deploy/.env.server`, run the restore command, then deploy the server again.

## When to upgrade

Upgrade if the CPU limit causes stutter or the wake-up delay puts players off. The next [server size](https://render.com/pricing) is $7 a month with 0.5 CPU, five times the free amount. The 5 GB allowance stays the same, so extra traffic would still cost $0.15 per GB.

## Still to confirm

- How many rooms 0.1 CPU can run at 60 ticks a second. One full room takes about 0.3% of a core on the development computer, without network handling. Render's processors may be much slower.
- Whether Render passes on the player's real address reliably. The limit per address depends on it, while the total limits do not.
- Neon region choices, checked when you create the project.
