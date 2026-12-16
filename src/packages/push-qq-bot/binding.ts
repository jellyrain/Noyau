import { randomBytes } from 'node:crypto';
import type { PushMessage, TargetBindingResult } from '@rain-noyau/push';

type Pending = {
  appId: string;
  credentialRef: string;
  kind: 'private' | 'group';
  code: string;
  issuedAt: number;
  expiresAt: number;
  target?: PushMessage['target'];
};

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function isOpenID(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value);
}

export function createBinding(apps: ReadonlyMap<string, string>) {
  let pending: Pending | undefined;

  function active(now: number) {
    if (pending && (now < pending.issuedAt || now >= pending.expiresAt)) pending = undefined;
    return pending;
  }

  function bindTarget(input: unknown): TargetBindingResult {
    if (!object(input)) return { reason: '请指定绑定操作' };
    if (input.action === 'start') {
      const { appId, credentialRef, kind } = input;
      if (Object.keys(input).length !== 4 || (kind !== 'private' && kind !== 'group') || typeof appId !== 'string' ||
          typeof credentialRef !== 'string' || apps.get(credentialRef) !== appId) {
        return { reason: '请核对 QQ 应用、凭据引用和会话类型' };
      }
      const code = randomBytes(6).toString('hex').toUpperCase();
      const issuedAt = Date.now();
      const expiresAt = issuedAt + 5 * 60_000;
      pending = { appId, credentialRef, kind, code, issuedAt, expiresAt };
      return { preview: { code, expiresAt } };
    }
    if (Object.keys(input).length !== 2 || (input.action !== 'check' && input.action !== 'confirm')) {
      return { reason: '无效的绑定操作' };
    }
    const binding = active(Date.now());
    if (!binding || binding.code !== input.code) return { reason: '绑定码无效或已过期，请重新获取' };
    const { target, credentialRef } = binding;
    if (input.action === 'check') return { preview: target ? { target } : {} };
    if (!target) return { reason: '请先发送绑定码并核对目标' };
    pending = undefined;
    return { target, credentialRef };
  }

  function receiveVerifiedEvent(appId: string, event: unknown) {
    const now = Date.now();
    const binding = active(now);
    if (!binding || binding.target || binding.appId !== appId || !object(event) || event.op !== 0 || !object(event.d)) return false;
    const { content, author, group_openid, timestamp } = event.d;
    if (typeof content !== 'string' || content.trim() !== binding.code || typeof timestamp !== 'string') return false;
    const sent = Date.parse(timestamp);
    if (!Number.isFinite(sent) || sent < Math.floor(binding.issuedAt / 1000) * 1000 || sent > now) return false;
    if (binding.kind === 'group') {
      if (event.t !== 'GROUP_AT_MESSAGE_CREATE' || !isOpenID(group_openid)) return false;
      binding.target = { appId, group_openid };
    } else {
      if (event.t !== 'C2C_MESSAGE_CREATE' || !object(author) || !isOpenID(author.user_openid)) return false;
      binding.target = { appId, openid: author.user_openid };
    }
    return true;
  }

  return { bindTarget, receiveVerifiedEvent };
}
