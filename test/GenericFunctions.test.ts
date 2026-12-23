import { describe, expect, it } from 'vitest';
import {
	baseUrl,
	buildPaymentBody,
	checkCreateResponse,
	checkKeyEnvironment,
	errorBody,
	isNotFound,
	isTokenError,
	paymentPath,
	shapePayment,
	type PaymentInput,
} from '../nodes/CinetPay/GenericFunctions';

const input = (overrides: Partial<PaymentInput> = {}): PaymentInput => ({
	currency: 'XOF',
	amount: 1000,
	merchantTransactionId: 'ORDER-1',
	designation: 'T-shirt',
	clientEmail: 'buyer@example.com',
	clientFirstName: 'Awa',
	clientLastName: 'Kone',
	successUrl: 'https://shop.example/ok',
	failedUrl: 'https://shop.example/ko',
	notifyUrl: 'https://n8n.example/webhook/abc/webhook',
	channel: 'PUSH',
	lang: 'fr',
	options: {},
	...overrides,
});

describe('baseUrl', () => {
	it('uses the sandbox host unless live is chosen', () => {
		expect(baseUrl('sandbox')).toBe('https://api.cinetpay.net');
		expect(baseUrl(undefined)).toBe('https://api.cinetpay.net');
		expect(baseUrl('live')).toBe('https://api.cinetpay.co');
	});
});

describe('checkKeyEnvironment', () => {
	it('accepts matching or unprefixed keys', () => {
		expect(() => checkKeyEnvironment('sk_test_abc', 'sandbox')).not.toThrow();
		expect(() => checkKeyEnvironment('sk_live_abc', 'live')).not.toThrow();
		expect(() => checkKeyEnvironment('abc', 'live')).not.toThrow();
	});
	it('rejects a test key on live and a live key on sandbox', () => {
		expect(() => checkKeyEnvironment('sk_test_abc', 'live')).toThrow(/test key/i);
		expect(() => checkKeyEnvironment('sk_live_abc', 'sandbox')).toThrow(/live key/i);
	});
});

describe('buildPaymentBody', () => {
	it('maps the fields to the CinetPay body', () => {
		expect(buildPaymentBody(input())).toEqual({
			currency: 'XOF',
			amount: 1000,
			merchant_transaction_id: 'ORDER-1',
			designation: 'T-shirt',
			client_email: 'buyer@example.com',
			client_first_name: 'Awa',
			client_last_name: 'Kone',
			success_url: 'https://shop.example/ok',
			failed_url: 'https://shop.example/ko',
			notify_url: 'https://n8n.example/webhook/abc/webhook',
			channel: 'PUSH',
			lang: 'fr',
		});
	});

	it('adds the optional fields', () => {
		const body = buildPaymentBody(
			input({
				options: { paymentMethod: 'OM_CI', clientPhoneNumber: '+2250707070700', directPay: true, otpCode: '1234' },
			}),
		);
		expect(body).toMatchObject({
			payment_method: 'OM_CI',
			client_phone_number: '+2250707070700',
			direct_pay: true,
			otp_code: '1234',
		});
	});

	it('leaves direct_pay out when off', () => {
		expect(buildPaymentBody(input({ options: { directPay: false } }))).not.toHaveProperty('direct_pay');
	});

	it.each([99, 2_500_001, 100.5, Number.NaN])('rejects amount %s', (amount) => {
		expect(() => buildPaymentBody(input({ amount }))).toThrow(/amount/i);
	});

	it('accepts the amount limits', () => {
		expect(() => buildPaymentBody(input({ amount: 100 }))).not.toThrow();
		expect(() => buildPaymentBody(input({ amount: 2_500_000 }))).not.toThrow();
	});

	it('rejects a bad currency, channel or language', () => {
		expect(() => buildPaymentBody(input({ currency: 'EUR' }))).toThrow(/currency/i);
		expect(() => buildPaymentBody(input({ channel: 'CARD' }))).toThrow(/channel/i);
		expect(() => buildPaymentBody(input({ lang: 'de' }))).toThrow(/language/i);
	});

	it('checks text lengths', () => {
		expect(() => buildPaymentBody(input({ merchantTransactionId: '' }))).toThrow(/transaction id/i);
		expect(() => buildPaymentBody(input({ merchantTransactionId: 'x'.repeat(31) }))).toThrow(/transaction id/i);
		expect(() => buildPaymentBody(input({ designation: '' }))).toThrow(/designation/i);
		expect(() => buildPaymentBody(input({ clientFirstName: 'A' }))).toThrow(/first name/i);
		expect(() => buildPaymentBody(input({ clientLastName: 'B' }))).toThrow(/last name/i);
	});

	it('trims text fields', () => {
		expect(buildPaymentBody(input({ merchantTransactionId: ' ORDER-1 ', clientEmail: ' buyer@example.com ' }))).toMatchObject({
			merchant_transaction_id: 'ORDER-1',
			client_email: 'buyer@example.com',
		});
	});

	it('rejects a bad email', () => {
		expect(() => buildPaymentBody(input({ clientEmail: 'nope' }))).toThrow(/email/i);
	});

	it('rejects bad or long URLs', () => {
		expect(() => buildPaymentBody(input({ successUrl: 'ftp://x.example' }))).toThrow(/success url/i);
		expect(() => buildPaymentBody(input({ failedUrl: '' }))).toThrow(/failed url/i);
		expect(() => buildPaymentBody(input({ notifyUrl: `https://x.example/${'a'.repeat(110)}` }))).toThrow(/notification url.*120/i);
	});

	it('checks the phone number, OTP and payment method', () => {
		expect(() => buildPaymentBody(input({ options: { clientPhoneNumber: '0707070700' } }))).toThrow(/phone/i);
		expect(() => buildPaymentBody(input({ options: { otpCode: '12' } }))).toThrow(/otp/i);
		expect(() => buildPaymentBody(input({ options: { paymentMethod: 'VISA' } }))).toThrow(/payment method/i);
	});

	it('requires phone and method for direct pay', () => {
		expect(() => buildPaymentBody(input({ options: { directPay: true, paymentMethod: 'OM_CI' } }))).toThrow(/phone/i);
		expect(() => buildPaymentBody(input({ options: { directPay: true, clientPhoneNumber: '+2250707070700' } }))).toThrow(
			/payment method/i,
		);
	});
});

describe('paymentPath', () => {
	it('encodes the identifier', () => {
		expect(paymentPath('ORDER 1/2')).toBe('/v1/payment/ORDER%201%2F2');
		expect(paymentPath('  abc ')).toBe('/v1/payment/abc');
	});
	it.each(['', '  ', '.', '..'])('rejects %j', (id) => {
		expect(() => paymentPath(id)).toThrow(/payment id/i);
	});
});

describe('checkCreateResponse', () => {
	it('returns a created payment', () => {
		const body = { code: 200, status: 'OK', payment_token: 'tok', payment_url: 'https://pay.example' };
		expect(checkCreateResponse(body)).toBe(body);
	});
	it('throws the CinetPay message otherwise', () => {
		expect(() =>
			checkCreateResponse({ code: 1004, status: 'INVALID_PARAMS', description: 'amount is invalid' }),
		).toThrow('CinetPay: amount is invalid (INVALID_PARAMS, code 1004)');
		expect(() => checkCreateResponse({ code: 1200, status: 'TRANSACTION_EXIST' })).toThrow(
			'CinetPay: TRANSACTION_EXIST (code 1200)',
		);
		expect(() => checkCreateResponse('oops')).toThrow(/unexpected/i);
	});
});

describe('isNotFound', () => {
	it('spots not-found answers', () => {
		expect(isNotFound({ code: 404, status: 'NOT_FOUND' })).toBe(true);
		expect(isNotFound({ status: 'NOT_FOUND' })).toBe(true);
		expect(isNotFound({ code: 100, status: 'SUCCESS', transaction_id: 'T1' })).toBe(false);
		expect(isNotFound(undefined)).toBe(false);
	});
});

describe('shapePayment', () => {
	it('adds paid for a successful payment', () => {
		expect(shapePayment({ code: 100, status: 'SUCCESS', transaction_id: 'T1', merchant_transaction_id: 'O1' })).toEqual({
			code: 100,
			status: 'SUCCESS',
			transaction_id: 'T1',
			merchant_transaction_id: 'O1',
			paid: true,
		});
	});
	it('keeps failed and pending payments as unpaid', () => {
		expect(shapePayment({ code: 2010, status: 'FAILED', transaction_id: 'T1' }).paid).toBe(false);
		expect(shapePayment({ code: 2002, status: 'PENDING', merchant_transaction_id: 'O1' }).paid).toBe(false);
	});
	it('throws on error bodies', () => {
		expect(() => shapePayment({ code: 1002, status: 'INVALID_TOKEN', description: 'Token is invalid' })).toThrow(
			'CinetPay: Token is invalid (INVALID_TOKEN, code 1002)',
		);
		expect(() => shapePayment(null)).toThrow(/unexpected/i);
	});
});

describe('errorBody', () => {
	const body = { code: 1003, status: 'EXPIRED_TOKEN' };
	it('finds the body in the usual error shapes', () => {
		expect(errorBody({ response: { data: body } })).toEqual(body);
		expect(errorBody({ cause: { response: { data: body } } })).toEqual(body);
		expect(errorBody({ cause: { error: body } })).toEqual(body);
		expect(errorBody({ error: JSON.stringify(body) })).toEqual(body);
	});
	it('returns undefined when there is none', () => {
		expect(errorBody(new Error('socket hang up'))).toBeUndefined();
		expect(errorBody({ response: { data: 'text' } })).toBeUndefined();
	});
});

describe('isTokenError', () => {
	it('spots invalid and expired tokens', () => {
		expect(isTokenError({ code: 1002 })).toBe(true);
		expect(isTokenError({ code: 1003 })).toBe(true);
		expect(isTokenError({ status: 'EXPIRED_TOKEN' })).toBe(true);
		expect(isTokenError({ code: 1004 })).toBe(false);
		expect(isTokenError(undefined)).toBe(false);
	});
});
