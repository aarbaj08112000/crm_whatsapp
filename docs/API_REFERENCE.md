# WhatsApp Gateway API Reference (Baileys only)

Base URL: `http://localhost:3000`

All successful responses use `{ "success": true, "data": ... }`. Errors use `{ "success": false, "error": { "code": "...", "message": "..." } }`.

## Authentication

- Management routes: `Authorization: Bearer <JWT>` obtained from `POST /api/v1/auth/login`.
- Public gateway routes: `x-api-key: wak_...`.
- Current public permission checked by this starter: `messages:send`.
- For account-bound keys, omit `account_id` or pass the same ID. For unbound keys, pass `account_id` in body/query.

## Management routes (JWT)

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/v1/auth/login` | Login |
| GET | `/api/v1/auth/me` | Current user |
| POST | `/api/v1/manage/users` | Create user (admin only) |
| GET | `/api/v1/manage/users` | List users (admin only) |
| POST | `/api/v1/manage/accounts` | Create WhatsApp account and start connection |
| GET | `/api/v1/manage/accounts` | List accessible accounts |
| GET | `/api/v1/manage/accounts/:id` | Account details |
| GET | `/api/v1/manage/accounts/:id/qr` | QR data URL while waiting for scan |
| GET | `/api/v1/manage/accounts/:id/status` | Connection status |
| PUT | `/api/v1/manage/accounts/:id/webhook` | Set/clear HTTPS webhook URL |
| POST | `/api/v1/manage/accounts/:id/logout` | Logout account |
| DELETE | `/api/v1/manage/accounts/:id` | Delete account and local session |
| POST | `/api/v1/manage/api-keys` | Create API key (secret shown once) |
| GET | `/api/v1/manage/api-keys` | List keys (no secret) |
| POST | `/api/v1/manage/api-keys/:id/revoke` | Revoke key |
| POST | `/api/v1/manage/templates` | Create gateway-owned template |
| GET | `/api/v1/manage/templates` | List own templates |
| GET | `/api/v1/manage/templates/:id` | Get own template |
| PUT | `/api/v1/manage/templates/:id` | Update own template |
| DELETE | `/api/v1/manage/templates/:id` | Delete own template |

### Create a template

`POST /api/v1/manage/templates`

```json
{
  "name": "transport_brochure",
  "type": "document",
  "content": "Hello {{name}}. Our brochure is attached. Schedule demo: {{demo_url}}",
  "media": {
    "url": "https://files.example.com/brochure.pdf",
    "filename": "Transport-Brochure.pdf",
    "mimetype": "application/pdf"
  }
}
```

Supported types in this gateway: `text`, `image`, `video`, `document`. Variables use `{{variable_name}}`. Unprovided variables remain unchanged. Media templates send the rendered content as the media caption. URL buttons are not native WhatsApp buttons; include a URL in content to create a clickable text link.

## Public routes (API key)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/public/status?account_id=...` | Connection status |
| GET | `/api/v1/public/messages?account_id=...` | Latest 100 gateway-stored messages |
| POST | `/api/v1/public/messages/text` | Send text |
| POST | `/api/v1/public/messages/image` | Send image + optional caption |
| POST | `/api/v1/public/messages/video` | Send video + optional caption |
| POST | `/api/v1/public/messages/document` | Send document/PDF + optional caption |
| POST | `/api/v1/public/messages/audio` | Send audio |
| POST | `/api/v1/public/messages/voice-note` | Send audio as PTT voice note |
| POST | `/api/v1/public/messages/sticker` | Send sticker |
| POST | `/api/v1/public/messages/location` | Send location |
| POST | `/api/v1/public/messages/contact` | Send vCard contact |
| POST | `/api/v1/public/messages/template` | Render and send own template |
| POST | `/api/v1/public/messages/reply` | Reply/quote a stored message |
| POST | `/api/v1/public/messages/react` | React to a stored message |
| POST | `/api/v1/public/messages/forward` | Forward a stored message |
| PATCH | `/api/v1/public/messages/:messageId` | Edit own stored message |
| DELETE | `/api/v1/public/messages/:messageId?account_id=...` | Delete own message for everyone |
| POST | `/api/v1/public/messages/read` | Mark one stored message read |
| POST | `/api/v1/public/presence` | Send presence update |
| GET | `/api/v1/public/contacts/check?account_id=...&phone=...` | Check WhatsApp registration |
| GET | `/api/v1/public/chats?account_id=...` | Chats inferred from stored messages |
| GET | `/api/v1/public/chats/:jid/messages?account_id=...&limit=50` | Stored chat history |
| POST | `/api/v1/public/groups` | Create group |
| GET | `/api/v1/public/groups/:jid?account_id=...` | Group metadata |
| POST | `/api/v1/public/groups/:jid/participants` | Add/remove/promote/demote |
| POST | `/api/v1/public/groups/:jid/leave` | Leave group |

### Send text

```http
POST /api/v1/public/messages/text
x-api-key: wak_YOUR_KEY
Content-Type: application/json
```

```json
{
  "account_id": "ACCOUNT_UUID",
  "to": "919876543210",
  "text": "Hello from our gateway"
}
```

### Send image with caption

```json
{
  "account_id": "ACCOUNT_UUID",
  "to": "919876543210",
  "image": { "url": "https://files.example.com/product.jpg" },
  "caption": "Product details"
}
```

### Send PDF/document

```json
{
  "account_id": "ACCOUNT_UUID",
  "to": "919876543210",
  "document": {
    "url": "https://files.example.com/invoice.pdf",
    "fileName": "INV-1001.pdf",
    "mimetype": "application/pdf"
  },
  "caption": "Please find your invoice."
}
```

### Reply to stored message

```json
{ "account_id": "ACCOUNT_UUID", "message_id": "MESSAGE_ID_FROM_GATEWAY", "text": "Thanks, we will check." }
```

### React to stored message

```json
{ "account_id": "ACCOUNT_UUID", "message_id": "MESSAGE_ID_FROM_GATEWAY", "reaction": "👍" }
```

### Create group

```json
{ "account_id": "ACCOUNT_UUID", "subject": "Project Team", "participants": ["919876543210", "919876543211"] }
```

### Group participant action

```json
{ "account_id": "ACCOUNT_UUID", "participants": ["919876543210"], "action": "add" }
```

Allowed actions: `add`, `remove`, `promote`, `demote`.

### Send custom template

```json
{
  "account_id": "ACCOUNT_UUID",
  "to": "919876543210",
  "template_name": "transport_brochure",
  "variables": { "name": "Rahul", "demo_url": "https://example.com/demo" }
}
```

## Webhook events

Configured account webhooks currently receive `connection.qr`, `connection.open`, `connection.close`, `message.received`, `message.receipt`, `group.updated`, and `group.participants.updated` events. Receipt payload status is inferred from fields supplied by the protocol and may not be emitted for every message. Each payload includes `event`, `event_id`, `account_id`, `occurred_at`, and `data`. Delivery is currently a single attempt; do not rely on it as a durable queue. Add signature verification/retry/dead-letter handling before production.

## Status semantics

- HTTP `202` means the send operation was accepted by the connected Baileys socket. It does **not** prove delivery or read.
- `message_id` is a WhatsApp message key where returned.
- Reply/react/forward/edit/delete/read require the original message to be stored by this gateway, including its raw key. Messages from before the gateway connected may not be addressable.
- JIDs may be phone JIDs or group JIDs. Do not treat a group JID as a phone number.
