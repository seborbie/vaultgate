import { z } from 'zod';

import { fail, ok, type Result } from '../../result.ts';

import {
  defineTool,
  ToolError,
  WRITE,
  READ_ONLY,
  type ToolFailure,
  type ToolSettings,
} from './definition.ts';
import { writableCollection } from './organization.ts';
import { itemSummarySchema, toItemSummaryOutput } from './schemas.ts';

import type { ItemSummary, ManagementChange, VaultClient } from '../../vault/client.ts';

const id = z.string().regex(/^[a-z0-9-]{1,80}$/i);
const label = z.string().trim().min(1).max(500);
const changed = z.strictObject({ id: z.string(), changed: z.literal(true) });
const denied = () =>
  fail(
    new ToolError(
      'policy_denied',
      'Check the organisation allowlist, target, expected state and permissions.',
    ),
  );
const destructive = { ...WRITE, destructiveHint: true };
async function apply(vault: VaultClient, change: ManagementChange) {
  const result = await vault.manage(change);
  if (!result.ok) return result;
  if (!['create_collection', 'rename_collection', 'delete_collection'].includes(change.kind))
    return ok({ id: result.value, changed: true as const });
  const sync = await vault.sync();
  return sync.ok
    ? ok({ id: result.value, changed: true as const })
    : fail(
        new ToolError('sync_failed', 'Change accepted but sync failed. Verify before retrying.'),
      );
}
export async function writableItem(
  vault: VaultClient,
  itemId: string,
  settings: ToolSettings,
): Promise<Result<ItemSummary, ToolFailure>> {
  const r = await vault.getItem(itemId);
  if (!r.ok) return r;
  const org = r.value.organizationId;
  return r.value.id !== itemId ||
    (org !== null && !settings.writeOrganizations.includes(org.toLowerCase()))
    ? denied()
    : r;
}

const renameFolder = defineTool({
  name: 'rename_folder',
  annotations: { ...WRITE, title: 'Rename folder' },
  description:
    'Rename a Jarvis folder by ID. Slash-separated names display as nested folders. Children keep their existing names.',
  inputSchema: z.strictObject({ folder_id: id, name: label }),
  outputSchema: changed,
  run: async (vault, input) => {
    const folders = await vault.listFolders();
    if (!folders.ok) return folders;
    return folders.value.every((f) => f.id !== input.folder_id) ||
      folders.value.some((f) => f.name === input.name)
      ? denied()
      : apply(vault, { kind: 'rename_folder', id: input.folder_id, name: input.name });
  },
});
const toolDeleteFolder = defineTool({
  name: 'delete_folder',
  annotations: { ...destructive, title: 'Delete folder' },
  description:
    'Remove one folder after confirming its exact name. Items become unfiled and are not deleted. Nested folder names remain unchanged.',
  inputSchema: z.strictObject({ folder_id: id, confirm_name: label }),
  outputSchema: changed,
  run: async (vault, input) => {
    const sync = await vault.sync();
    if (!sync.ok) return sync;
    const folders = await vault.listFolders();
    if (!folders.ok) return folders;
    return folders.value.every((f) => !(f.id === input.folder_id && f.name === input.confirm_name))
      ? denied()
      : apply(vault, { kind: 'delete_folder', id: input.folder_id });
  },
});
const toolCreateCollection = defineTool({
  name: 'create_collection',
  annotations: { ...WRITE, title: 'Create collection' },
  description:
    'Create a collection in an allowlisted organisation. Requires collection creation rights. Does not copy access from other collections.',
  inputSchema: z.strictObject({ organization_id: id, name: label }),
  outputSchema: changed,
  run: async (vault, input, settings) => {
    if (!settings.writeOrganizations.includes(input.organization_id.toLowerCase())) return denied();
    const c = await vault.listCollections();
    if (!c.ok) return c;
    return c.value.some((x) => x.organizationId === input.organization_id && x.name === input.name)
      ? denied()
      : apply(vault, { kind: 'create_collection', id: input.organization_id, name: input.name });
  },
});
const renameCollection = defineTool({
  name: 'rename_collection',
  annotations: { ...destructive, title: 'Rename collection' },
  description:
    'Rename an allowlisted collection with its current name as a precondition. Preserves existing user and group assignments. Requires management rights.',
  inputSchema: z.strictObject({ collection_id: id, expected_name: label, name: label }),
  outputSchema: changed,
  run: async (vault, input, settings) => {
    const c = await writableCollection(vault, settings, input.collection_id);
    if (!c.ok) return c;
    if (c.value.name !== input.expected_name) return denied();
    return apply(vault, {
      kind: 'rename_collection',
      id: c.value.id,
      organizationId: c.value.organizationId,
      expectedName: input.expected_name,
      name: input.name,
    });
  },
});
const toolDeleteCollection = defineTool({
  name: 'delete_collection',
  annotations: { ...destructive, title: 'Delete empty collection' },
  description:
    'Permanently delete a collection after confirming its exact name. Requires management rights. Refuses visible items and the last visible collection. Verify emptiness in the admin console first.',
  inputSchema: z.strictObject({
    collection_id: id,
    confirm_name: label,
    confirmed_empty: z.literal(true),
  }),
  outputSchema: changed,
  run: async (vault, input, settings) => {
    const sync = await vault.sync();
    if (!sync.ok) return sync;
    const c = await writableCollection(vault, settings, input.collection_id);
    if (!c.ok) return c;
    const all = await vault.listCollections();
    if (!all.ok) return all;
    if (
      c.value.name !== input.confirm_name ||
      all.value.every((x) => x.organizationId !== c.value.organizationId || x.id === c.value.id)
    )
      return denied();
    return apply(vault, {
      kind: 'delete_collection',
      id: c.value.id,
      organizationId: c.value.organizationId,
      expectedName: input.confirm_name,
    });
  },
});
const ids = z.array(id).min(1).max(100);
const toolSetCollections = defineTool({
  name: 'set_item_collections',
  annotations: { ...destructive, title: 'Change item collections' },
  description:
    'Replace collection assignments inside the same organisation. Can grant or remove access. Supply exact current IDs and the complete desired set. Confirm the sharing change first.',
  inputSchema: z.strictObject({
    item_id: id,
    expected_collection_ids: ids,
    collection_ids: ids,
    confirm_sharing_change: z.literal(true),
  }),
  outputSchema: changed,
  auditReference: (input) => ({ itemId: input.item_id }),
  run: async (vault, input, settings) => {
    const sync = await vault.sync();
    if (!sync.ok) return sync;
    const r = await writableItem(vault, input.item_id, settings);
    if (!r.ok) return r;
    const item = r.value;
    if (
      !item.organizationId ||
      item.deletedDate ||
      item.collectionIds.toSorted((a, b) => a.localeCompare(b)).join(',') !==
        input.expected_collection_ids.toSorted((a, b) => a.localeCompare(b)).join(',')
    )
      return denied();
    const c = await vault.listCollections();
    if (!c.ok) return c;
    if (
      [...item.collectionIds, ...input.collection_ids].some((x) =>
        c.value.every((t) => !(t.id === x && t.organizationId === item.organizationId)),
      )
    )
      return denied();
    return apply(vault, {
      kind: 'set_item_collections',
      id: item.id,
      ids: [...new Set(input.collection_ids)],
    });
  },
});
const stateTools = (['archive_item', 'restore_item'] as const).map((name) =>
  defineTool({
    name,
    annotations: {
      ...destructive,
      title: name === 'archive_item' ? 'Archive item' : 'Restore item',
    },
    description:
      name === 'archive_item'
        ? 'Archive one active vault item by its exact ID if the server and account support archiving.'
        : 'Restore one item from trash or archive. For an archived trashed item restore from trash first.',
    inputSchema: z.strictObject({ item_id: id }),
    outputSchema: changed,
    auditReference: (input) => ({ itemId: input.item_id }),
    run: async (vault, input, settings) => {
      const item = await writableItem(vault, input.item_id, settings);
      return item.ok ? apply(vault, { kind: name, id: input.item_id }) : item;
    },
  }),
);

const syncTool = defineTool({
  name: 'sync_vault',
  description:
    'Refresh the local vault cache from the configured server before checking recent changes. No items are edited.',
  annotations: { ...READ_ONLY, title: 'Sync vault' },
  inputSchema: z.strictObject({}),
  outputSchema: z.strictObject({ synced: z.literal(true) }),
  run: async (vault) => {
    const r = await vault.sync();
    return r.ok ? ok({ synced: true as const }) : r;
  },
});
const key = (name: string) => name.trim().toLowerCase();
const browse = defineTool({
  name: 'browse_items',
  description:
    'Browse favourites, unfiled items, active items, trash or archive by page. Duplicate names are candidates for review only. Returns metadata.',
  annotations: { ...READ_ONLY, title: 'Browse vault' },
  inputSchema: z.strictObject({
    view: z.enum(['active', 'favorites', 'unfiled', 'trash', 'archive', 'duplicate_names']),
    offset: z.number().int().min(0).default(0),
  }),
  outputSchema: z.strictObject({
    items: z.array(itemSummarySchema),
    total: z.number(),
    next_offset: z.number().nullable(),
  }),
  run: async (vault, input) => {
    const r = await vault.searchItems({
      limit: Number.MAX_SAFE_INTEGER,
      includeTrash: input.view === 'trash',
      archived: input.view === 'archive',
    });
    if (!r.ok) return r;
    const counts = new Map<string, number>();

    for (const item of r.value) counts.set(key(item.name), (counts.get(key(item.name)) ?? 0) + 1);
    const items = r.value.filter((x) => {
      switch (input.view) {
        case 'favorites': {
          return x.favorite;
        }
        case 'unfiled': {
          return x.folderId === null;
        }
        case 'trash': {
          return x.deletedDate !== null;
        }
        case 'duplicate_names': {
          return (counts.get(key(x.name)) ?? 0) > 1;
        }
        default: {
          return true;
        }
      }
    });
    const end = input.offset + 50;
    return ok({
      items: items.slice(input.offset, end).map((item) => toItemSummaryOutput(item)),
      total: items.length,
      next_offset: items.length > end ? end : null,
    });
  },
});
export const managementTools = [
  syncTool,
  browse,
  renameFolder,
  toolDeleteFolder,
  toolCreateCollection,
  renameCollection,
  toolDeleteCollection,
  toolSetCollections,
  ...stateTools,
];
