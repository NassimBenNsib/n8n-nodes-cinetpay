# Changelog

## 0.1.0

- CinetPay API credential (environment, API key, API password) that logs in for an access token and renews it when CinetPay rejects it (n8n 2.40+).
- CinetPay node: Payment → Create (amount, currency, transaction ID, customer, return and notification URLs, channel, language; optional operator, phone number, direct pay, OTP) and Get (by payment token, transaction ID or your own ID; adds a `paid` flag).
- CinetPay Trigger: receives CinetPay's notification, looks the payment up with your credential, optional "Only Successful Payments" filter.
