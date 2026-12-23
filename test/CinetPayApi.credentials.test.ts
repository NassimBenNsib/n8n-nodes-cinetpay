import type { ICredentialDataDecryptedObject, IHttpRequestHelper } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import { CinetPayApi } from '../credentials/CinetPayApi.credentials';

function login(response: unknown, credentials: Partial<ICredentialDataDecryptedObject> = {}) {
	const httpRequest = vi.fn(async () => response);
	const helper = { helpers: { httpRequest } } as unknown as IHttpRequestHelper;
	const creds = { apiKey: 'sk_test_key', apiPassword: 'secret', environment: 'sandbox', accessToken: '', ...credentials };
	const result = new CinetPayApi().preAuthentication.call(helper, creds as ICredentialDataDecryptedObject);
	return { result, httpRequest };
}

describe('CinetPayApi credential', () => {
	it('logs in on the sandbox host and returns the token', async () => {
		const { result, httpRequest } = login({ code: 200, status: 'OK', access_token: 'tok-1', expires_in: 86400 });
		await expect(result).resolves.toEqual({ accessToken: 'tok-1' });
		expect(httpRequest).toHaveBeenCalledWith(
			expect.objectContaining({
				method: 'POST',
				url: 'https://api.cinetpay.net/v1/oauth/login',
				body: { api_key: 'sk_test_key', api_password: 'secret' },
				json: true,
				ignoreHttpStatusErrors: true,
			}),
		);
	});

	it('logs in on the live host for live keys', async () => {
		const { result, httpRequest } = login({ access_token: 'tok-2' }, { apiKey: 'sk_live_key', environment: 'live' });
		await expect(result).resolves.toEqual({ accessToken: 'tok-2' });
		expect(httpRequest).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://api.cinetpay.co/v1/oauth/login' }));
	});

	it('explains a rejected login', async () => {
		const { result } = login({ code: 1005, status: 'INVALID_CREDENTIALS', description: 'Invalid credentials' });
		await expect(result).rejects.toThrow('CinetPay login failed: Invalid credentials (INVALID_CREDENTIALS, code 1005)');
	});

	it('rejects a key used on the wrong environment before calling CinetPay', async () => {
		const { result, httpRequest } = login({ access_token: 'x' }, { apiKey: 'sk_test_key', environment: 'live' });
		await expect(result).rejects.toThrow(/test key/);
		expect(httpRequest).not.toHaveBeenCalled();
	});

	it('trims the key and password', async () => {
		const { httpRequest } = login({ access_token: 'x' }, { apiKey: ' sk_test_key ', apiPassword: ' secret ' });
		await Promise.resolve();
		expect(httpRequest).toHaveBeenCalledWith(
			expect.objectContaining({ body: { api_key: 'sk_test_key', api_password: 'secret' } }),
		);
	});

	it('keeps the token in an expirable hidden field sent as a Bearer header', () => {
		const credential = new CinetPayApi();
		const token = credential.properties.find((p) => p.name === 'accessToken');
		expect(token).toMatchObject({ type: 'hidden', typeOptions: { expirable: true } });
		expect(credential.authenticate.properties.headers?.Authorization).toBe('=Bearer {{$credentials.accessToken}}');
	});

	it('tests the credential on the chosen host and spots a rejected token', () => {
		const test = new CinetPayApi().test;
		expect(test.request.baseURL).toContain('api.cinetpay.co');
		expect(test.request.baseURL).toContain('api.cinetpay.net');
		expect(test.request.ignoreHttpStatusErrors).toBe(true);
		expect(test.rules).toEqual([
			expect.objectContaining({ type: 'responseSuccessBody', properties: expect.objectContaining({ key: 'code', value: 1002 }) }),
			expect.objectContaining({ type: 'responseSuccessBody', properties: expect.objectContaining({ key: 'code', value: 1003 }) }),
			expect.objectContaining({ type: 'responseSuccessBody', properties: expect.objectContaining({ key: 'code', value: 2011 }) }),
		]);
	});
});
