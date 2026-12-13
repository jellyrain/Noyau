import { listPushRecords, sendPush } from '@rain-noyau/push/client';

function outcome(result) {
  const statuses = { failed: '发送失败', unconfirmed: '结果待确认', unavailable: '渠道不可用' };
  return result.status === 'accepted'
    ? '渠道已接受 · message_id=' + result.receipt
    : statuses[result.status] + ' · ' + result.reason;
}

export async function sendExportReminders(targets, count) {
  const host = location.protocol === 'noyau:' ? '桌面 App' : '独立 Server';
  const time = new Date().toISOString();
  const sent = [];
  for (const target of targets) {
    const name = 'user_id' in target ? '好友 ' + target.user_id : '群 ' + target.group_id;
    const message = host + ' 已导出 ' + count + ' 条记录 · ' + name + ' · ' + time;
    try {
      const { id, result } = await sendPush({ channel: 'qq-onebot', target, message });
      sent.push({ id, text: message + ' · ' + outcome(result) });
    } catch {
      sent.push({ id: message, text: message + ' · 未取得发送记录，请重新打开页面核对' });
    }
  }
  return sent;
}

export async function readReminders() {
  const records = await listPushRecords();
  return records.filter(record => record.channel === 'qq-onebot').map(({ id, target, result }) => ({
    id, text: JSON.stringify(target) + ' · ' + outcome(result),
  }));
}
