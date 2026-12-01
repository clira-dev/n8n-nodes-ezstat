# n8n-nodes-ezstat

An n8n community node for [EzStat](https://ezstat.dev/?ref=n8n-node), a hosted metrics service that is drop-in StatHat compatible.

**Operations:** Record Count, Record Value, List Stats, Get Stat (with optional ISO `from`/`to`). Stats auto-create on first write. The node is `usableAsTool`, so n8n AI Agents can call it.
**Credential:** EzStat API key, sent as `Authorization: Bearer <key>` (v1 API, https://ezstat.dev/docs). The credential test calls `GET /api/v1/stats`.

Plans: Free $0 (no card, limited free spots; 10 stats, 300k datapoints/month, 30-day retention, no alerts), Indie $19, Pro $49, Scale $99 a month.

## Install
In n8n: Settings → Community Nodes → Install → `n8n-nodes-ezstat` (once it's on npm). For local testing, clone this repo, then run `npm install && npm run build` and link it into `~/.n8n/custom`.

Status: early beta (0.1.0). Issues and feedback are welcome.

Docs: https://ezstat.dev/docs
