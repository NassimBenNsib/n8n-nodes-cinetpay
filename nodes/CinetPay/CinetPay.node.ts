import {
	NodeApiError,
	NodeConnectionTypes,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type INodeExecutionData,
	type INodeProperties,
	type INodeType,
	type INodeTypeDescription,
	type JsonObject,
} from 'n8n-workflow';
import {
	buildPaymentBody,
	checkCreateResponse,
	CREDENTIAL_NAME,
	CURRENCIES,
	isNotFound,
	MAX_AMOUNT,
	MIN_AMOUNT,
	PAYMENT_METHODS,
	paymentPath,
	shapePayment,
	type PaymentInput,
} from './GenericFunctions';
import { cinetPayRequest } from './transport';

const forCreate = { show: { resource: ['payment'], operation: ['create'] } };
const forGet = { show: { resource: ['payment'], operation: ['get'] } };

function requiredString(
	displayName: string,
	name: string,
	description: string,
	placeholder = '',
): INodeProperties {
	return { displayName, name, type: 'string', required: true, default: '', placeholder, description, displayOptions: forCreate };
}

const paymentMethodOptions = Object.entries(PAYMENT_METHODS)
	.flatMap(([country, codes]) => codes.map((code) => ({ name: `${code} (${country})`, value: code })))
	.sort((a, b) => a.name.localeCompare(b.name));

export class CinetPay implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'CinetPay',
		name: 'cinetPay',
		icon: { light: 'file:cinetpay.svg', dark: 'file:cinetpay.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + " payment"}}',
		description: 'Create and check mobile money payments with CinetPay (unofficial)',
		defaults: {
			name: 'CinetPay',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: CREDENTIAL_NAME, required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [{ name: 'Payment', value: 'payment' }],
				default: 'payment',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['payment'] } },
				options: [
					{
						name: 'Create',
						value: 'create',
						action: 'Create a payment',
						description: 'Start a payment and get the CinetPay payment link',
					},
					{
						name: 'Get',
						value: 'get',
						action: 'Get a payment',
						description: 'Check the status of a payment',
					},
				],
				default: 'create',
			},
			{
				displayName: 'Amount',
				name: 'amount',
				type: 'number',
				required: true,
				typeOptions: { minValue: MIN_AMOUNT, maxValue: MAX_AMOUNT, numberPrecision: 0 },
				displayOptions: forCreate,
				default: MIN_AMOUNT,
				description: `Whole amount in the chosen currency, from ${MIN_AMOUNT} to ${MAX_AMOUNT}`,
			},
			{
				displayName: 'Currency',
				name: 'currency',
				type: 'options',
				required: true,
				options: CURRENCIES.map((code) => ({ name: code, value: code })),
				displayOptions: forCreate,
				default: 'XOF',
				description: 'Use the currency of the country your credential belongs to',
			},
			requiredString(
				'Transaction ID',
				'merchantTransactionId',
				'Your own unique reference for this payment, such as an order ID (up to 30 characters). Can be used later to get the payment.',
				'ORDER-1001',
			),
			requiredString('Designation', 'designation', 'What the customer pays for (up to 255 characters)', 'Order #1001'),
			requiredString('Client Email', 'clientEmail', "The customer's email address", 'name@email.com'),
			requiredString('Client First Name', 'clientFirstName', "The customer's first name (at least 2 characters)"),
			requiredString('Client Last Name', 'clientLastName', "The customer's last name (at least 2 characters)"),
			requiredString(
				'Success URL',
				'successUrl',
				'Where the customer is sent after paying (up to 120 characters)',
				'https://example.com/payment/success',
			),
			requiredString(
				'Failed URL',
				'failedUrl',
				'Where the customer is sent if the payment fails (up to 120 characters)',
				'https://example.com/payment/failed',
			),
			requiredString(
				'Notification URL',
				'notifyUrl',
				"Where CinetPay posts the payment result. Paste the CinetPay Trigger node's Production URL here (up to 120 characters).",
				'https://your-n8n.example/webhook/…/webhook',
			),
			{
				displayName: 'Channel',
				name: 'channel',
				type: 'options',
				required: true,
				options: [
					{ name: 'Push', value: 'PUSH', description: 'The customer confirms on their phone' },
					{ name: 'OTP', value: 'OTP', description: 'The customer enters a one-time code' },
					{ name: 'QR Code', value: 'QRCODE', description: 'The customer scans a QR code' },
				],
				displayOptions: forCreate,
				default: 'PUSH',
			},
			{
				displayName: 'Language',
				name: 'lang',
				type: 'options',
				required: true,
				options: [
					{ name: 'French', value: 'fr' },
					{ name: 'English', value: 'en' },
				],
				displayOptions: forCreate,
				default: 'fr',
				description: 'Language of the CinetPay payment page',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				displayOptions: forCreate,
				default: {},
				options: [
					{
						displayName: 'Client Phone Number',
						name: 'clientPhoneNumber',
						type: 'string',
						default: '',
						placeholder: '+2250707070700',
						description: "The customer's mobile money number in international format",
					},
					{
						displayName: 'Direct Pay',
						name: 'directPay',
						type: 'boolean',
						default: false,
						description:
							'Whether to charge the phone number directly without the payment page. Needs the phone number and a payment method.',
					},
					{
						displayName: 'OTP Code',
						name: 'otpCode',
						type: 'string',
						typeOptions: { password: true },
						default: '',
						description: 'The 4 to 6 digit code the customer got from their operator (Orange Money)',
					},
					{
						displayName: 'Payment Method',
						name: 'paymentMethod',
						type: 'options',
						options: paymentMethodOptions,
						default: 'OM_CI',
						description: 'Mobile money operator to use. Leave out to let the customer choose.',
					},
				],
			},
			{
				displayName: 'Payment ID',
				name: 'paymentId',
				type: 'string',
				required: true,
				displayOptions: forGet,
				default: '',
				placeholder: 'ORDER-1001',
				description: 'The payment token, the CinetPay transaction ID, or your own transaction ID',
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const results: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const operation = this.getNodeParameter('operation', i) as string;
				let json: IDataObject;
				if (operation === 'create') {
					const input: PaymentInput = {
						amount: this.getNodeParameter('amount', i) as number,
						currency: this.getNodeParameter('currency', i) as string,
						merchantTransactionId: this.getNodeParameter('merchantTransactionId', i) as string,
						designation: this.getNodeParameter('designation', i) as string,
						clientEmail: this.getNodeParameter('clientEmail', i) as string,
						clientFirstName: this.getNodeParameter('clientFirstName', i) as string,
						clientLastName: this.getNodeParameter('clientLastName', i) as string,
						successUrl: this.getNodeParameter('successUrl', i) as string,
						failedUrl: this.getNodeParameter('failedUrl', i) as string,
						notifyUrl: this.getNodeParameter('notifyUrl', i) as string,
						channel: this.getNodeParameter('channel', i) as string,
						lang: this.getNodeParameter('lang', i) as string,
						options: this.getNodeParameter('options', i, {}) as PaymentInput['options'],
					};
					let body: IDataObject;
					try {
						body = buildPaymentBody(input);
					} catch (error) {
						throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
					}
					json = checked(this, i, checkCreateResponse, await cinetPayRequest.call(this, 'POST', '/v1/payment', body));
				} else if (operation === 'get') {
					let path: string;
					try {
						path = paymentPath(this.getNodeParameter('paymentId', i));
					} catch (error) {
						throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
					}
					const response = await cinetPayRequest.call(this, 'GET', path);
					if (isNotFound(response)) {
						throw new NodeOperationError(this.getNode(), 'CinetPay: payment not found', {
							itemIndex: i,
							description: 'Check the ID, and that the credential is for the country and environment of the payment.',
						});
					}
					json = checked(this, i, shapePayment, response);
				} else {
					throw new NodeOperationError(this.getNode(), `Unknown operation "${operation}"`, { itemIndex: i });
				}
				results.push({ json, pairedItem: { item: i } });
			} catch (error) {
				if (this.continueOnFail()) {
					results.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				// Both constructors hand back an error that is already of their type.
				if (error instanceof NodeApiError) {
					error.context.itemIndex = i;
					throw new NodeApiError(this.getNode(), error as unknown as JsonObject);
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}
		return [results];
	}
}

/** Runs a response check and reports its CinetPay message as a node error on the item. */
function checked(
	ctx: IExecuteFunctions,
	itemIndex: number,
	check: (response: unknown) => IDataObject,
	response: unknown,
): IDataObject {
	try {
		return check(response);
	} catch (error) {
		throw new NodeOperationError(ctx.getNode(), error as Error, { itemIndex });
	}
}
