import type { IAuthenticateGeneric, ICredentialTestRequest, ICredentialType, INodeProperties } from 'n8n-workflow';

export class EzStatApi implements ICredentialType {
	name = 'ezStatApi';
	displayName = 'EzStat API';
	documentationUrl = 'https://ezstat.dev/docs';
	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			description: 'Your EzStat API key (shown once during onboarding at https://ezstat.dev)',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } },
	};

	test: ICredentialTestRequest = {
		request: { baseURL: 'https://api.ezstat.dev', url: '/api/v1/stats' },
	};
}
