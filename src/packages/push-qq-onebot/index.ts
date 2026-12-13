import type { ChannelResult, PushChannel, PushMessage } from '@rain-noyau/push';

export interface OneBotOptions {
  baseUrl: string;
  token?: string;
  timeoutMs?: number;
}

function recipient(target: PushMessage['target']) {
  if (!target || typeof target !== 'object') return;
  const privateChat = Object.hasOwn(target, 'user_id');
  if (privateChat === Object.hasOwn(target, 'group_id')) return;
  const field = privateChat ? 'user_id' : 'group_id';
  const id = target[field];
  if (!(typeof id === 'number' && Number.isSafeInteger(id) && id > 0) &&
      !(typeof id === 'string' && /^[1-9]\d*$/.test(id))) return;
  return { action: privateChat ? 'send_private_msg' : 'send_group_msg', field, id };
}

async function readReceipt(response: Response): Promise<ChannelResult> {
  const http = 'HTTP ' + response.status;
  if (response.status === 401 || response.status === 403) {
    return { status: 'failed', reason: 'OneBot 鉴权被拒绝（' + http + '）' };
  }
  if ([400, 404, 405, 406].includes(response.status)) {
    return { status: 'failed', reason: 'OneBot 拒绝了发送请求（' + http + '）' };
  }
  if (response.status !== 200) return { status: 'unconfirmed', reason: '未取得 OneBot 成功回执（' + http + '）' };
  const reply = await response.json();
  if (reply?.status === 'async' || reply?.retcode === 1) {
    return { status: 'unconfirmed', reason: 'OneBot 仅异步受理了请求' };
  }
  if (reply?.status === 'failed') {
    const detail = [reply.wording, reply.message].find(value => typeof value === 'string' && value.trim());
    return { status: 'failed', reason: detail || 'OneBot 拒绝发送（返回码 ' + reply.retcode + '）' };
  }
  const id = reply?.data?.message_id;
  if (reply?.status === 'ok' && reply.retcode === 0 &&
      (Number.isSafeInteger(id) || (typeof id === 'string' && /^-?\d+$/.test(id)))) {
    return { status: 'accepted', receipt: String(id) };
  }
  return { status: 'unconfirmed', reason: '未取得含消息编号的 OneBot 成功回执' };
}

export function createOneBotChannel({ baseUrl, token, timeoutMs = 10000 }: OneBotOptions): PushChannel {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) {
    throw new RangeError('OneBot 回执超时须为 1 至 2147483647 毫秒');
  }
  const url = URL.canParse(baseUrl) ? new URL(baseUrl) : undefined;
  let configError = '';
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || /[?#]/.test(url.href)) {
    configError = '请配置 OneBot HTTP 服务地址';
  } else if (token !== undefined && (typeof token !== 'string' || /[^\x21-\x7e]/.test(token))) {
    configError = 'OneBot token 格式无效';
  }
  const address = url?.href.replace(/\/+$/, '');
  return {
    id: 'qq-onebot',
    availability() {
      return configError ? { available: false, reason: configError } : { available: true };
    },
    async send({ target, message }, signal): Promise<ChannelResult> {
      const to = recipient(target);
      if (!to) return { status: 'failed', reason: '请指定一个有效的 user_id 或 group_id' };
      if (configError) return { status: 'failed', reason: configError };
      const headers = new Headers({ 'content-type': 'application/json' });
      if (token) headers.set('authorization', 'Bearer ' + token);
      const deadline = AbortSignal.timeout(timeoutMs);
      try {
        const response = await fetch(address + '/' + to.action, {
          method: 'POST', headers, redirect: 'error', signal: AbortSignal.any([signal, deadline]),
          body: JSON.stringify({ [to.field]: to.id, message, auto_escape: true }),
        });
        try {
          return await readReceipt(response);
        } finally {
          if (!response.bodyUsed) await response.body?.cancel().catch(() => {});
        }
      } catch {
        return { status: 'unconfirmed', reason: deadline.aborted ? '等待 OneBot 回执超时' : '未能取得完整的 OneBot 回执' };
      }
    },
  };
}
