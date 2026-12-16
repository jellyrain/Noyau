import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { InvalidDraft } from '@rain-noyau/extension-contract';

export interface LocalVault {
  directory: string;
  key(): Uint8Array | Promise<Uint8Array>;
}

function openVault(db: DatabaseSync, key: Buffer, file: string) {
  db.exec('CREATE TABLE IF NOT EXISTS credentials (ref TEXT PRIMARY KEY, nonce BLOB, ciphertext BLOB, tag BLOB)');
  function seal(ref: string, value: string) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(Buffer.from(ref));
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return { ref, nonce, ciphertext, tag: cipher.getAuthTag() };
  }
  return {
    file, seal,
    verifyKey() {
      const existing = db.prepare('SELECT ref FROM credentials LIMIT 1').get();
      if (existing) this.get(existing.ref as string);
    },
    get(ref: string) {
      const row = db.prepare('SELECT nonce, ciphertext, tag FROM credentials WHERE ref = ?').get(ref);
      if (!row) return;
      const { nonce, ciphertext, tag } = row as Record<string, Uint8Array>;
      const cipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
      cipher.setAAD(Buffer.from(ref));
      cipher.setAuthTag(tag);
      return Buffer.concat([cipher.update(ciphertext), cipher.final()]).toString();
    },
    remove(ref: string) {
      db.prepare('DELETE FROM credentials WHERE ref = ?').run(ref);
    },
    set(ref: string, value: string) {
      const { nonce, ciphertext, tag } = seal(ref, value);
      db.prepare('INSERT OR REPLACE INTO credentials (ref, nonce, ciphertext, tag) VALUES (?, ?, ?, ?)')
        .run(ref, nonce, ciphertext, tag);
    },
  };
}

export async function withVault<T>(local: LocalVault | undefined, run: (vault: ReturnType<typeof openVault>) => T) {
  let key: Buffer | undefined;
  try {
    if (!local) throw new Error();
    const supplied = await local.key();
    if (!(supplied instanceof Uint8Array) || supplied.byteLength !== 32) throw new Error();
    key = Buffer.from(supplied);
    mkdirSync(local.directory, { recursive: true, mode: 0o700 });
    const file = join(local.directory, 'credentials.sqlite');
    const db = new DatabaseSync(file);
    try {
      return run(openVault(db, key, file));
    } finally {
      db.close();
    }
  } catch {
    throw new InvalidDraft('本机凭据库不可用，请重新授权');
  } finally {
    key?.fill(0);
  }
}
