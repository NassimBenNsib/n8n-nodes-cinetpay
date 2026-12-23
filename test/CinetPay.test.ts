import { NodeApiError, NodeOperationError, type IExecuteFunctions, type JsonObject } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import { CinetPay } from '../nodes/CinetPay/CinetPay.node';

const createParams = {
	operation: 'create',
	amount: 1000,
	currency: 'XOF',
	merchantTransactionId: 'ORDER-1',
	designation: 'T-shirt',
	clientEmail: 'buyer@example.com',
	clientFirstName: 'Awa',
	clientLastName: 'Kone',
	successUrl: 'https://shop.example/ok',
	failedUrl: 'https://shop.example/ko',
	notifyUrl: 'https://n8n.example/webhook/x/webhook',
	channel: 'PUSH',
	lang: 'fr',
	options: {},
};

function run(params: Record<string, unknown>, request: () => Promise<unknown>, { continueOnFail = false, environment = 'sandbox' } = {}) {
	const http = vi.fn(request);
	const ctx = {
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name: string, _i: number, fallback?: unknown) => params[name] ?? fallback,
		getCredentials: async () => ({ environment, apiKey: 'sk_test_x', apiPassword: 'p', accessToken: 't' }),
		getNode: () => ({ name: 'CinetPay', type: 'n8n-nodes-cinetpay.cinetPay', typeVersion: 1, position: [0, 0], parameters: {} }),
		continueOnFail: () => continueOnFail,
		helpers: { httpRequestWithAuthentication: http },
	} as unknown as IExecuteFunctions;
	return { result: new CinetPay().execute.call(ctx), http };
}

const node = { name: 'CinetPay', type: 'n8n-nodes-cinetpay.cinetPay', typeVersion: 1, position: [0, 0] as [number, number], parameters: {} };

// n8n core wraps every failed authenticated request in a NodeApiError around the axios error.
const httpError = (status: number, data: unknown) => async () => {
	const axiosError = Object.assign(new Error(`Request failed with status code ${status}`), {
		isAxiosError: true,
		response: { status, data },
	});
	throw new NodeApiError(node, axiosError as unknown as JsonObject);
};

describe('CinetPay node: create', () => {
	it('posts the payment and returns the CinetPay answer', async () => {
		const answer = { code: 200, status: 'OK', payment_token: 'tok', payment_url: 'https://pay.example/tok' };
		const { result, http } = run(createParams, async () => answer);
		await expect(result).resolves.toEqual([[{ json: answer, pairedItem: { item: 0 } }]]);
		expect(http).toHaveBeenCalledWith(
			'cinetPayApi',
			expect.objectContaining({
				method: 'POST',
				url: 'https://api.cinetpay.net/v1/payment',
				json: true,
				body: expect.objectContaining({ amount: 1000, merchant_transaction_id: 'ORDER-1', channel: 'PUSH' }),
			}),
			{ preAuthenticationRetryStatusCode: [401, 422] },
		);
	});

	it('uses the live host for a live credential', async () => {
		const { result, http } = run(createParams, async () => ({ payment_url: 'u' }), { environment: 'live' });
		await result;
		expect(http.mock.calls[0][1]).toMatchObject({ url: 'https://api.cinetpay.co/v1/payment' });
	});

	it('stops on invalid input before calling CinetPay', async () => {
		const { result, http } = run({ ...createParams, amount: 50 }, async () => ({}));
		await expect(result).rejects.toThrow(NodeOperationError);
		await expect(result).rejects.toThrow(/amount/);
		expect(http).not.toHaveBeenCalled();
	});

	it("shows CinetPay's message for a rejected payment", async () => {
		const { result } = run(
			createParams,
			httpError(422, { code: 1004, status: 'INVALID_PARAMS', description: 'notify_url is invalid' }),
		);
		await expect(result).rejects.toThrow('CinetPay: notify_url is invalid (INVALID_PARAMS, code 1004)');
	});

	it('explains a token that is still rejected after the retry', async () => {
		const { result } = run(createParams, httpError(422, { code: 1003, status: 'EXPIRED_TOKEN', description: 'Token expired' }));
		await expect(result).rejects.toThrow(NodeApiError);
		await expect(result).rejects.toMatchObject({
			message: 'CinetPay: Token expired (EXPIRED_TOKEN, code 1003)',
			context: expect.objectContaining({ itemIndex: 0 }),
			description: expect.stringMatching(/upgrade n8n or create the CinetPay credential again/),
		});
	});

	it('passes on network errors', async () => {
		const { result } = run(createParams, async () => {
			throw new Error('socket hang up');
		});
		await expect(result).rejects.toThrow(NodeApiError);
	});

	it('returns the error on the item when continue on fail is on', async () => {
		const { result } = run({ ...createParams, amount: 50 }, async () => ({}), { continueOnFail: true });
		const [[item]] = await result;
		expect(item.json.error).toMatch(/amount/);
	});
});

describe('CinetPay node: get', () => {
	it('gets the payment by ID and marks it paid', async () => {
		const { result, http } = run({ operation: 'get', paymentId: 'ORDER 1' }, async () => ({
			code: 100,
			status: 'SUCCESS',
			transaction_id: 'T1',
			merchant_transaction_id: 'ORDER 1',
		}));
		const [[item]] = await result;
		expect(item.json).toMatchObject({ status: 'SUCCESS', paid: true });
		expect(http.mock.calls[0][1]).toMatchObject({ method: 'GET', url: 'https://api.cinetpay.net/v1/payment/ORDER%201' });
	});

	it('reports a payment CinetPay does not know', async () => {
		const { result } = run({ operation: 'get', paymentId: 'NOPE' }, httpError(404, { code: 404, status: 'NOT_FOUND' }));
		await expect(result).rejects.toThrow('CinetPay: payment not found');
	});

	it('rejects an empty ID before calling CinetPay', async () => {
		const { result, http } = run({ operation: 'get', paymentId: ' ' }, async () => ({}));
		await expect(result).rejects.toThrow(/payment ID/);
		expect(http).not.toHaveBeenCalled();
	});
});
