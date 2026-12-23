import {
	NodeApiError,
	type IDataObject,
	type IExecuteFunctions,
	type IHttpRequestMethods,
	type IWebhookFunctions,
	type JsonObject,
} from 'n8n-workflow';
import { apiError, baseUrl, CREDENTIAL_NAME, errorBody, isTokenError, TOKEN_ERROR_HTTP_STATUS } from './GenericFunctions';

export const TOKEN_HELP =
	'n8n renews the token by itself on recent versions. On an older n8n, upgrade n8n or create the CinetPay credential again.';

/**
 * Calls CinetPay with the credential's access token and returns the JSON body,
 * also for HTTP errors that carry a CinetPay body, so callers read CinetPay's
 * own code and message. CinetPay rejects an expired token with HTTP 422 instead
 * of 401, so 422 is added to the statuses that make n8n log in again and resend.
 */
export async function cinetPayRequest(
	this: IExecuteFunctions | IWebhookFunctions,
	method: IHttpRequestMethods,
	path: string,
	body?: IDataObject,
): Promise<unknown> {
	const credentials = await this.getCredentials(CREDENTIAL_NAME);
	try {
		return await this.helpers.httpRequestWithAuthentication.call(
			this,
			CREDENTIAL_NAME,
			{ method, url: `${baseUrl(credentials.environment)}${path}`, body, json: true },
			{ preAuthenticationRetryStatusCode: [401, TOKEN_ERROR_HTTP_STATUS] },
		);
	} catch (error) {
		const response = errorBody(error);
		if (response === undefined) throw new NodeApiError(this.getNode(), error as JsonObject);
		if (isTokenError(response)) {
			throw new NodeApiError(this.getNode(), error as JsonObject, {
				message: apiError(response).message,
				description: TOKEN_HELP,
			});
		}
		return response;
	}
}
