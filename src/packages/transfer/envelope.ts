import { createCipheriv, createDecipheriv, randomBytes, scrypt, type Hash } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import { InvalidDraft } from '@rain-noyau/extension-contract';

const magic = Buffer.from('Noyau-GCM1\n');
const saltSize = 16;
const ivSize = 12;
const tagSize = 16;

function deriveKey(passphrase: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(passphrase, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 },
      (error, key) => error ? reject(error) : resolve(key));
  });
}

export async function writePackage(file: FileHandle, lines: Iterable<string>, passphrase?: string) {
  if (!passphrase) {
    for (const line of lines) await file.writeFile(line);
    return;
  }
  const salt = randomBytes(saltSize);
  const iv = randomBytes(ivSize);
  const key = await deriveKey(passphrase, salt);
  try {
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    await file.writeFile(Buffer.concat([magic, salt, iv]));
    for (const line of lines) await file.writeFile(cipher.update(line, 'utf8'));
    await file.writeFile(Buffer.concat([cipher.final(), cipher.getAuthTag()]));
  } finally {
    key.fill(0);
  }
}

async function* chunks(file: FileHandle, start: number, end: number) {
  const buffer = Buffer.allocUnsafe(64 * 1024);
  while (start < end) {
    const { bytesRead } = await file.read(buffer, 0, Math.min(end - start, buffer.length), start);
    if (!bytesRead) throw new InvalidDraft('导出包不完整');
    start += bytesRead;
    yield buffer.subarray(0, bytesRead);
  }
}

async function* contents(file: FileHandle, passphrase: string | undefined, authenticated: () => void, fingerprint: Hash) {
  const size = (await file.stat()).size;
  const header = Buffer.alloc(magic.length + saltSize + ivSize);
  const { bytesRead } = await file.read(header, 0, header.length, 0);
  if (!header.subarray(0, magic.length).equals(magic)) {
    for await (const chunk of chunks(file, 0, size)) {
      fingerprint.update(chunk);
      yield chunk;
    }
    return;
  }
  if (!passphrase) throw new InvalidDraft('请输入导出包口令');
  if (bytesRead !== header.length || size < header.length + tagSize) throw new InvalidDraft('加密导出包不完整');
  const tag = Buffer.alloc(tagSize);
  const end = size - tagSize;
  if ((await file.read(tag, 0, tagSize, end)).bytesRead !== tagSize) throw new InvalidDraft('加密导出包不完整');
  const salt = header.subarray(magic.length, magic.length + saltSize);
  const iv = header.subarray(magic.length + saltSize);
  const key = await deriveKey(passphrase, salt);
  async function* decrypt(hash?: Hash) {
    hash?.update(header);
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: tagSize });
    decipher.setAuthTag(tag);
    for await (const chunk of chunks(file, header.length, end)) {
      hash?.update(chunk);
      yield decipher.update(chunk);
    }
    hash?.update(tag);
    try { decipher.final(); }
    catch { throw new InvalidDraft('口令错误或导出包已损坏'); }
  }
  try {
    // 先认证整包，再把解密内容交给记录解析器。两次读取共用文件句柄，并分别检查认证标签。
    for await (const _ of decrypt()) {}
    authenticated();
    yield* decrypt(fingerprint);
  } finally {
    key.fill(0);
  }
}

export async function* packageLines(file: FileHandle, passphrase: string | undefined, authenticated: () => void, fingerprint: Hash) {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  function decode(chunk?: Buffer) {
    try { return decoder.decode(chunk, { stream: chunk !== undefined }); }
    catch { throw new InvalidDraft('导出包的 UTF-8 编码损坏'); }
  }
  let pending = '';
  for await (const chunk of contents(file, passphrase, authenticated, fingerprint)) {
    const lines = decode(chunk).split('\n');
    if (lines.length === 1) { pending += lines[0]; continue; }
    yield pending + lines[0];
    for (let i = 1; i < lines.length - 1; i++) yield lines[i];
    pending = lines[lines.length - 1];
  }
  pending += decode();
  if (pending.length) yield pending;
}
