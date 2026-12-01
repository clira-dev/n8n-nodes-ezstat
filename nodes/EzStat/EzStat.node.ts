import type { INodeType, INodeTypeDescription } from 'n8n-workflow';

// Declarative node over the documented EzStat v1 API (https://ezstat.dev/docs):
//   POST /api/v1/stats/:name/count {"count":n}   POST /api/v1/stats/:name/value {"value":x}
//   GET  /api/v1/stats                            GET  /api/v1/stats/:name?from=&to=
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
		requestDefaults: {
			baseURL: 'https://api.ezstat.dev/api/v1',
			headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
		},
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
						description: 'Add to a counter stat (auto-created on first write)',
						routing: {
							request: { method: 'POST', url: '=/stats/{{encodeURIComponent($parameter.stat)}}/count', body: { count: '={{$parameter.count}}' } },
						},
					},
					{
						name: 'Record Value',
						value: 'value',
						action: 'Record a value',
						description: 'Record a measurement on a value stat (auto-created on first write)',
						routing: {
							request: { method: 'POST', url: '=/stats/{{encodeURIComponent($parameter.stat)}}/value', body: { value: '={{$parameter.value}}' } },
						},
					},
					{
						name: 'List Stats',
						value: 'list',
						action: 'List stats',
						routing: { request: { method: 'GET', url: '/stats' } },
					},
					{
						name: 'Get Stat',
						value: 'get',
						action: 'Get a stat',
						routing: {
							request: {
								method: 'GET',
								url: '=/stats/{{encodeURIComponent($parameter.stat)}}',
								qs: { from: '={{$parameter.from || undefined}}', to: '={{$parameter.to || undefined}}' },
							},
						},
					},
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
}
