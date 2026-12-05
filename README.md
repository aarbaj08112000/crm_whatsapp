# WhatsApp Gateway — Baileys-only (v1.2.0 audited starter)

A self-hosted Node.js/Express gateway that connects multiple WhatsApp Web accounts through Baileys, provides a JWT-protected management API, API-key-protected public API, a lightweight browser Admin Panel, custom gateway-owned message templates, MySQL persistence, and a Postman collection.

> **Important:** Baileys is an unofficial WhatsApp Web protocol client, not the Meta WhatsApp Business Platform. This project does not use Meta Graph API, Meta Cloud API, or Meta-approved message templates. WhatsApp may change its protocol and may restrict accounts. Use accounts you control, comply with applicable consent/privacy/anti-spam rules, and do not treat send acceptance as proof of delivery.

## What is implemented in this source package

- Admin login (JWT), current-user endpoint, admin user creation/listing.
- Multiple WhatsApp account records, QR retrieval, connection status, logout and delete.
- Multiple API keys per user, optional account binding, permissions, expiry, listing and revocation.
- Baileys QR connection lifecycle and local session persistence.
- Send text, image, video, document/PDF, audio, voice note, sticker, location and vCard contact.
- Reply/quote, reaction, forward, edit own message, delete own message, mark one stored message read.
- Presence updates, WhatsApp-number existence check.
- Gateway-stored chat list/history, group creation/metadata/participant management/leave.
- Custom reusable text/image/video/document templates with `{{variable}}` replacement.
- Basic incoming-message and connection webhooks.
- Admin Panel for users, accounts, API keys and custom templates.
- Postman collection with 47 requests mapped to Express route declarations; a route-inventory check runs as part of `npm run check`.

See `docs/BAILEYS_FEATURE_MATRIX.md` for the distinction between implemented features, partial support, Baileys library capabilities not yet exposed, and features that should not be promised.

## Requirements

- Node.js 20 or newer.
- MySQL 8 or compatible MariaDB.
- A VPS or persistent server process. Baileys requires long-lived WebSocket connections; many shared-hosting environments terminate them.

## Installation

1. Create a database and import `sql/schema.sql`:

   ```bash
   mysql -u root -p < sql/schema.sql
   ```

   If upgrading an existing v1.1 database, run:

   ```bash
   mysql -u root -p whatsapp_gateway < sql/migrations/002_templates.sql
   ```

2. Create your environment file:

   ```bash
   cp .env.example .env
   ```

3. Set a unique random `JWT_SECRET` and `API_KEY_PEPPER`, database credentials, and a strong initial admin password. Never reuse values from old ZIPs or screenshots.

4. Install and run:

   ```bash
   npm install
   npm run check
   npm start
   ```

5. Open `http://localhost:3000`, sign in with `ADMIN_EMAIL` and `ADMIN_PASSWORD` from `.env`.
6. Add a WhatsApp account, open its QR code, and scan using WhatsApp → Linked devices → Link a device.
7. Generate an API key. The full secret is displayed only once.

## Authentication model

- Management routes use `Authorization: Bearer <JWT>`.
- Public gateway routes use `x-api-key: wak_...`.
- API keys are stored as HMAC-SHA256 hashes. Never store the raw key in source control or logs.
- An API key may be bound to one account. An unbound key must supply `account_id` per request.

## API and Postman

Import `postman/WhatsApp-Gateway-v5-Implemented.postman_collection.json`.

Collection variables include `baseUrl`, `adminEmail`, `adminPassword`, `adminToken`, `apiKey`, `accountId`, `messageId`, `chatJid`, `groupJid`, and `templateId`. The login request saves the JWT; account creation saves `accountId`; API-key creation saves `apiKey`.

The full route descriptions and request examples are in `docs/API_REFERENCE.md`. The route inventory script verifies that each request in the implemented collection maps to an Express route declaration (media routes are registered through a route factory).

## Custom templates

Templates are gateway-owned reusable messages, not official approved WhatsApp Business templates. Create them from Admin Panel → Message Templates or `POST /api/v1/manage/templates`.

Template types: `text`, `image`, `video`, `document`. Use `{{variable_name}}` placeholders. For media templates, provide an HTTPS media URL. The rendered body is sent as the media caption. Put a demo/website URL in the content to send a clickable text link. Do not assume a native interactive URL button is rendered.

## Important behavior and limitations

- HTTP `202` means Baileys accepted the send operation. It does not mean the recipient received or read the message.
- Reply/react/forward/edit/delete/read operations need the original message to have been observed and stored by this gateway, including its raw Baileys message key. Old messages not in the gateway database may not be addressable.
- Chat list/history are derived from messages stored by this gateway; this is not a full WhatsApp chat backup or guaranteed history sync.
- `read` marks an individual message key; it does not mark a whole chat as read.
- Group actions require appropriate group permissions/admin role.
- Calls, full Status/Stories management, official approved templates, and complete profile/contact synchronization are not implemented. See the feature matrix.
- The Admin Panel is a lightweight management console, not a full WhatsApp Web clone or real-time chat inbox.

## Production hardening still required

This is an audited development starter, not production-certified SaaS. Before public deployment, implement encrypted durable Baileys auth storage, one-worker-per-session locking, SSRF-safe media/webhook URL handling, rate limits, webhook signatures/retries/dead-letter queue, structured audit logs, DB migrations/backup/restore, monitoring, and automated integration tests. Checklist: `docs/SECURITY_AND_OPERATIONS.md`.

## References

- Baileys source: https://github.com/WhiskeySockets/Baileys
- Baileys docs: https://baileys.wiki/
- Baileys events: https://github.com/WhiskeySockets/docs/blob/main/concepts/events.mdx
