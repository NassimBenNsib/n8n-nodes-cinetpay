# n8n-nodes-cinetpay

![n8n-nodes-cinetpay: CinetPay mobile money in your n8n workflows](https://raw.githubusercontent.com/NassimBenNsib/n8n-nodes-cinetpay/main/assets/banner.png)

> **Unofficial — not affiliated with, endorsed by, or supported by CinetPay.**
> The CinetPay name and logo belong to their owner and are used here only to identify the service this node connects to.

An [n8n](https://n8n.io) community node for [CinetPay](https://cinetpay.com), the mobile money payment gateway for West and Central Africa. Create payment links, check payments, and start workflows when CinetPay reports a payment update.

- [Installation](#installation)
- [Credentials](#credentials)
- [Operations](#operations)
- [Trigger](#trigger)
- [Testing](#testing)
- [Limitations](#limitations)
- [Development](#development)

## Installation

Requires **n8n 2.40 or newer** (any 3.x) with community nodes enabled. See [Access token](#access-token) for why.

In n8n, go to **Settings → Community Nodes → Install** and enter `n8n-nodes-cinetpay`.
See the [n8n community nodes guide](https://docs.n8n.io/integrations/community-nodes/installation/) for details.

## Credentials

1. In your CinetPay merchant dashboard, copy the **API key** and **API password** of a country.
2. In n8n, create a **CinetPay API** credential, choose the **Environment**, and paste both values.

| Environment | API address | Keys |
|---|---|---|
| Sandbox | `https://api.cinetpay.net` | test keys, `sk_test_…` |
| Live | `https://api.cinetpay.co` | live keys, `sk_live_…` |

CinetPay gives **one key and password per country** (Côte d'Ivoire, Burkina Faso, Mali, Senegal, Togo, Guinea, Cameroon, Benin, DR Congo, Niger). Create one credential per country you sell in. A test key on Live, or a live key on Sandbox, is refused with a clear message before anything is sent.

### Access token

The node logs in with the key and password and keeps the access token CinetPay returns (valid about 24 hours) inside the credential. When CinetPay rejects the token, n8n logs in again and resends the request.

CinetPay reports an expired token with HTTP **422**, not the usual 401. n8n can renew the token on a 422 from **version 2.40**. On an older n8n the token is never renewed: after about a day every call fails with *"Token expired (EXPIRED_TOKEN, code 1003)"*, and the only fixes are to upgrade n8n or create the credential again.

CinetPay also uses 422 for other refusals, such as invalid parameters. n8n cannot tell them apart, so such a refusal costs one extra login before CinetPay's message is shown. Nothing is created twice: the first attempt was refused.

The credential test logs in, then checks that CinetPay accepts the token and does not refuse your server (`NOT_ALLOWED`).

## Operations

### Payment → Create

Starts a payment and returns CinetPay's answer, including `payment_url` (send the customer there), `payment_token`, `notify_token`, `transaction_id` and `details.must_be_redirected`.

| Field | Rule |
|---|---|
| Amount | whole number from 100 to 2,500,000, in the chosen currency |
| Currency | `XOF`, `XAF`, `GNF`, `CDF` or `USD`: use your credential's country currency |
| Transaction ID | your own unique reference, 1–30 characters. CinetPay refuses a reused one (`TRANSACTION_EXIST`) |
| Designation | what the customer pays for, 1–255 characters |
| Client email, first name, last name | names at least 2 characters |
| Success URL, Failed URL | where the customer is sent afterwards; `http(s)`, at most 120 characters |
| Notification URL | where CinetPay posts the result: paste the **CinetPay Trigger** Production URL; at most 120 characters |
| Channel | Push (confirm on the phone), OTP or QR code |
| Language | French or English payment page |

Options:
- **Payment Method:** the operator, such as `OM_CI` (Orange Money Côte d'Ivoire) or `WAVE_SN`. Leave it out to let the customer choose.
- **Client Phone Number:** international format, such as `+2250707070700`.
- **Direct Pay:** charge the phone directly, without the payment page. Needs the phone number and a payment method.
- **OTP Code:** the 4–6 digit code some operators (Orange Money) give the customer.

Input is checked before CinetPay is called, so a typo fails fast with a message naming the field. Errors from CinetPay show its own description and code, for example *"CinetPay: … (INVALID_PARAMS, code 1004)"*.

### Payment → Get

Looks up a payment by **payment token**, **CinetPay transaction ID** or **your own transaction ID**, and adds a `paid` flag that is `true` only when the status is `SUCCESS`. The result includes `status`, `transaction_id`, `merchant_transaction_id` and `user` (name, email, phone number).

Common statuses: `SUCCESS`, `INITIATED`, `PENDING`, `FAILED`, `EXPIRED`, `INSUFFICIENT_BALANCE`. An unknown ID fails with *"CinetPay: payment not found"*; check the ID and that the credential is for the payment's country and environment.

## Trigger

**CinetPay Trigger** starts a workflow when CinetPay reports a payment update.

1. Add a **CinetPay Trigger** node with the same CinetPay credential, and copy its **Production URL**.
2. In **CinetPay → Payment → Create**, paste it into **Notification URL**.
3. Activate the workflow.

CinetPay's notification is not signed, so the trigger does not trust its content. It takes the transaction ID from the notification and **looks the payment up with your credential**. Only payments of your CinetPay account start the workflow, and the workflow gets the status CinetPay reports at that moment. A notification whose IDs don't match the payment CinetPay returns is ignored.

Use the top-level fields (`status`, `paid`, `transaction_id`, `merchant_transaction_id`): they come from CinetPay. `notification` holds what was received, including `notify_token`.

| Situation | Response to CinetPay | Workflow |
|---|---|---|
| Payment found | 200 | Runs with the payment, `paid`, and `notification` (the IDs received) |
| No usable transaction ID (missing, or over 100 characters), or CinetPay does not know the payment | 200 | Does not run |
| The notification's IDs don't match the payment CinetPay returns | 200 | Does not run |
| CinetPay unreachable, erroring, or the token is rejected | 500 | Does not run; n8n records a failed execution |
| **Only Successful Payments** is on and the payment is not `SUCCESS` | 200 | Does not run |

Anyone who knows a payment's ID can post a notification for it again. The trigger then reports that real payment again, so make your workflow act only once per payment:

1. **Check the notify token.** Payment → Create returns a `notify_token`; store it with your order. In the triggered workflow, compare `notification.notify_token` with the stored one and stop if they differ. A replayed notification without the right token is then ignored.
2. **Act once.** Mark the order as paid, and skip orders already marked. CinetPay may also notify more than once for the same payment (for example *pending*, then *success*). **Only Successful Payments** helps here, and so does n8n's **Remove Duplicates** node on `transaction_id`, while its history is kept.
3. Before you ship, check `merchant_transaction_id` (top level) against your own records.

## Testing

Use the **Sandbox** environment and your `sk_test_` keys. CinetPay's sandbox numbers for Côte d'Ivoire:

| Phone number | Result |
|---|---|
| +2250707070700 | Succeeds |
| +2250707070701 | Pending for 3 seconds, then succeeds |
| +2250707070703 | Fails |
| +2250707070704 | Pending, then fails |
| +2250707070706 | Stays pending |

## Limitations

- Supported: create and get payment, and the payment notification trigger.
- No refunds: CinetPay's API has no refund call. Refund from the CinetPay dashboard.
- Not supported yet: transfers (payouts) and balance.
- Not yet tested against the live CinetPay API with real keys; the request and response shapes follow CinetPay's official JavaScript SDK.

## Development

```bash
npm install
npm run dev     # starts n8n locally with this node loaded
npm test        # unit tests
npm run lint    # n8n community-node rules (strict)
npm run build
```

Releases are published from GitHub Actions with npm provenance (`.github/workflows/publish.yml`), as n8n requires for community nodes. One-time setup: add an npm Trusted Publisher for this repository, or an `NPM_TOKEN` secret. Then run `npm run release`.

## License

[MIT](LICENSE.md)
