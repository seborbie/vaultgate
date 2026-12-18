# Vault management in this fork

The management tools act as the configured Bitwarden account. Keep this account separate from the owner's vault. Folders belong to that account. Collections belong to an organisation, and changing an item's collections can change who sees it.

## Enabling writes

1. Set `VAULTGATE_ENABLE_WRITE_SCOPE=true` in the server environment. The default remains disabled. To allow shared changes, set `VAULTGATE_WRITE_ORGANIZATIONS` to a comma-separated list of approved organisation UUIDs. An empty list permits only personal item and folder changes. The allowlist covers the whole organisation, subject to the account's own rights.
2. Recreate the server with its original data and encryption key. Review the OAuth discovery scopes, reconnect the client, and explicitly approve `vault:write`. Existing read grants cannot write. Refresh the plugin's tool list after consent.
3. Verify against disposable entries first. Confirm the target account, folder ID, organisation and collection before modifying data. Use the agent activity log to check each call. Do not send master passwords or API keys in a tool call.
4. To roll back, revoke the client grant, disable the write scope and recreate the server. Reconnect with read access if needed. Revocation does not undo prior writes or sharing.

## Operations

- `sync_vault` requests a refresh. Avoid rapid repeated syncs. `browse_items` pages through active, unfiled, favourite, archived or trashed items, or possible duplicates by normalised name. Names alone cannot establish duplicates. Archive support depends on the server and client. An archived and trashed item may require a direct restore by ID.
- `create_folder`, `rename_folder` and `delete_folder` use slash-separated names for nesting. Renames do not rewrite child names. Deleting a folder removes the grouping and keeps the items. Supply the exact name to confirm.
- `create_item` creates logins or secure notes. `update_item` changes fields, favourites and folder assignment. Use a null folder ID to unfile. `trash_item`, `archive_item` and `restore_item` manage item state. Restore from trash before restoring from archive.
- `create_collection` uses the CLI's default creator access. `rename_collection` reads user and group permissions before writing them back. `delete_collection` checks visible items including trash and archive, the current name and whether it is the last visible collection. Verify emptiness and access independently. Deletion is permanent.
- `move_item_to_collection` transfers ownership to the organisation. `set_item_collections` changes sharing within that organisation and requires both the expected and desired IDs. Never assume the account can see hidden assignments. Avoid concurrent edits. The server does not offer an atomic compare-and-swap for collection changes.
- After a timeout or sync failure, verify state before retrying. A change may have succeeded. Do not automatically retry a destructive call.

The MCP does not expose arbitrary CLI commands, permanent item purge, account security settings, member administration, bulk export or permission grants. Use the web vault for those. Tool availability is also subject to client policy.
