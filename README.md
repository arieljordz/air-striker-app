# Air Striker

A 3D dogfight for up to 8 players that runs in the browser, on computers and phones. Bots fill the empty places.

## Run it

You need [Node.js](https://nodejs.org) 22.12 or newer. Render uses 24.

```
npm install
npm run dev
```

Open the address it prints. Practice and online play both work, with nothing else to start. To try online play alone, open two tabs.

| Command | What it does |
|---|---|
| `npm run dev` | Runs the page and the game server together |
| `npm run dev:phone` | The same, also reachable from a phone on the same Wi-Fi |
| `npm test` | Runs every test except the browser tests. Takes a minute or two |
| `npm run test:e2e` | Plays the game in a real browser with Playwright. See [Browser tests](#browser-tests) |
| `npm run check` | Types, tests and both builds. Run it before every deploy |
| `npm run build:client` | Builds the page into `dist/client` |
| `npm run build:server` | Builds the server into `dist/server` |
| `npm start` | Runs the built server |
| `npm run scores -- backup` | Saves the high scores to a file. See [Backups](docs/05-render-deployment.md#backups) |

Press the backquote key, or add `?debug` to the address, to see the frame rate. In development, `?debug&lag=150&jitter=30&loss=2` pretends the connection is bad.

## Browser tests

Install the browser once, and again after updating Playwright:

```
npx playwright install chromium
```

`npm run test:e2e` starts its own copy of the game on port 5199, so `npm run dev` can stay open. Only `e2e/drawing.spec.ts` draws the 3D scene, because without a graphics card that takes nearly all of the computer. `npm run test:e2e:ui` shows them step by step, and `npx playwright show-report` opens the last results. They are not part of `npm run check`.

## Settings from outside

Nothing is needed for development.

| Name | Used by | Meaning |
|---|---|---|
| `VITE_SERVER_URL` | Page, when it is built | Address of the game server. Public. Without it the page only has practice |
| `ALLOWED_ORIGIN` | Server | Address of the page, which may connect. Several are separated by commas |
| `DATABASE_URL` | Server and backups | Postgres connection string. **Secret.** Without it, high scores are lost at every restart |
| `MAX_ROOMS` | Server | Most rooms at once. 4 if not set |
| `PORT` | Server | 10000 if not set. Render sets it |

Files named `.env*` and the `backups` folder are ignored by Git. Never commit a secret.

## Where things are

| Folder | Contents | May use |
|---|---|---|
| `src/sim` | The rules: flight, guns, storm, bots, scoring, places. The same input always gives the same result | `sim`, `shared` |
| `src/shared` | Messages between page and server | `shared` |
| `src/client` | Drawing, sound, controls and screens | `sim`, `shared` |
| `src/server` | Rooms, finding matches, high scores | `sim`, `shared` |
| `tests` | Tests, including one that enforces this table | everything |
| `e2e` | Browser tests | The running page |

Things to know before changing something:

- Balance numbers are all in `src/sim/const.ts`.
- The server decides everything in online play. The page only sends steering and buttons.
- When a message changes, raise `PROTOCOL` in `src/shared/protocol.ts`, and deploy the server and the page together.
- To rename the game, change `src/shared/app.ts` and `public/manifest.webmanifest`. A test checks that they match. Then change the description in `index.html` if needed.

## Put it online

Follow [the Render guide](docs/05-render-deployment.md). It uses free plans only and no Docker.

## More

[Planning docs](docs/README.md): decisions, architecture and roadmap. Licences of included software are in [public/licences.txt](public/licences.txt). This project itself has no licence yet, so others may not reuse its code.
