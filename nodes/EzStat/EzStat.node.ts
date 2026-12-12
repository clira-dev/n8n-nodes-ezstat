import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestOptions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { buildSendMetricRequest, deriveIkey, deriveTimestampMs, parseSuccessReply } from './sendMetric';

const API_BASE = 'https://api.ezstat.dev';

// Programmatic node over the documented EzStat v1 API (https://ezstat.dev/docs):
//   POST /api/v1/stats/:name/count {"count":n,"timestamp":ms,"ikey":"..."}
//   POST /api/v1/stats/:name/value {"value":x,"timestamp":ms,"ikey":"..."}
//   GET  /api/v1/stats                            GET  /api/v1/stats/:name?from=&to=
// Writes carry a stable timestamp and idempotency key so a Retry On Fail re-run inside the
// same execution is deduplicated server-side (stat + timestamp + ikey).
export class EzStat implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'EzStat',
		name: 'ezStat',
		icon: 'file:ezstat.svg',
		group: ['output'],
		version: 1,
		subtitle: '={{$parameter["operation"]}}',
		description: 'Record and read metrics in EzStat',
		defaults: { name: 'EzStat' },
		inputs: ['main'],
		outputs: ['main'],
		usableAsTool: true,
		credentials: [{ name: 'ezStatApi', required: true }],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'count',
				options: [
					{
						name: 'Record Count',
						value: 'count',
						action: 'Record a count',
						description:
							'Add to a counter stat (auto-created on first write). Retry On Fail inside one execution does not double-count.',
					},
					{
						name: 'Record Value',
						value: 'value',
						action: 'Record a value',
						description:
							'Record a measurement on a value stat (auto-created on first write). Retry On Fail inside one execution does not double-count.',
					},
					{ name: 'List Stats', value: 'list', action: 'List stats' },
					{ name: 'Get Stat', value: 'get', action: 'Get a stat' },
				],
			},
			{
				displayName: 'Stat Name',
				name: 'stat',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'signups',
				description: 'Max 128 characters: letters, numbers, spaces, dot, underscore, hyphen',
				displayOptions: { show: { operation: ['count', 'value', 'get'] } },
			},
			{
				displayName: 'Count',
				name: 'count',
				type: 'number',
				default: 1,
				displayOptions: { show: { operation: ['count'] } },
			},
			{
				displayName: 'Value',
				name: 'value',
				type: 'number',
				typeOptions: { numberPrecision: 6 },
				default: 0,
				displayOptions: { show: { operation: ['value'] } },
			},
			{
				displayName: 'From',
				name: 'from',
				type: 'string',
				default: '',
				placeholder: '2026-12-01T00:00:00Z',
				description: 'ISO 8601 start (optional)',
				displayOptions: { show: { operation: ['get'] } },
			},
			{
				displayName: 'To',
				name: 'to',
				type: 'string',
				default: '',
				description: 'ISO 8601 end (optional)',
				displayOptions: { show: { operation: ['get'] } },
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const operation = this.getNodeParameter('operation', 0) as string;

		for (let i = 0; i < items.length; i++) {
			try {
				if (operation === 'count' || operation === 'value') {
					const stat = String(this.getNodeParameter('stat', i) ?? '');
					const amount = this.getNodeParameter(operation, i) as number;
					if (!stat.trim()) {
						throw new NodeOperationError(this.getNode(), 'Stat Name is required', { itemIndex: i });
					}
					if (typeof amount !== 'number' || !Number.isFinite(amount)) {
						throw new NodeOperationError(
							this.getNode(),
							`${operation === 'count' ? 'Count' : 'Value'} must be a finite number`,
							{ itemIndex: i },
						);
					}

					let ikey: string;
					let timestampMs: number;
					try {
						ikey = deriveIkey({
							instanceId: this.getInstanceId?.() ?? '',
							workflowId: this.getWorkflow().id ?? '',
							executionId: this.getExecutionId() || undefined,
							nodeId: this.getNode().id ?? '',
							nodeName: this.getNode().name,
							runIndex: this.getWorkflowDataProxy(i).$runIndex,
							itemIndex: i,
						});
						timestampMs = deriveTimestampMs(this.getExecutionContext?.()?.establishedAt);
					} catch (e) {
						throw new NodeOperationError(this.getNode(), e instanceof Error ? e.message : String(e), { itemIndex: i });
					}

					const req = buildSendMetricRequest(API_BASE, { statName: stat, metricType: operation, amount, timestampMs, ikey });
					const res = (await this.helpers.httpRequestWithAuthentication.call(this, 'ezStatApi', req as IHttpRequestOptions)) as {
						statusCode?: number;
						body?: unknown;
					};
					let reply: IDataObject;
					try {
						reply = { ...parseSuccessReply(res) };
					} catch (e) {
						throw new NodeOperationError(this.getNode(), e instanceof Error ? e.message : String(e), { itemIndex: i });
					}
					returnData.push({
						json: { success: true, stat, type: operation, [operation]: amount, timestamp: timestampMs, response: reply },
						pairedItem: { item: i },
					});
				} else if (operation === 'list' || operation === 'get') {
					const options: IHttpRequestOptions = {
						method: 'GET',
						url: `${API_BASE}/api/v1/stats`,
						headers: { Accept: 'application/json' },
						json: true,
					};
					if (operation === 'get') {
						const stat = String(this.getNodeParameter('stat', i) ?? '');
						const from = String(this.getNodeParameter('from', i) ?? '');
						const to = String(this.getNodeParameter('to', i) ?? '');
						options.url = `${API_BASE}/api/v1/stats/${encodeURIComponent(stat)}`;
						const qs: IDataObject = {};
						if (from) qs.from = from;
						if (to) qs.to = to;
						options.qs = qs;
					}
					const body = await this.helpers.httpRequestWithAuthentication.call(this, 'ezStatApi', options);
					if (operation === 'list' && body && typeof body === 'object' && Array.isArray((body as IDataObject).stats)) {
						for (const s of (body as IDataObject).stats as IDataObject[]) {
							returnData.push({ json: s, pairedItem: { item: i } });
						}
					} else {
						returnData.push({ json: body as IDataObject, pairedItem: { item: i } });
					}
				} else {
					throw new NodeOperationError(this.getNode(), `Unknown operation: ${operation}`, { itemIndex: i });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: error instanceof Error ? error.message : String(error) }, pairedItem: { item: i } });
					continue;
				}
				throw error;
			}
		}
		return [returnData];
	}
}
