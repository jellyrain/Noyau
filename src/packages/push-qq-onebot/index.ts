import type { ChannelAvailability, ChannelResult, PushChannel, PushMessage } from '@rain-noyau/push';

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

async function readReceipt(response: Response, token?: string): Promise<ChannelResult> {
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
    const fallback = Number.isSafeInteger(reply.retcode) ? 'OneBot 拒绝发送（返回码 ' + reply.retcode + '）' : 'OneBot 拒绝发送';
    return { status: 'failed', reason: detail && !(token && detail.includes(token)) ? detail : fallback };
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
  async function post<T>(action: string, body: object, signal: AbortSignal, read: (response: Response) => Promise<T>) {
    const headers = new Headers({ 'content-type': 'application/json' });
    if (token) headers.set('authorization', 'Bearer ' + token);
    const response = await fetch(address + '/' + action, {
      method: 'POST', headers, redirect: 'error', signal, body: JSON.stringify(body),
    });
    try {
      return await read(response);
    } finally {
      if (!response.bodyUsed) await response.body?.cancel().catch(() => {});
    }
  }

  return {
    id: 'qq-onebot',
    validateTarget(target) {
      if (!recipient(target) || Object.keys(target).length !== 1) return '请指定一个有效的 user_id 或 group_id';
    },
    async testConnection(signal): Promise<ChannelAvailability> {
      if (configError) return { available: false, reason: configError };
      try {
        const timeout = AbortSignal.timeout(timeoutMs);
        return await post<ChannelAvailability>('get_status', {}, AbortSignal.any([signal, timeout]), async response => {
          if (response.status !== 200) return { available: false, reason: 'OneBot 连接失败（HTTP ' + response.status + '）' };
          const reply = await response.json();
          if (reply?.status === 'ok' && reply.retcode === 0 && reply.data?.good === true && reply.data.online !== false) {
            return { available: true };
          }
          return { available: false, reason: 'OneBot 离线或未报告正常状态' };
        });
      } catch {
        return { available: false, reason: '未能取得 OneBot 运行状态' };
      }
    },
    availability() {
      return configError ? { available: false, reason: configError } : { available: true };
    },
    async send({ target, message }, signal): Promise<ChannelResult> {
      const to = recipient(target);
      if (!to) return { status: 'failed', reason: '请指定一个有效的 user_id 或 group_id' };
      if (configError) return { status: 'failed', reason: configError };
      const deadline = AbortSignal.timeout(timeoutMs);
      try {
        const body = { [to.field]: to.id, message, auto_escape: true };
        return await post(to.action, body, AbortSignal.any([signal, deadline]), response => readReceipt(response, token));
      } catch {
        return { status: 'unconfirmed', reason: deadline.aborted ? '等待 OneBot 回执超时' : '未能取得完整的 OneBot 回执' };
      }
    },
  };
}
