import {
	NodeApiError,
	NodeConnectionTypes,
	type IDataObject,
	type IHookFunctions,
	type INodeType,
	type INodeTypeDescription,
	type IWebhookFunctions,
	type IWebhookResponseData,
	type JsonObject,
} from 'n8n-workflow';
import { CREDENTIAL_NAME, isNotFound, paymentPath, shapePayment } from '../CinetPay/GenericFunctions';
import { cinetPayRequest } from '../CinetPay/transport';

function readBody(body: unknown): IDataObject {
	if (typeof body === 'string') {
		try {
			const parsed: unknown = JSON.parse(body);
			return typeof parsed === 'object' && parsed !== null ? (parsed as IDataObject) : {};
		} catch {
			return {};
		}
	}
	return typeof body === 'object' && body !== null ? (body as IDataObject) : {};
}

const MAX_ID_LENGTH = 100;

function idOf(value: unknown): string {
	return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function sameId(received: string, actual: unknown): boolean {
	return received === '' || received === idOf(actual);
}

export class CinetPayTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'CinetPay Trigger',
		name: 'cinetPayTrigger',
		icon: { light: 'file:cinetpay.svg', dark: 'file:cinetpay.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: 'Payment updated',
		description: 'Starts the workflow when CinetPay reports a payment update (unofficial)',
		defaults: {
			name: 'CinetPay Trigger',
		},
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: CREDENTIAL_NAME, required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					"CinetPay takes the notification URL per payment: copy this node's Production URL into the CinetPay node's Create → Notification URL field. Each notification is checked with CinetPay, using this credential, before the workflow starts.",
				name: 'notice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Only Successful Payments',
						name: 'onlySuccessful',
						type: 'boolean',
						default: false,
						description: 'Whether to start the workflow only when the checked payment status is SUCCESS',
					},
				],
			},
		],
	};

	// CinetPay takes the notification URL per payment (Create → Notification URL),
	// so there is nothing to register, check or remove on CinetPay's side.
	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				return true;
			},
			async delete(this: IHookFunctions): Promise<boolean> {
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const res = this.getResponseObject();
		const ignore = (): IWebhookResponseData => {
			res.status(200).end();
			return { noWebhookResponse: true };
		};

		const body = readBody(this.getRequestObject().body);
		const transactionId = idOf(body.transaction_id);
		const merchantTransactionId = idOf(body.merchant_transaction_id);
		if (transactionId.length > MAX_ID_LENGTH || merchantTransactionId.length > MAX_ID_LENGTH) return ignore();
		let path: string;
		try {
			path = paymentPath(transactionId || merchantTransactionId);
		} catch {
			return ignore();
		}

		// The notification itself is not signed: the payment is looked up with this
		// credential, so only payments of this CinetPay account start the workflow,
		// with the status CinetPay reports now. Errors are thrown so n8n answers 500.
		const response = await cinetPayRequest.call(this, 'GET', path);
		if (isNotFound(response)) return ignore();
		let payment: IDataObject;
		try {
			payment = shapePayment(response);
		} catch (error) {
			throw new NodeApiError(this.getNode(), { message: (error as Error).message } as JsonObject);
		}

		// A notification naming IDs of another payment than the one looked up is not genuine.
		if (!sameId(transactionId, payment.transaction_id) || !sameId(merchantTransactionId, payment.merchant_transaction_id)) {
			return ignore();
		}

		const { onlySuccessful = false } = this.getNodeParameter('options', {}) as { onlySuccessful?: boolean };
		if (onlySuccessful && payment.paid !== true) return ignore();

		const notification: IDataObject = {};
		const notifyToken = idOf(body.notify_token);
		if (notifyToken) notification.notify_token = notifyToken;
		if (transactionId) notification.transaction_id = transactionId;
		if (merchantTransactionId) notification.merchant_transaction_id = merchantTransactionId;
		return { workflowData: [this.helpers.returnJsonArray([{ ...payment, notification }])] };
	}
}
