# Security and operations checklist

This starter is not production-hardened. Before exposing it publicly:

1. Rotate all credentials that were ever included in uploaded ZIPs or screenshots. Never reuse the JWT secret, API-key pepper, passwords, or WhatsApp session directories from earlier builds.
2. Use HTTPS behind Nginx/Caddy; do not expose the Node port directly.
3. Replace local multi-file auth state with encrypted durable storage, restrict filesystem permissions, and ensure only one worker owns a WhatsApp account session.
4. Add SSRF protection for media and webhook URLs: resolve DNS, block loopback/private/link-local/reserved IP ranges, revalidate redirects, enforce host allowlists where possible, and set strict byte/time limits.
5. Add request rate limits, payload size limits, API-key scopes per operation, IP allowlists if needed, and audit logs.
6. Add signed webhooks (HMAC), retry with exponential backoff, idempotency keys, dead-letter storage, and replay tooling.
7. Encrypt backups and session data; test restore procedures.
8. Add database migrations rather than relying on manual schema edits. Use a least-privilege DB user.
9. Add integration tests using a dedicated test WhatsApp account. Never test bulk sends against customer contacts.
10. Follow applicable privacy, consent, anti-spam and WhatsApp terms. Baileys is an unofficial WhatsApp Web client and account restrictions are possible.
