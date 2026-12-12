// Unit tests for the retry-safe Record Count / Record Value path (node:test, no n8n install).
// Run: npm run build && npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
	buildSendMetricRequest,
	deriveIkey,
	deriveTimestampMs,
	parseSuccessReply,
} from '../dist/nodes/EzStat/sendMetric.js';

const EST = 1_797_000_000_900; // execution start (ms)
const ik = (p) =>
	deriveIkey({ instanceId: 'inst-A', workflowId: 'wf-1', executionId: '1', runIndex: 0, itemIndex: 0, nodeId: 'n', ...p });
const ok = { statusCode: 200, body: { status: 'ok' } };

async function sendItem(httpRequest, o) {
	const ikey = ik({ executionId: o.execId, nodeId: o.nodeId ?? 'node-1', runIndex: o.runIndex ?? 0, itemIndex: o.item });
	const timestampMs = deriveTimestampMs(o.established ?? EST);
	const res = await httpRequest(
		buildSendMetricRequest('https://api.ezstat.dev', {
			statName: o.stat ?? 'signups', metricType: o.type ?? 'count', amount: o.amount ?? 1, timestampMs, ikey,
		}),
	);
	return parseSuccessReply(res);
}
function recorder() {
	const calls = [];
	const fn = async (o) => { calls.push(o); return ok; };
	fn.calls = calls;
	return fn;
}

describe('request construction', () => {
	it('posts JSON to the v1 count route with timestamp (ms) and ikey, no key in the request', async () => {
		const http = recorder();
		await sendItem(http, { execId: '123', item: 2, runIndex: 4 });
		const o = http.calls[0];
		assert.equal(o.method, 'POST');
		assert.equal(o.url, 'https://api.ezstat.dev/api/v1/stats/signups/count');
		assert.equal(o.body.count, 1);
		assert.equal(o.body.timestamp, EST);
		assert.match(o.body.ikey, /^n8n-[0-9a-f]{64}$/);
		assert.equal(o.body.ikey, ik({ executionId: '123', nodeId: 'node-1', runIndex: 4, itemIndex: 2 }));
		assert.equal(o.headers.Authorization, undefined);
		assert.equal(o.ignoreHttpStatusErrors, true);
		assert.equal(o.disableFollowRedirect, true);
	});

	it('uses the value route and value field for value metrics', () => {
		const o = buildSendMetricRequest('https://api.ezstat.dev/', { statName: 'lat ms', metricType: 'value', amount: 2.5, timestampMs: 1, ikey: 'i' });
		assert.equal(o.url, 'https://api.ezstat.dev/api/v1/stats/lat%20ms/value');
		assert.equal(o.body.value, 2.5);
		assert.equal('count' in o.body, false);
	});

	it('URL-encodes stat names with reserved characters', () => {
		const o = buildSendMetricRequest('https://x', { statName: 'a/b?c', metricType: 'count', amount: 1, timestampMs: 1, ikey: 'i' });
		assert.equal(o.url, 'https://x/api/v1/stats/a%2Fb%3Fc/count');
	});

	it('a whole-node retry resends every item with identical timestamp and ikey', async () => {
		const http = recorder();
		for (let attempt = 0; attempt < 2; attempt++) for (const item of [0, 1, 2]) await sendItem(http, { execId: '9', item });
		for (let i = 0; i < 3; i++) {
			assert.equal(http.calls[i + 3].body.timestamp, http.calls[i].body.timestamp);
			assert.equal(http.calls[i + 3].body.ikey, http.calls[i].body.ikey);
		}
	});

	it('distinct loop visits, items, nodes, workflows and executions get distinct ikeys', () => {
		const keys = new Set([
			ik({}), ik({ runIndex: 1 }), ik({ itemIndex: 1 }), ik({ nodeId: 'm' }), ik({ executionId: '2' }), ik({ workflowId: 'wf-2' }),
		]);
		assert.equal(keys.size, 6);
	});

	it('no normalising of ids: metric/a vs metric_a, long ids and field boundaries stay distinct', () => {
		assert.notEqual(ik({ nodeId: 'metric/a' }), ik({ nodeId: 'metric_a' }));
		assert.notEqual(ik({ nodeId: 'x'.repeat(100) + 'a' }), ik({ nodeId: 'x'.repeat(100) + 'b' }));
		assert.notEqual(ik({ workflowId: 'a', executionId: 'bc' }), ik({ workflowId: 'ab', executionId: 'c' }));
	});

	it('same node id with different node names gives different keys', () => {
		assert.notEqual(ik({ nodeId: 'dup', nodeName: 'Send A' }), ik({ nodeId: 'dup', nodeName: 'Send B' }));
		assert.equal(ik({ nodeId: 'dup', nodeName: 'Send A' }), ik({ nodeId: 'dup', nodeName: 'Send A' }));
	});

	it('two installations with the same execution id get different ikeys; retries are stable', () => {
		const a = ik({ instanceId: 'inst-A' });
		assert.notEqual(a, ik({ instanceId: 'inst-B' }));
		assert.equal(ik({ instanceId: 'inst-A' }), a);
	});

	it('missing instanceId/workflowId hash as empty strings; missing execution id sends nothing', () => {
		assert.equal(
			deriveIkey({ executionId: '1', nodeId: 'n', runIndex: 0, itemIndex: 0 }),
			deriveIkey({ instanceId: '', workflowId: '', executionId: '1', nodeId: 'n', runIndex: 0, itemIndex: 0 }),
		);
		assert.throws(() => deriveIkey({ executionId: undefined, nodeId: 'n', runIndex: 0, itemIndex: 0 }), /execution id/);
		assert.throws(() => deriveIkey({ executionId: '', nodeId: 'n', runIndex: 0, itemIndex: 0 }), /execution id/);
		for (const bad of [undefined, null, 0, NaN]) assert.throws(() => deriveTimestampMs(bad), /1\.121\.0/);
	});

	it('timestamp is the execution start in epoch milliseconds (v1 contract), floored', () => {
		assert.equal(deriveTimestampMs(EST + 0.7), EST);
	});
});

describe('reply validation', () => {
	it('accepts HTTP 200 + {status:"ok"}', () => {
		assert.deepEqual(parseSuccessReply(ok), { status: 'ok' });
		assert.deepEqual(parseSuccessReply({ statusCode: 200, body: '{"status":"ok"}' }), { status: 'ok' });
	});

	for (const replay of ['duplicate_ignored', 'averages_with_existing', 'sums_with_existing']) {
		it(`accepts replay=${replay}`, () => {
			assert.deepEqual(parseSuccessReply({ statusCode: 200, body: { status: 'ok', replay } }), { status: 'ok', replay });
		});
	}

	it('throws with the server error text on non-200', () => {
		assert.throws(() => parseSuccessReply({ statusCode: 403, body: { error: 'Datapoint limit reached' } }), /403.*Datapoint limit reached/);
		assert.throws(() => parseSuccessReply({ statusCode: 401, body: { error: 'Unauthorized' } }), /401.*Unauthorized/);
	});

	for (const res of [
		{ statusCode: 200, body: '' },
		{ statusCode: 200, body: '<html>' },
		{ statusCode: 200, body: { status: 200, msg: 'ok' } },
		{ statusCode: 200, body: { status: 'error', msg: 'x' } },
		{ statusCode: 200, body: { status: 'ok', extra: 1 } },
		{ statusCode: 200, body: { status: 'ok', replay: 'nope' } },
		{ statusCode: 200, body: { status: 'ok', replay: 1 } },
		{ statusCode: 201, body: { status: 'ok' } },
		{ statusCode: 302, body: { status: 'ok' } },
		{ statusCode: 200, body: [{ status: 'ok' }] },
	]) {
		it(`rejects unrecognized reply ${JSON.stringify(res)}`, () => {
			assert.throws(() => parseSuccessReply(res));
		});
	}

	it('never leaks a key in an error', () => {
		try { parseSuccessReply({ statusCode: 401, body: { error: 'Unauthorized' } }); } catch (e) {
			assert.equal(String(e).includes('SECRETKEY'), false);
		}
	});
});
