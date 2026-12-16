import type { ChannelAvailability, ChannelResult, PushChannel } from '@rain-noyau/push';

interface DesktopNotification extends NodeJS.EventEmitter {
  show(): void;
  close(): void;
}

interface NotificationSource {
  new(options: { title: string; body: string }): DesktopNotification;
  isSupported(): boolean;
}

export interface DesktopChannel extends PushChannel {
  attach(Notification: NotificationSource, showWindow: () => void): () => void;
}

function validateTarget(target: unknown) {
  if (target !== 'local') return '桌面通知的目标只能是 local';
}

export function createDesktopChannel({ title }: { title: string }): DesktopChannel {
  if (typeof title !== 'string' || !title.trim()) throw new TypeError('请指定桌面通知标题');
  let host: { Notification: NotificationSource; showWindow(): void } | undefined;
  const active = new Set<DesktopNotification>();

  function availability(): ChannelAvailability {
    if (!host) return { available: false, reason: '请在桌面 App 中接入通知' };
    if (!host.Notification.isSupported()) return { available: false, reason: '本机不支持桌面通知' };
    return { available: true };
  }

  function dismiss(notification: DesktopNotification) {
    if (!active.delete(notification)) return;
    try { notification.close(); } catch { /* 系统可能已移除此通知。 */ }
  }

  function show(notification: DesktopNotification, signal: AbortSignal) {
    // 部分系统不会给每条通知发出关闭事件，驻留时只保留最近的通知。
    const oldest = active.size >= 100 && active.values().next().value;
    if (oldest) dismiss(oldest);
    active.add(notification);
    return new Promise<ChannelResult>(resolve => {
      const timeout = setTimeout(cancel, 3000);
      function finish(result: ChannelResult) {
        clearTimeout(timeout);
        signal.removeEventListener('abort', cancel);
        resolve(result);
      }
      function cancel() {
        finish({ status: 'unconfirmed', reason: '未收到系统显示通知的回执' });
        dismiss(notification);
      }
      function failed() {
        active.delete(notification);
        finish({ status: 'failed', reason: '系统无法显示通知，请检查通知权限和应用配置' });
      }
      signal.addEventListener('abort', cancel, { once: true });
      notification.once('failed', failed);
      notification.once('show', () => finish({ status: 'accepted', receipt: '系统已显示通知' }));
      notification.once('close', ({ reason } = {}) => {
        if (reason !== 'timedOut') active.delete(notification);
        finish({ status: 'unconfirmed', reason: '收到显示回执之前通知已关闭' });
      });
      notification.once('click', () => {
        if (active.delete(notification)) host?.showWindow();
      });
      try { notification.show(); } catch { failed(); }
    });
  }

  return {
    id: 'desktop',
    immediateOnly: true,
    validateTarget,
    availability,
    testConnection: availability,
    attach(Notification, showWindow) {
      if (host) throw new Error('此通知渠道已绑定桌面 App');
      const binding = { Notification, showWindow };
      host = binding;
      return () => {
        if (host !== binding) return;
        host = undefined;
        for (const notification of active) dismiss(notification);
      };
    },
    send({ target, message }, signal) {
      const reason = validateTarget(target);
      if (reason || !host || signal.aborted) return { status: 'failed', reason: reason || '桌面通知不可用' };
      try {
        return show(new host.Notification({ title, body: message }), signal);
      } catch {
        return { status: 'failed', reason: '无法创建桌面通知' };
      }
    },
  };
}
