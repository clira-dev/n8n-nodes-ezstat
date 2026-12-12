# n8n-nodes-ezstat

An n8n community node for [EzStat](https://ezstat.dev/?ref=n8n-node), a hosted metrics service that is drop-in StatHat compatible.

**Operations:** Record Count, Record Value, List Stats, Get Stat (with optional ISO `from`/`to`). Stats auto-create on first write. The node is `usableAsTool`, so n8n AI Agents can call it.
**Credential:** EzStat API key, sent as `Authorization: Bearer <key>` (v1 API, https://ezstat.dev/docs). The credential test calls `GET /api/v1/stats`.

Plans: Free $0 (no card, limited free spots; 10 stats, 300k datapoints/month, 30-day retention, 1 email alert), Indie $19, Pro $49, Scale $99 a month.

## Retries and duplicates
Record Count and Record Value send a stable `timestamp` (the execution's start time, epoch milliseconds) and an idempotency key `ikey` (a SHA-256 over the n8n instance id, workflow id, execution id, node id, node name, run index and item index). EzStat deduplicates on stat + timestamp + ikey, so **Retry On Fail inside one execution** re-sends the same point and it is recorded once. n8n's **Retry execution** starts a new execution, so it is not deduplicated. A write counts as successful only on HTTP 200 with `{"status":"ok"}` (plus an optional `replay` field); any other reply is reported as an error with the server's message.

This needs **n8n 1.121.0 or newer** (the first releases that expose the execution start time). On older n8n, or if n8n supplies no execution id, a write fails without sending.

## Install
This package is not on npm yet. To install from source, clone this repo, run `npm install && npm run build`, and link the folder into `~/.n8n/nodes` (for example `mkdir -p ~/.n8n/nodes && cd ~/.n8n/nodes && npm install /path/to/n8n-nodes-ezstat`), then restart n8n.

## Development
`npm run build`, `npm test` (unit tests for the retry-safe write path), `npm run lint`.

Status: early beta (0.1.1). Issues and feedback are welcome.

Docs: https://ezstat.dev/docs
