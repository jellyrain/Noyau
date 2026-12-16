import { createBinding, isOpenID } from './binding';
import type { ChannelAvailability, ChannelResult, PushChannel, PushCredential, PushMessage } from '@rain-noyau/push';

export interface QQBotOptions {
  baseUrl?: string;
  timeoutMs?: number;
  applications: readonly { appId: string; credentialRef: string }[];
}

export interface QQBotChannel extends PushChannel {
  receiveVerifiedEvent(appId: string, event: unknown): boolean;
}

function recipient(target: PushMessage['target']) {
  if (!target || typeof target !== 'object' || Object.keys(target).length !== 2 ||
      typeof target.appId !== 'string') return;
  const group = Object.hasOwn(target, 'group_openid');
  const id = group ? target.group_openid : target.openid;
  if (!isOpenID(id)) return;
  return { appId: target.appId, id, group };
}

export function createQQBotChannel({ applications, baseUrl = 'https://api.bot.qq.com', timeoutMs = 10000 }: QQBotOptions): QQBotChannel {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) {
    throw new RangeError('QQ 机器人超时须为 1 至 2147483647 毫秒');
  }
  const url = URL.canParse(baseUrl) ? new URL(baseUrl) : undefined;
  if (!url || url.href !== url.origin + '/' || (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))) {
    throw new Error('请指定 QQ 机器人 HTTPS 服务地址或本机模拟地址');
  }
  const apps = new Map<string, string>();
  for (const { appId, credentialRef } of applications) {
    if (typeof appId !== 'string' || !/^\d+$/.test(appId) || apps.has(credentialRef)) {
      throw new Error('请核对 QQ 应用标识和凭据引用');
    }
    apps.set(credentialRef, appId);
  }

  async function post(path: string, body: object, signal: AbortSignal, token?: string) {
    const headers = new Headers({ 'content-type': 'application/json' });
    if (token) headers.set('authorization', 'QQBot ' + token);
    const response = await fetch(new URL(path, url), {
      method: 'POST', headers, signal, body: JSON.stringify(body), redirect: 'error',
    });
    return { status: response.status, data: await response.json().catch(() => null) };
  }

  async function authenticate(signal: AbortSignal, credential?: PushCredential): Promise<{ token: string } | { reason: string; retryable?: boolean }> {
    const appId = credential && apps.get(credential.ref);
    if (!appId || !credential?.value) return { reason: 'QQ 机器人凭据缺失，请重新授权' };
    try {
      const { status, data } = await post('/app/getAppAccessToken', { appId, clientSecret: credential.value }, signal);
      if (status !== 200) {
        return { reason: 'QQ 机器人鉴权失败（HTTP ' + status + '）', retryable: status === 429 || status >= 500 };
      }
      const token = data?.access_token;
      if (typeof token === 'string' && /^[\x21-\x7e]+$/.test(token) && !data.code) return { token };
      return { reason: '未取得 QQ 机器人访问令牌，请核对鉴权配置' };
    } catch {
      return { reason: '未能连接 QQ 机器人鉴权服务', retryable: true };
    }
  }

  return {
    ...createBinding(apps),
    id: 'qq-bot', credentialRefs: [...apps.keys()],
    validateTarget(target, ref) {
      const to = recipient(target);
      if (!to) return '请指定 QQ 应用标识和单个私聊或群聊目标';
      if (!ref || apps.get(ref) !== to.appId) return '请核对 QQ 应用标识与允许的凭据引用';
    },
    availability(signal, credential) {
      return credential?.value && apps.has(credential.ref)
        ? { available: true }
        : { available: false, reason: 'QQ 机器人凭据缺失，请重新授权' };
    },
    async testConnection(signal, credential): Promise<ChannelAvailability> {
      const result = await authenticate(AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]), credential);
      return 'token' in result ? { available: true } : { available: false, reason: result.reason };
    },
    async send({ target, message }, signal, reminderId, credential): Promise<ChannelResult> {
      const to = recipient(target);
      if (!to || !credential || apps.get(credential.ref) !== to.appId) {
        return { status: 'failed', reason: '请核对 QQ 机器人目标与凭据引用' };
      }
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
      const auth = await authenticate(deadline, credential);
      if ('reason' in auth) return { status: 'failed', ...auth };
      const path = (to.group ? '/v2/groups/' : '/v2/users/') + to.id + '/messages';
      try {
        const { status, data } = await post(path, { msg_type: 0, content: message }, deadline, auth.token);
        if ([400, 401, 403, 404, 405, 429].includes(status)) {
          return { status: 'failed', reason: 'QQ 机器人拒绝发送（HTTP ' + status + '）' };
        }
        if (status !== 200) return { status: 'unconfirmed', reason: '未取得 QQ 机器人成功回执（HTTP ' + status + '）' };
        if (Number.isSafeInteger(data?.code) && data.code !== 0) {
          return { status: 'failed', reason: 'QQ 机器人拒绝发送（返回码 ' + data.code + '）' };
        }
        const id = data?.id;
        if (!data?.code && typeof id === 'string' && id.trim() && !id.includes(auth.token) && !id.includes(credential.value)) {
          return { status: 'accepted', receipt: id };
        }
        return { status: 'unconfirmed', reason: '未取得有效的 QQ 机器人消息编号' };
      } catch {
        return { status: 'unconfirmed', reason: '未取得完整的 QQ 机器人回执' };
      }
    },
  };
}
