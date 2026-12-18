import { describe, it, expect } from 'vitest';

import { BwServeApi } from './api.ts';
import { manage } from './management.ts';
const id = '12345678-0000-4000-8000-000000000001';
const organizationId = '12345678-0000-4000-8000-000000000002';
const acl = { id, readOnly: true, hidePasswords: true, manage: false };
const details = {
  id,
  organizationId,
  name: 'Before',
  externalId: 'original',
  users: [acl],
  groups: [acl],
};
const target = { id, organizationId, expectedName: 'Before' };
function fixture(...data: unknown[]) {
  const requests: RequestInit[] = [];
  const api = new BwServeApi(
    () => 'http://127.0.0.1:4242',
    (_url, init) => {
      requests.push(init ?? {});
      return Promise.resolve(Response.json({ success: true, data: data.shift() }));
    },
  );
  return { api, requests };
}
describe('Bitwarden management contract', () => {
  it('round trips ACLs when renaming', async () => {
    const { api, requests } = fixture(details, {});
    const result = await manage(api, { kind: 'rename_collection', ...target, name: 'After' });
    expect(result.ok).toBe(true);
    const body = requests[1]?.body;
    expect(JSON.parse(typeof body === 'string' ? body : '{}')).toStrictEqual({
      ...details,
      name: 'After',
    });
  });
  it('rejects incomplete ACLs before PUT', async () => {
    const { api, requests } = fixture({ ...details, users: [{ id }] });
    const result = await manage(api, { kind: 'rename_collection', ...target, name: 'After' });
    expect(result.ok).toBe(false);
    expect(requests).toHaveLength(1);
  });
  it('prevents deletion when even one archived item remains', async () => {
    const empty = { object: 'list', data: [] };
    const { api, requests } = fixture(details, empty, empty, {
      object: 'list',
      data: [{ id, name: 'Test', type: 1, revisionDate: 'now' }],
    });
    const result = await manage(api, { kind: 'delete_collection', ...target });
    expect(result.ok).toBe(false);
    expect(requests.map((r) => r.method)).toStrictEqual(['GET', 'GET', 'GET', 'GET']);
  });
});
