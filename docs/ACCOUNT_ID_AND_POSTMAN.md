# Postman setup and accountId

`accountId` is the UUID returned by the gateway when a WhatsApp account is created. It is not the phone number and not the API key.

## Create an account

1. Login: `POST {{baseUrl}}/api/v1/auth/login` with `{"email":"admin@example.com","password":"your-admin-password"}`.
2. Save the returned `data.token` as the collection variable `adminToken`.
3. Create account: `POST {{baseUrl}}/api/v1/manage/accounts` with Bearer token and `{"name":"Sales WhatsApp"}`.
4. Copy `data.id` from the response into collection variable `accountId`.
5. Fetch QR: `GET {{baseUrl}}/api/v1/manage/accounts/{{accountId}}/qr` and scan it in WhatsApp > Linked devices.
6. Generate an API key: `POST {{baseUrl}}/api/v1/manage/api-keys` with `{"name":"CRM Production","account_id":"{{accountId}}","permissions":["messages:send"]}`.
7. Save the returned `data.api_key` into collection variable `apiKey`.
8. Send text using `POST {{baseUrl}}/api/v1/public/messages/text` with `x-api-key: {{apiKey}}` and body `{"to":"919876543210","text":"Hello from our WhatsApp Gateway."}`.

## Important endpoint distinction

The current starter implements management account creation at `POST /api/v1/manage/accounts`, not `/api/v1/accounts` or `/api/v1/manage/accounts` with a `name` field? The exact implemented route is `POST /api/v1/manage/accounts`.

The current public text endpoint is `POST /api/v1/public/messages/text`, not `/api/v1/messages/send`.

The complete Postman collection is a master API blueprint. Requests marked IMPLEMENTED correspond to routes in this starter. Requests marked PLANNED are specifications only and need implementation before they will work.
