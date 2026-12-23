import { NodeApiError, type IWebhookFunctions } from 'n8n-workflow';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CinetPayTrigger } from '../nodes/CinetPayTrigger/CinetPayTrigger.node';

let res: { status: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };

function run(body: unknown, lookup: () => Promise<unknown> = paid, onlySuccessful = false) {
	const http = vi.fn(lookup);
	const ctx = {
		getRequestObject: () => ({ body }),
		getResponseObject: () => res,
		getNodeParameter: (name: string) => (name === 'options' ? { onlySuccessful } : undefined),
		getCredentials: async () => ({ environment: 'sandbox', apiKey: 'sk_test_x', apiPassword: 'p', accessToken: 't' }),
		getNode: () => ({ name: 'CinetPay Trigger', type: 'n8n-nodes-cinetpay.cinetPayTrigger', typeVersion: 1, position: [0, 0], parameters: {} }),
		helpers: {
			httpRequestWithAuthentication: http,
			returnJsonArray: (data: object | object[]) => (Array.isArray(data) ? data : [data]).map((json) => ({ json })),
		},
	} as unknown as IWebhookFunctions;
	return { result: new CinetPayTrigger().webhook.call(ctx), http };
}

const notification = { notify_token: 'nt', transaction_id: 'T1', merchant_transaction_id: 'ORDER-1' };
const paid = async () => ({ code: 100, status: 'SUCCESS', transaction_id: 'T1', merchant_transaction_id: 'ORDER-1' });
const failed = async () => ({ code: 2010, status: 'FAILED', transaction_id: 'T1', merchant_transaction_id: 'ORDER-1' });
const httpError = (status: number, data: unknown) => async () => {
	throw Object.assign(new Error('fail'), { response: { status, data } });
};

function expectIgnored(result: Awaited<ReturnType<typeof run>['result']>) {
	expect(res.status).toHaveBeenCalledWith(200);
	expect(res.end).toHaveBeenCalled();
	expect(result.noWebhookResponse).toBe(true);
	expect(result.workflowData).toBeUndefined();
}

beforeEach(() => {
	res = { status: vi.fn(), end: vi.fn() };
	res.status.mockReturnValue(res);
});

describe('CinetPayTrigger', () => {
	it('checks the payment with CinetPay and starts the workflow with the checked data', async () => {
		const { result, http } = run(notification);
		const data = await result;
		expect(http.mock.calls[0][1]).toMatchObject({ method: 'GET', url: 'https://api.cinetpay.net/v1/payment/T1' });
		expect(data.workflowData).toEqual([
			[
				{
					json: {
						code: 100,
						status: 'SUCCESS',
						transaction_id: 'T1',
						merchant_transaction_id: 'ORDER-1',
						paid: true,
						notification: { transaction_id: 'T1', merchant_transaction_id: 'ORDER-1' },
					},
				},
			],
		]);
	});

	it('trusts the status from CinetPay, not from the notification', async () => {
		const data = await run({ ...notification, status: 'SUCCESS' }, failed).result;
		expect(data.workflowData?.[0][0].json).toMatchObject({ status: 'FAILED', paid: false });
	});

	it('does not pass the notify token on to the workflow', async () => {
		const data = await run(notification).result;
		expect(JSON.stringify(data.workflowData)).not.toContain('notify_token');
	});

	it('reads a JSON string body', async () => {
		const data = await run(JSON.stringify(notification)).result;
		expect(data.workflowData?.[0][0].json).toMatchObject({ paid: true });
	});

	it('falls back to the merchant transaction ID', async () => {
		const { result, http } = run({ merchant_transaction_id: 'ORDER 1' });
		await result;
		expect(http.mock.calls[0][1]).toMatchObject({ url: 'https://api.cinetpay.net/v1/payment/ORDER%201' });
	});

	it.each([undefined, {}, 'not json', { transaction_id: '  ' }, { transaction_id: '..' }])(
		'ignores a notification without a usable ID (%j)',
		async (body) => {
			const { result, http } = run(body);
			expectIgnored(await result);
			expect(http).not.toHaveBeenCalled();
		},
	);

	it('ignores a payment CinetPay does not know', async () => {
		expectIgnored(await run(notification, httpError(404, { code: 404, status: 'NOT_FOUND' })).result);
	});

	it('skips unpaid payments when only successful ones are wanted', async () => {
		expectIgnored(await run(notification, failed, true).result);
		const data = await run(notification, paid, true).result;
		expect(data.workflowData).toHaveLength(1);
	});

	it('fails (HTTP 500) when CinetPay cannot be reached, so the notification is retried', async () => {
		const { result } = run(notification, async () => {
			throw new Error('socket hang up');
		});
		await expect(result).rejects.toThrow(NodeApiError);
	});

	it('fails when CinetPay answers with an error', async () => {
		const { result } = run(notification, httpError(422, { code: 1004, status: 'INVALID_PARAMS', description: 'bad' }));
		await expect(result).rejects.toThrow('CinetPay: bad (INVALID_PARAMS, code 1004)');
	});
});
