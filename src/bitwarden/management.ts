import { z } from 'zod';

import { fail, ok } from '../result.ts';

import { type BwServeApi, vaultError } from './api.ts';
import { itemListSchema } from './types.ts';

import type { ManagementChange, VaultResult } from '../vault/client.ts';

// Never round-trip a partial ACL. A missing flag must not become a grant.
const selection = z.object({
  id: z.guid(),
  readOnly: z.boolean(),
  hidePasswords: z.boolean(),
  manage: z.boolean(),
});
const details = z.object({
  id: z.guid(),
  organizationId: z.guid(),
  name: z.string(),
  externalId: z.string().nullable().optional(),
  users: z.array(selection),
  groups: z.array(selection),
});
const rejectedCode = 'invalid_item';
const invalid = () => fail(vaultError('invalid_item'));

export async function manage(api: BwServeApi, change: ManagementChange): VaultResult<string> {
  const id = change.id;
  if (!z.guid().safeParse(id).success) return invalid();
  const send = async (method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) => {
    const r = await api.call({ method, path, body, schema: z.unknown(), rejectedCode });
    return r.ok ? ok(id) : r;
  };
  switch (change.kind) {
    case 'rename_folder': {
      return send('PUT', '/object/folder/' + id, { name: change.name });
    }
    case 'delete_folder': {
      return send('DELETE', '/object/folder/' + id);
    }
    case 'archive_item': {
      return send('POST', '/archive/item/' + id);
    }
    case 'restore_item': {
      return send('POST', '/restore/item/' + id);
    }
    case 'set_item_collections': {
      return assignCollections(send, id, change.ids);
    }
    case 'create_collection': {
      return addCollection(api, id, change.name);
    }
    case 'rename_collection':
    case 'delete_collection': {
      return changeCollection(api, change, send);
    }
  }
}
type Send = (method: 'PUT' | 'DELETE', path: string, body?: unknown) => VaultResult<string>;
async function changeCollection(
  api: BwServeApi,
  change: Extract<ManagementChange, { organizationId: string }>,
  send: Send,
): VaultResult<string> {
  const id = change.id;
  const org = change.organizationId;
  if (!z.guid().safeParse(org).success) return invalid();
  const path = '/object/org-collection/' + id + '?organizationid=' + org;
  const current = await api.call({ method: 'GET', path, schema: details, rejectedCode });
  if (!current.ok) return current;
  const c = current.value;
  if (c.id !== id || c.organizationId !== org || c.name !== change.expectedName) return invalid();
  return change.kind === 'rename_collection'
    ? send('PUT', path, { ...c, name: change.name })
    : removeEmpty(api, id, path, send);
}
async function removeEmpty(
  api: BwServeApi,
  id: string,
  path: string,
  send: Send,
): VaultResult<string> {
  // Include archived, trashed and archived-then-trashed items.
  for (const state of ['', '&trash=true', '&archived=true', '&archived=true&trash=true']) {
    const items = await api.call({
      method: 'GET',
      path: '/list/object/items?collectionid=' + id + state,
      schema: itemListSchema,
    });
    if (!items.ok) return items;
    if (items.value.data.length > 0) return invalid();
  }
  return send('DELETE', path);
}
async function addCollection(api: BwServeApi, id: string, name: string): VaultResult<string> {
  const r = await api.call({
    method: 'POST',
    path: '/object/org-collection?organizationid=' + id,
    body: { organizationId: id, name, groups: [] },
    schema: z.object({ id: z.guid() }),
    rejectedCode,
  });
  return r.ok ? ok(r.value.id) : r;
}
function assignCollections(send: Send, id: string, ids: string[]): VaultResult<string> {
  return z.array(z.guid()).min(1).safeParse(ids).success
    ? send('PUT', '/object/item-collections/' + id, ids)
    : Promise.resolve(invalid());
}
