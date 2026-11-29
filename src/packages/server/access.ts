import { randomBytes, randomInt } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface AccessSettings {
  lan: boolean;
  requireKey: boolean;
}

export function createAccess(server: Server) {
  let settings: AccessSettings = { lan: false, requireKey: true };
  const keys = new Map<string, number>();
  const worker = BigInt(randomInt(1024));
  let lastId = 0n;
  const browserToken = randomBytes(32).toString('base64url');
  const browserGrants = new Set<string>();
  let pending = Promise.resolve();
  let stopping = false;

  async function listen(port: number, lan: boolean) {
    server.listen({ port, host: lan ? undefined : '127.0.0.1' });
    await once(server, 'listening');
  }

  function configure(lan: boolean, requireKey?: boolean) {
    const update = pending.then(async () => {
      if (stopping) throw new Error('Server 正在停服');
      if (settings.lan !== lan) {
        const { port } = server.address() as AddressInfo;
        // close 同步停止接收新连接。等待连接排空会卡住发起切换的本机请求。
        server.close();
        try {
          await listen(port, lan);
        } catch (error) {
          await listen(port, settings.lan);
          throw error;
        }
      }
      settings = { lan, requireKey: requireKey ?? settings.requireKey };
      if (!lan || !settings.requireKey) keys.clear();
      return settings;
    });
    pending = update.then(() => {}, () => {});
    return update;
  }

  function issueKey() {
    if (!settings.lan || !settings.requireKey) return;
    const now = performance.now();
    for (const [key, expires] of keys) {
      if (expires <= now) keys.delete(key);
    }
    const firstId = (BigInt(Date.now() - Date.UTC(2020, 0, 1)) << 22n) | (worker << 12n);
    lastId = firstId > lastId ? firstId : lastId + 1n;
    // 雪花编号标识签发顺序，随机后缀让持有旧 key 的访客也无法推算新凭据。
    const secret = BigInt('0x' + randomBytes(12).toString('hex'));
    const key = ((lastId << 96n) | secret).toString();
    keys.set(key, now + 5 * 60_000);
    return key;
  }

  function persistentCookie(credential: string) {
    return credential + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000';
  }

  function browserCredential(port: number) {
    return 'noyau-visitor-' + port + '=' + browserToken;
  }

  return {
    get settings() { return settings; },
    configure,
    issueKey,
    verify(port: number, key: unknown, grant: unknown) {
      if (!settings.lan || !settings.requireKey) return;
      let browserGrant: string;
      if (typeof grant === 'string' && browserGrants.has(grant)) {
        browserGrant = grant;
      } else if (typeof key === 'string' && (keys.get(key) ?? 0) > performance.now()) {
        browserGrant = randomBytes(32).toString('base64url');
        browserGrants.add(browserGrant);
      } else {
        return;
      }
      return { browserGrant, cookie: persistentCookie(browserCredential(port)) };
    },
    renewBrowser(port: number, cookie = '') {
      const credential = browserCredential(port);
      if (settings.lan && cookie.split(/;\s*/).includes(credential)) return persistentCookie(credential);
    },
    stop() { stopping = true; return pending; },
  };
}
