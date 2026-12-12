import { createHash } from 'crypto';

// Pure request construction / reply validation for the Record Count / Record Value operations.
// Deliberately free of any n8n-workflow import so it can be unit-tested (tests/send-metric.test.mjs)
// with a mocked helpers.httpRequest and no n8n install.

/** The v1 write reply on success: {"status":"ok"} plus an optional `replay`. */
export const SUCCESS_STATUS = 'ok' as const;

export interface SendMetricInput {
	statName: string;
	metricType: 'count' | 'value';
	amount: number;
	/** Execution start, epoch milliseconds: stable for this logical event (see deriveTimestampMs). */
	timestampMs: number;
	ikey: string;
}

export interface HttpRequestOptions {
	method: 'POST';
	url: string;
	body: Record<string, unknown>;
	headers: Record<string, string>;
	json: true;
	returnFullResponse: true;
	ignoreHttpStatusErrors: true;
	disableFollowRedirect: true;
}

export interface IdentityParts {
	/** n8n instance id (per installation); '' when unavailable. */
	instanceId?: string | null;
	/** Workflow id; '' when unavailable. */
	workflowId?: string | null;
	executionId?: string | null;
	nodeId: string;
	/** Node name; n8n distinguishes nodes by name and imported node ids can repeat. */
	nodeName?: string | null;
	runIndex: number;
	itemIndex: number;
}

/**
 * ikey = "n8n-" + sha256 (64 hex) over an unambiguous JSON encoding of
 * [instanceId, workflowId, executionId, nodeId, nodeName, runIndex, itemIndex]. The server dedupes on
 * (stat, t, ikey), so every field that distinguishes two logical events is hashed verbatim
 * (no normalisation or truncation, so "metric/a" and "metric_a" differ): execution ids are
 * per database, hence the instance and workflow ids; the run index separates loop visits.
 * All parts are identical on a Retry On Fail re-run of the node, so the retry dedupes.
 * A missing instanceId or workflowId is hashed as the empty string; a missing execution id
 * throws (nothing is sent). The server puts no length limit on ikey (TEXT), so the full digest is used.
 */
export function deriveIkey(p: IdentityParts): string {
	if (!p.executionId) {
		throw new Error(
			'n8n did not provide an execution id, so EzStat cannot build a retry-safe idempotency key. Metric not sent.',
		);
	}
	const tuple = [
		p.instanceId ?? '',
		p.workflowId ?? '',
		String(p.executionId),
		String(p.nodeId),
		String(p.nodeName ?? ''),
		p.runIndex,
		p.itemIndex,
	];
	return `n8n-${createHash('sha256').update(JSON.stringify(tuple)).digest('hex')}`;
}

/**
 * The v1 API takes `timestamp` as epoch milliseconds (or an ISO string). It must be identical on
 * every retry of the same event and needs no storage: it is the execution's own start time
 * (execution context `establishedAt`, ms), the same for every attempt and every item of one
 * execution. Throws if n8n does not expose it (nothing is sent rather than invent a time that
 * would defeat dedupe).
 */
export function deriveTimestampMs(establishedAtMs: number | undefined | null): number {
	if (typeof establishedAtMs !== 'number' || !Number.isFinite(establishedAtMs) || establishedAtMs <= 0) {
		throw new Error(
			'This n8n version does not expose the execution start time (requires n8n 1.121.0 or newer), so EzStat cannot build a retry-safe timestamp. Metric not sent.',
		);
	}
	return Math.floor(establishedAtMs);
}

/**
 * v1 write: POST /api/v1/stats/:name/count|value with JSON {count|value, timestamp, ikey}.
 * The API key is not part of this request: n8n adds `Authorization: Bearer <key>` from the
 * credential (httpRequestWithAuthentication), so the key never appears in a URL or body.
 */
export function buildSendMetricRequest(apiBaseUrl: string, input: SendMetricInput): HttpRequestOptions {
	const field = input.metricType === 'count' ? 'count' : 'value';
	return {
		method: 'POST',
		url: `${apiBaseUrl.replace(/\/+$/, '')}/api/v1/stats/${encodeURIComponent(input.statName)}/${field}`,
		body: { [field]: input.amount, timestamp: input.timestampMs, ikey: input.ikey },
		headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
		json: true,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		disableFollowRedirect: true,
	};
}

function asObject(body: unknown): Record<string, unknown> | null {
	let v = body;
	if (typeof v === 'string') {
		try {
			v = JSON.parse(v);
		} catch {
			return null;
		}
	}
	return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** Values the server emits for the additive `replay` field (src/lib/ingest-replay.ts). */
export const REPLAY_VALUES = ['duplicate_ignored', 'averages_with_existing', 'sums_with_existing'] as const;
export type ReplayValue = (typeof REPLAY_VALUES)[number];

export interface SuccessReply {
	status: 'ok';
	replay?: ReplayValue;
}

/**
 * Returns the validated success object only for HTTP 200 + {"status":"ok"} with an optional
 * `replay` in REPLAY_VALUES and no other key. Anything else throws a plain Error whose message
 * carries the server error text (v1 errors are {"error": string}; never the key).
 */
export function parseSuccessReply(res: { statusCode?: number; body?: unknown }): SuccessReply {
	const obj = asObject(res.body);
	if (
		res.statusCode === 200 &&
		obj &&
		obj.status === 'ok' &&
		Object.keys(obj).every((k) => k === 'status' || k === 'replay') &&
		(obj.replay === undefined || (REPLAY_VALUES as readonly unknown[]).includes(obj.replay))
	) {
		return obj.replay === undefined ? { status: 'ok' } : { status: 'ok', replay: obj.replay as ReplayValue };
	}
	const serverMsg = obj && typeof obj.error === 'string' ? obj.error.slice(0, 300) : obj && typeof obj.msg === 'string' ? obj.msg.slice(0, 300) : '';
	const status = res.statusCode ?? 'unknown';
	if (serverMsg) throw new Error(`EzStat rejected the metric (HTTP ${status}): ${serverMsg}`);
	throw new Error(`EzStat returned an unrecognized reply (HTTP ${status}); the metric was not confirmed`);
}
