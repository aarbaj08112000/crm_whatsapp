# Postman collection

Import `WhatsApp-Gateway-v5-Implemented.postman_collection.json` only. This collection is the implemented-route collection for this source package. Do not import old roadmap collections from previous ZIP versions: they included planned endpoints that were not implemented and caused 404 responses.

Run `npm run check` to verify that the requests in this collection map to Express route declarations. This static check does not prove that MySQL is configured, the WhatsApp account is connected, or the remote WhatsApp service will accept a message.
