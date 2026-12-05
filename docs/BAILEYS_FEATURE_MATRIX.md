# WhatsApp functionality matrix — Baileys-only gateway

This document distinguishes WhatsApp Web protocol capabilities from features actually exposed by this gateway. Baileys is an unofficial client library for the WhatsApp Web protocol; it is not the Meta WhatsApp Business Platform and does not provide an official template approval system.

Legend: **Implemented in this package** = route/service exists; **Library capability** = Baileys exposes a related operation but this gateway may not expose it; **Limited/conditional** = depends on protocol version, account role, client version, privacy settings, or WhatsApp server behavior; **Not provided** = do not promise it as a supported product feature.

| Area | Functionality | Gateway status | Notes |
|---|---|---|---|
| Connection | QR linking, persistent per-account auth, reconnect | Implemented | Session storage is local filesystem in this starter; production needs encrypted durable storage and single-owner process coordination. |
| Connection | Pairing code | Not provided | Can be added after version-specific verification. |
| Messaging | Text | Implemented | `/public/messages/text` |
| Messaging | Image/video/document/audio/voice note/sticker | Implemented | Public HTTPS media URL; `202` means accepted by Baileys, not delivered. |
| Messaging | Location and vCard contact | Implemented | `/location`, `/contact` |
| Messaging | Reply/quote | Implemented in this package | Requires the target message to exist in this gateway's `wa_messages.raw_json`. |
| Messaging | Reaction | Implemented in this package | Requires stored message key. |
| Messaging | Forward | Implemented in this package | Requires stored message content and key. |
| Messaging | Edit own message | Implemented in this package | Only own messages; server-side time/window restrictions may apply. |
| Messaging | Delete message | Implemented in this package | Deleting for everyone is restricted to own messages and may be time-limited. |
| Messaging | Mark message read | Implemented in this package | Marks one stored message key; does not mark an entire chat as read. |
| Messaging | Polls, albums, product/catalog messages | Not exposed | Protocol/library support is version-dependent; not included in current gateway API. |
| Chats | Chat list and gateway-stored history | Partial | List/history are derived from messages observed by this gateway; not a complete WhatsApp database or guaranteed full historical sync. |
| Chats | Archive, pin, mute, disappearing messages | Not exposed | Baileys has selected chat-modification operations; these require careful version-specific implementation and can affect account state. |
| Contacts | Check whether a phone is on WhatsApp | Implemented | `/public/contacts/check`; result may be limited by WhatsApp response/privacy. |
| Contacts | Full address-book sync, profile/status retrieval | Not exposed | Do not assume every contact/profile field is available. |
| Groups | Create, metadata lookup, add/remove/promote/demote participants, leave | Implemented in this package | Requires group admin permissions for administrative operations. |
| Groups | Invite links, settings, announcements | Not exposed | Additional operations can be added after protocol verification. |
| Presence | Available/unavailable/composing/recording/paused | Implemented in this package | Presence is ephemeral and not a durable delivery signal. |
| Receipts | Receipt event ingestion and status webhook | Basic implementation | `message-receipt.update` is persisted to the matching message row and emitted as `message.receipt`; exact receipt availability varies by chat/device/account. Do not assume every message will produce every receipt. |
| Webhooks | Incoming message and connection events | Implemented, basic | Single synchronous attempt in the starter; retries, signatures, dead-letter queue and replay are not implemented. |
| Templates | Reusable text/image/video/document templates | Implemented in this package | Gateway-owned templates with variable substitution; NOT Meta-approved templates. URL buttons are rendered as text links, not guaranteed native interactive buttons. |
| Calls | Voice/video call initiation and call controls | Not provided | Do not claim full WhatsApp calling support. |
| Status/Stories | View/post/manage Status | Not provided | Do not claim full WhatsApp Status support. |
| Channels/Newsletters | Follow/manage/send to channels | Not provided | Not in current gateway scope. |
| Business platform | Official approved templates, business onboarding, official SLA | Not provided | Requires Meta's official Business Platform, which this project explicitly does not use. |

## Operational constraints

- Baileys tracks WhatsApp Web protocol changes. Pin and test a specific package version; do not automatically upgrade in production.
- A WhatsApp account can be disconnected or restricted by WhatsApp. Use only accounts you control and follow WhatsApp's terms and applicable messaging/privacy laws.
- `useMultiFileAuthState` is convenient for development. A production multi-tenant system should implement a durable, encrypted auth/key store and prevent two workers from opening the same account session.
- The library does not provide a complete persistent chat/contact database. This gateway stores only messages it observes after its own connection and the metadata it explicitly persists.
- Message send success means the local socket accepted the send operation. Delivery/read states must be observed separately and may not always arrive.
