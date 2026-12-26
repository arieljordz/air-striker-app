# 5. Deploying on Render (free tier, by hand)

Render facts checked 27 December 2026. **Do not follow the steps yet:** there is nothing to deploy until Phase 4, when the commands below will be confirmed.

## Verdict

The free tier suits testing and a small launch with friends. It does not suit a busy public game. Practice mode is unaffected, because it runs in the player's browser.

## What the free tier means for the game

| Free tier limit | Effect | Our answer |
|---|---|---|
| [Sleeps after 15 minutes](https://render.com/docs/free) without traffic, and takes about a minute to wake | The first online player waits | Host the page separately, show "Waking the server", and offer practice meanwhile |
| [0.1 CPU and 512 MB memory](https://render.com/docs/free) | Few matches at once | Measure in Phase 4, then limit the number of rooms |
| [5 GB of outbound traffic a month](https://render.com/docs/outbound-bandwidth), shared by all services, WebSocket included | The tightest limit | Compact binary snapshots and a small download |
| [Local files are lost](https://render.com/docs/free) on sleep, restart or deploy | A SQLite file would lose all scores | Keep scores in an outside database |
| Render may restart free services at any time | Running matches end | Tell players, then let them find a new match |
| 750 running hours a month | Enough for one server | Run only one free web service |

## How far 5 GB goes

One player's share only. These are estimates, before network overhead.

| Snapshot format | Per player per hour | Player-hours in 5 GB |
|---|---|---|
| JSON | About 108 MB | About 46 |
| Compact binary | About 18 MB | About 280 |

Page downloads use the same 5 GB. At the spec's 3 MB limit, 1,000 first visits would use 3 GB of it. The target is therefore **under 1 MB**, with files cached for return visits.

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

**1. Database (Phase 7 only)**
1. Create a free Neon project, in the region closest to your Render server.
2. Copy its connection string. Keep it secret and never commit it.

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
| `DATABASE_URL` | The Neon connection string, from Phase 7 |

Render sets `PORT` itself, and the server must use it.

**3. Game page**
1. Choose **New > Static Site** and connect the same repository.
2. Build command: `npm ci --include=dev && npm run build:client`. Publish directory: `dist/client`.
3. Add `VITE_SERVER_URL` with the server address, starting with `wss://`. It is public, so never put a secret in a `VITE_` variable.
4. Copy the site address into the server's `ALLOWED_ORIGIN`.

**4. Check it**
1. Open `/healthz` on the server address.
2. Open the game and play a practice round.
3. Play online from two devices, one on mobile data.
4. Leave it for 20 minutes and check that the waking message works.

**5. Updating**
1. Push the code, then use **Manual Deploy** on the server first and the static site second.
2. Deploy when nobody is playing, because it ends running matches.
3. If it goes wrong, roll back to the previous deploy in the dashboard.

HTTPS is included, so there is no certificate to set up. A custom domain is optional.

## When to upgrade

Upgrade if the CPU limit causes stutter or the wake-up delay puts players off. The next [server size](https://render.com/pricing) is $7 a month with 0.5 CPU, five times the free amount. The 5 GB allowance stays the same, so extra traffic would still cost $0.15 per GB.

## Still to confirm

- How many rooms 0.1 CPU can run at 60 ticks a second. It could be only one or two, or need a lower tick rate.
- Real traffic per player, measured with the finished format.
- Neon region choices, checked when you create the project.
