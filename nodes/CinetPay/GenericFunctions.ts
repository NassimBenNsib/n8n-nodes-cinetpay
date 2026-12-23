import type { IDataObject } from 'n8n-workflow';

export const CREDENTIAL_NAME = 'cinetPayApi';

export const BASE_URLS = {
	sandbox: 'https://api.cinetpay.net',
	live: 'https://api.cinetpay.co',
} as const;

export const MIN_AMOUNT = 100;
export const MAX_AMOUNT = 2_500_000;
export const MAX_URL_LENGTH = 120;

export const CURRENCIES = ['XOF', 'XAF', 'GNF', 'CDF', 'USD'] as const;
export const CHANNELS = ['PUSH', 'OTP', 'QRCODE'] as const;
export const LANGUAGES = ['fr', 'en'] as const;

/** Operator codes accepted by CinetPay, per country (from the official cinetpay-js SDK). */
export const PAYMENT_METHODS: Record<string, string[]> = {
	"Côte d'Ivoire": ['OM_CI', 'MOOV_CI', 'MTN_CI', 'WAVE_CI'],
	'Burkina Faso': ['OM_BF', 'MOOV_BF', 'WAVE_BF'],
	Mali: ['OM_ML', 'MOOV_ML'],
	Senegal: ['OM_SN', 'FREE_SN', 'EXPRESSO_SN', 'WAVE_SN'],
	Togo: ['MOOV_TG', 'TMONEY_TG'],
	Guinea: ['OM_GN', 'MTN_GN'],
	Cameroon: ['OM_CM', 'MTN_CM'],
	Benin: ['MOOV_BJ', 'MTN_BJ'],
	'DR Congo': ['OM_CD', 'AIRTEL_CD', 'MPESA_CD', 'AFRICELL_CD'],
	Niger: ['AIRTEL_NE', 'MOOV_NE', 'ZAMANI_NE'],
};

const ALL_PAYMENT_METHODS = new Set(Object.values(PAYMENT_METHODS).flat());

/** CinetPay codes for an invalid (1002) or expired (1003) access token. */
export const TOKEN_ERROR_CODES = [1002, 1003];

/** CinetPay answers token errors with HTTP 422, not 401. */
export const TOKEN_ERROR_HTTP_STATUS = 422;

export function baseUrl(environment: unknown): string {
	return environment === 'live' ? BASE_URLS.live : BASE_URLS.sandbox;
}

export function checkKeyEnvironment(apiKey: string, environment: unknown): void {
	if (environment === 'live' && apiKey.startsWith('sk_test_')) {
		throw new Error('CinetPay: this is a test key (sk_test_…); choose the Sandbox environment or use your live key');
	}
	if (environment !== 'live' && apiKey.startsWith('sk_live_')) {
		throw new Error('CinetPay: this is a live key (sk_live_…); choose the Live environment or use your test key');
	}
}

export type PaymentInput = {
	currency: string;
	amount: number;
	merchantTransactionId: string;
	designation: string;
	clientEmail: string;
	clientFirstName: string;
	clientLastName: string;
	successUrl: string;
	failedUrl: string;
	notifyUrl: string;
	channel: string;
	lang: string;
	options: {
		paymentMethod?: string;
		clientPhoneNumber?: string;
		directPay?: boolean;
		otpCode?: string;
	};
};

function text(label: string, value: unknown, min: number, max: number): string {
	const trimmed = String(value ?? '').trim();
	if (trimmed.length < min || trimmed.length > max) {
		throw new Error(`CinetPay: ${label} must be ${min} to ${max} characters long`);
	}
	return trimmed;
}

function oneOf(label: string, value: string, allowed: readonly string[]): string {
	if (!allowed.includes(value)) {
		throw new Error(`CinetPay: ${label} must be one of ${allowed.join(', ')} (got "${value}")`);
	}
	return value;
}

function url(label: string, value: unknown): string {
	const trimmed = String(value ?? '').trim();
	if (!/^https?:\/\/\S+$/i.test(trimmed)) {
		throw new Error(`CinetPay: ${label} must start with http:// or https://`);
	}
	if (trimmed.length > MAX_URL_LENGTH) {
		throw new Error(`CinetPay: ${label} must be at most ${MAX_URL_LENGTH} characters (CinetPay limit)`);
	}
	return trimmed;
}

export function buildPaymentBody(input: PaymentInput): IDataObject {
	const amount = Number(input.amount);
	if (!Number.isInteger(amount) || amount < MIN_AMOUNT || amount > MAX_AMOUNT) {
		throw new Error(`CinetPay: amount must be a whole number from ${MIN_AMOUNT} to ${MAX_AMOUNT}`);
	}
	const clientEmail = String(input.clientEmail ?? '').trim();
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail)) {
		throw new Error('CinetPay: client email is not a valid email address');
	}

	const body: IDataObject = {
		currency: oneOf('currency', input.currency, CURRENCIES),
		amount,
		merchant_transaction_id: text('transaction ID', input.merchantTransactionId, 1, 30),
		designation: text('designation', input.designation, 1, 255),
		client_email: clientEmail,
		client_first_name: text('client first name', input.clientFirstName, 2, 255),
		client_last_name: text('client last name', input.clientLastName, 2, 255),
		success_url: url('success URL', input.successUrl),
		failed_url: url('failed URL', input.failedUrl),
		notify_url: url('notification URL', input.notifyUrl),
		channel: oneOf('channel', input.channel, CHANNELS),
		lang: oneOf('language', input.lang, LANGUAGES),
	};

	const { paymentMethod, clientPhoneNumber, directPay, otpCode } = input.options ?? {};
	if (paymentMethod) {
		if (!ALL_PAYMENT_METHODS.has(paymentMethod)) {
			throw new Error(`CinetPay: payment method "${paymentMethod}" is not known`);
		}
		body.payment_method = paymentMethod;
	}
	if (clientPhoneNumber) {
		const phone = clientPhoneNumber.trim();
		if (!/^\+\d{8,15}$/.test(phone)) {
			throw new Error('CinetPay: client phone number must be in international format, like +2250707070700');
		}
		body.client_phone_number = phone;
	}
	if (otpCode) {
		if (!/^\d{4,6}$/.test(otpCode.trim())) throw new Error('CinetPay: OTP code must be 4 to 6 digits');
		body.otp_code = otpCode.trim();
	}
	if (directPay === true) {
		if (!body.client_phone_number) throw new Error('CinetPay: direct pay needs the client phone number');
		if (!body.payment_method) throw new Error('CinetPay: direct pay needs a payment method');
		body.direct_pay = true;
	}
	return body;
}

export function paymentPath(identifier: unknown): string {
	const id = String(identifier ?? '').trim();
	if (id === '' || id === '.' || id === '..') {
		throw new Error('CinetPay: payment ID is empty or invalid');
	}
	return `/v1/payment/${encodeURIComponent(id)}`;
}

function isObject(value: unknown): value is IDataObject {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function apiError(body: unknown): Error {
	if (!isObject(body)) return new Error('CinetPay: unexpected response');
	const message = String(body.description ?? body.message ?? '').trim();
	const status = body.status === undefined ? '' : String(body.status);
	const code = body.code === undefined ? '' : `code ${String(body.code)}`;
	if (message) return new Error(`CinetPay: ${message} (${[status, code].filter(Boolean).join(', ')})`);
	if (status) return new Error(`CinetPay: ${status}${code ? ` (${code})` : ''}`);
	return new Error('CinetPay: unexpected response');
}

export function checkCreateResponse(body: unknown): IDataObject {
	if (isObject(body) && (body.payment_url || body.payment_token)) return body;
	throw apiError(body);
}

export function isNotFound(body: unknown): boolean {
	return isObject(body) && (body.status === 'NOT_FOUND' || Number(body.code) === 404);
}

export function shapePayment(body: unknown): IDataObject {
	if (isObject(body) && (body.transaction_id || body.merchant_transaction_id)) {
		return { ...body, paid: body.status === 'SUCCESS' };
	}
	throw apiError(body);
}

function parse(value: unknown): IDataObject | undefined {
	if (isObject(value)) return value;
	if (typeof value === 'string') {
		try {
			const parsed: unknown = JSON.parse(value);
			return isObject(parsed) ? parsed : undefined;
		} catch {
			return undefined;
		}
	}
	return undefined;
}

type ErrorLike = { response?: { data?: unknown }; error?: unknown; cause?: unknown };

/** The CinetPay JSON body carried by an error thrown from an n8n HTTP helper, if any. */
export function errorBody(error: unknown): IDataObject | undefined {
	let current: unknown = error;
	for (let depth = 0; depth < 4 && isObject(current); depth++) {
		const candidate = current as ErrorLike;
		const found = parse(candidate.response?.data) ?? parse(candidate.error);
		if (found) return found;
		current = candidate.cause;
	}
	return undefined;
}

export function isTokenError(body: unknown): boolean {
	return (
		isObject(body) &&
		(TOKEN_ERROR_CODES.includes(Number(body.code)) || body.status === 'INVALID_TOKEN' || body.status === 'EXPIRED_TOKEN')
	);
}

export { apiError };
