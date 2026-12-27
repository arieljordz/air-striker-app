# Air Striker: planning docs

**Status:** Phases 1 (flight), 2 (combat), 3 (full round), 4 (online), 5 (finding matches and returning after a drop) and 6 (four places and teams) are approved. Phase 4 is live on Render. Phase 7 (high scores, settings and performance) is built and waits for approval. Phase 8 has not started.

**To run it:** `npm install`, then `npm run dev`. Use `npm run dev:phone` to open it from a phone on the same Wi-Fi. `npm run check` runs every check. Press the backquote key, or add `?debug` to the address, to see the frame rate. Choose bot skill on the title screen. Online play works in both, with nothing else to start: open two tabs, or a tab and a phone.

The game spec is [air striker game idea.md](../air%20striker%20game%20idea.md). These docs add to it and do not repeat it.

| Doc | What it answers |
|---|---|
| [1. Feasibility](01-feasibility.md) | Can this be built? What are the risks? |
| [2. Decisions](02-decisions.md) | Where is the spec unclear, and what default do we use? |
| [3. Architecture](03-architecture.md) | How do the parts fit together? |
| [4. Roadmap](04-roadmap.md) | What gets built, in what order, and when is it done? |
| [5. Render deployment](05-render-deployment.md) | How does it go live on Render's free tier, by hand? |

If the docs disagree, an approved entry in Decisions wins, then the spec, then the other docs.
