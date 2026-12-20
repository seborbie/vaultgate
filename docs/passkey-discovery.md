# Passkey discovery and browser sign-in

With vault:read, call search_items with type login and passkeys_only true.
An unknown has_passkey means the CLI returned incomplete or invalid metadata.
Only validated relying-party domains appear in passkey_rp_ids. Never pass
credential IDs, private keys, challenges or assertions through MCP.

Use get_item with item_id and passkey_origin set to the independently trusted
canonical HTTPS origin, without a path or trailing slash. A browser_required
response means a live shared login has a matching stored origin and a compatible
RP domain. This is a candidate check only. It cannot verify public suffix rules,
browser access to the passkey or account ownership.

Open the trusted sign-in page and choose the native passkey flow. The browser
and authenticator enforce RP rules, consent and user verification. Stop when
the provider is unavailable. Never register a replacement or fall back to
another factor without permission. Confirm success on the relying party.
Refresh cached MCP tool definitions after upgrading.
