import { describe, expect, it, vi } from 'vitest';

import { InMemoryVaultClient } from '../../test-support/in-memory-vault-client.ts';
import { failureCode, runOk } from '../../test-support/run-tool.ts';

import { ALL_TOOLS } from './index.ts';

import type { ToolName } from '../scopes.ts';

const tool = (name: ToolName) => {
  const t = ALL_TOOLS.find((x) => x.name === name);
  if (!t) throw new Error(name);
  return t;
};
const settings = { writeOrganizations: ['org-acme'] };
describe('management boundaries', () => {
  it.each(['update_item', 'trash_item', 'archive_item', 'restore_item'] as const)(
    'denies %s outside the allowlist',
    async (name) => {
      const v = new InMemoryVaultClient();
      expect(await failureCode(tool(name), v, { item_id: 'item-login' })).toBe('policy_denied');
    },
  );
  it('checks exact name before removing a folder', async () => {
    const v = new InMemoryVaultClient();
    expect(
      await failureCode(tool('delete_folder'), v, {
        folder_id: 'folder-work',
        confirm_name: 'work',
      }),
    ).toBe('policy_denied');
  });
  it('rejects stale sharing changes and foreign assignments', async () => {
    const v = new InMemoryVaultClient();
    const spy = vi.spyOn(v, 'manage');
    for (const [a, b] of [
      ['stale', 'collection-infra'],
      ['collection-infra', 'foreign'],
    ]) {
      expect(
        await failureCode(
          tool('set_item_collections'),
          v,
          {
            item_id: 'item-login',
            expected_collection_ids: [a],
            collection_ids: [b],
            confirm_sharing_change: true,
          },
          settings,
        ),
      ).toBe('policy_denied');
    }
    expect(spy).not.toHaveBeenCalled();
  });
  it('refuses the last visible collection or a new unapproved organisation', async () => {
    const v = new InMemoryVaultClient();
    expect(
      await failureCode(
        tool('delete_collection'),
        v,
        {
          collection_id: 'collection-infra',
          confirm_name: 'Infrastructure',
          confirmed_empty: true,
        },
        settings,
      ),
    ).toBe('policy_denied');
    expect(
      await failureCode(
        tool('create_collection'),
        v,
        { organization_id: 'other', name: 'Private' },
        settings,
      ),
    ).toBe('policy_denied');
  });
  it('filters views and restores an archived item', async () => {
    const v = new InMemoryVaultClient();
    const size = async (view: string) => {
      const page = await runOk(tool('browse_items'), v, { view });
      return page['total'];
    };
    expect(await size('favorites')).toBe(1);
    expect(await size('trash')).toBe(1);
    const id = { item_id: 'item-card' };
    await runOk(tool('archive_item'), v, id);
    expect(await size('archive')).toBe(1);
    await runOk(tool('restore_item'), v, id);
    expect(await size('archive')).toBe(0);
  });
});
