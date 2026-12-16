import { defineModel, InvalidDraft, type ProductModule } from '@rain-noyau/extension-contract';
import { withVault, type LocalVault } from './vault';

const References = defineModel('credential', { ref: '' }, { unique: [['ref']] });

export interface CredentialsOptions {
  local?: LocalVault;
  exportable?: readonly string[];
  external?(ref: string): string | undefined | Promise<string | undefined>;
}

export type CredentialResult =
  | { available: true; source: 'local' | 'external'; value: string }
  | { available: false; reason: string };

export type CredentialStatus = { ref: string; exportable: boolean } & (
  | { available: true; source: 'local' | 'external' }
  | { available: false; reason: string }
);

export interface CredentialsModule extends ProductModule {
  resolve(ref: string): Promise<CredentialResult>;
  status(ref: string): Promise<CredentialStatus>;
}

function reference(input: unknown) {
  if (!input || typeof input !== 'object' || !('ref' in input) || typeof input.ref !== 'string' ||
      !input.ref.trim() || /[\p{Surrogate}\u0000]/u.test(input.ref)) throw new InvalidDraft('请指定有效的凭据引用');
  return input.ref;
}

function credentialValue(input: unknown) {
  if (!input || typeof input !== 'object' || !('value' in input) || typeof input.value !== 'string' ||
      !input.value.trim() || /\p{Surrogate}/u.test(input.value)) throw new InvalidDraft('请提供有效的凭据');
  return input.value;
}

function credentialEntries(input: unknown) {
  if (!Array.isArray(input) || !input.length) throw new InvalidDraft('导出包中的凭据无效');
  const entries = new Map<string, string>();
  for (const item of input) {
    const ref = reference(item);
    if (entries.has(ref)) throw new InvalidDraft('导出包包含重复的凭据引用');
    entries.set(ref, credentialValue(item));
  }
  return entries;
}

export function createCredentialsModule({ local, external, exportable }: CredentialsOptions): CredentialsModule {
  const permitted = new Set(exportable);

  async function resolve(ref: string): Promise<CredentialResult> {
    reference({ ref });
    let reason = '凭据缺失，请重新授权';
    if (local) {
      try {
        const value = await withVault(local, vault => vault.get(ref));
        if (value !== undefined) return { available: true, source: 'local', value };
      } catch {
        reason = '本机凭据库不可用，请重新授权';
      }
    }
    if (external) {
      try {
        const value = await external(ref);
        if (typeof value === 'string' && value.trim()) return { available: true, source: 'external', value };
      } catch {
        reason = '外部凭据来源不可用，请重新授权';
      }
    }
    return { available: false, reason };
  }

  async function status(ref: string): Promise<CredentialStatus> {
    const result = await resolve(ref);
    if (!result.available) return { ref, ...result, exportable: false };
    return { ref, available: true, source: result.source, exportable: result.source === 'local' && permitted.has(ref) };
  }

  return {
    id: 'credentials',
    models: [References],
    management: ['set', 'remove', 'status', 'list'],
    resolve,
    status,
    previewRestore({ fields }) {
      return { credentialRef: reference(fields) };
    },
    async exportCredentials(refs, use) {
      const registered = use(References);
      for (const ref of refs) {
        reference({ ref });
        if (!permitted.has(ref) || !registered.count({ ref })) throw new InvalidDraft('所选凭据不可迁移');
      }
      const values = await withVault(local, vault => refs.map(ref => vault.get(ref)));
      return refs.map((ref, index) => {
        const value = values[index];
        if (value === undefined) throw new InvalidDraft('所选凭据不可迁移');
        return { ref, value };
      });
    },
    previewCredentials(input) {
      return [...credentialEntries(input).keys()];
    },
    async prepareCredentials(input, use) {
      const entries = credentialEntries(input);
      for (const ref of entries.keys()) use(References).insertIgnore(['ref'], { ref });
      return withVault(local, vault => {
        vault.verifyKey();
        const sealed = Array.from(entries, ([ref, value]) => {
          vault.get(ref);
          return vault.seal(ref, value);
        });
        return { file: vault.file, entries: sealed };
      });
    },
    operations: {
      async set(input, use) {
        const ref = reference(input);
        const value = credentialValue(input);
        use(References).insertIgnore(['ref'], { ref });
        await withVault(local, vault => vault.set(ref, value));
        return { ref, available: true, source: 'local', exportable: permitted.has(ref) };
      },
      async remove(input) {
        const ref = reference(input);
        await withVault(local, vault => vault.remove(ref));
        return status(ref);
      },
    },
    actions: {
      status(input) {
        return status(reference(input));
      },
      async list(_, { transaction }) {
        const rows = await transaction(use => use(References).get({}));
        return Promise.all(rows.map(row => status(row.ref)));
      },
    },
  };
}
