import type {
	IAuthenticateGeneric,
	ICredentialDataDecryptedObject,
	ICredentialTestRequest,
	ICredentialType,
	IDataObject,
	IHttpRequestHelper,
	Icon,
	INodeProperties,
} from 'n8n-workflow';
import { apiError, baseUrl, BASE_URLS, checkKeyEnvironment } from '../nodes/CinetPay/GenericFunctions';

export class CinetPayApi implements ICredentialType {
	name = 'cinetPayApi';

	displayName = 'CinetPay API';

	icon: Icon = { light: 'file:../nodes/CinetPay/cinetpay.svg', dark: 'file:../nodes/CinetPay/cinetpay.dark.svg' };

	documentationUrl = 'https://github.com/NassimBenNsib/n8n-nodes-cinetpay?tab=readme-ov-file#credentials';

	properties: INodeProperties[] = [
		{
			displayName:
				'CinetPay gives one API key and password per country. Create one credential per country you sell in.',
			name: 'notice',
			type: 'notice',
			default: '',
		},
		{
			displayName: 'Environment',
			name: 'environment',
			type: 'options',
			options: [
				{ name: 'Sandbox (Test Keys, sk_test_…)', value: 'sandbox' },
				{ name: 'Live (Live Keys, sk_live_…)', value: 'live' },
			],
			default: 'sandbox',
		},
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description: 'The API key of your CinetPay account for one country',
		},
		{
			displayName: 'API Password',
			name: 'apiPassword',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description: 'The API password that goes with this API key',
		},
		{
			displayName: 'Access Token',
			name: 'accessToken',
			type: 'hidden',
			typeOptions: { expirable: true, password: true },
			default: '',
		},
	];

	// Exchanges the key and password for an access token (valid about 24 hours).
	// n8n stores it in the expirable accessToken field and calls this again when
	// the token is empty or a request reports it as rejected.
	async preAuthentication(this: IHttpRequestHelper, credentials: ICredentialDataDecryptedObject) {
		const apiKey = String(credentials.apiKey ?? '').trim();
		const apiPassword = String(credentials.apiPassword ?? '').trim();
		checkKeyEnvironment(apiKey, credentials.environment);
		const response = (await this.helpers.httpRequest({
			method: 'POST',
			url: `${baseUrl(credentials.environment)}/v1/oauth/login`,
			body: { api_key: apiKey, api_password: apiPassword },
			json: true,
			ignoreHttpStatusErrors: true,
		})) as IDataObject;
		const token = typeof response?.access_token === 'string' ? response.access_token : '';
		if (!token) throw new Error(apiError(response).message.replace(/^CinetPay:/, 'CinetPay login failed:'));
		return { accessToken: token };
	}

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.accessToken}}',
			},
		},
	};

	// A failed login already fails the test inside preAuthentication. The lookup of
	// a made-up payment then proves the token is accepted: CinetPay answers it with
	// NOT_FOUND, with code 1002/1003 (HTTP 422) when the token is rejected, and
	// with 2011 NOT_ALLOWED when the account refuses this server.
	test: ICredentialTestRequest = {
		request: {
			baseURL: `={{$credentials.environment === "live" ? "${BASE_URLS.live}" : "${BASE_URLS.sandbox}"}}`,
			url: '/v1/payment/n8n-credential-test',
			method: 'GET',
			ignoreHttpStatusErrors: true,
		},
		rules: [
			{
				type: 'responseSuccessBody',
				properties: { key: 'code', value: 1002, message: 'CinetPay rejected the access token' },
			},
			{
				type: 'responseSuccessBody',
				properties: { key: 'code', value: 1003, message: 'CinetPay access token expired, test again' },
			},
			{
				type: 'responseSuccessBody',
				properties: {
					key: 'code',
					value: 2011,
					message: 'CinetPay refused the request (NOT_ALLOWED): check that your server IP is allowed in CinetPay',
				},
			},
		],
	};
}
