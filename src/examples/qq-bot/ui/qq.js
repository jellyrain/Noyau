const select = id => document.getElementById(id);
const form = document.querySelector('fieldset');
const official = () => select('channel').value === 'qq-bot';

async function call(operation, input = null) {
  const response = await fetch('/api/modules/push/' + operation, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()).data;
}

function target() {
  const id = select('target').value.trim();
  if (!official()) return { group_id: id };
  return { appId: select('appId').value.trim(), [select('kind').value]: id };
}

function describe(to) {
  if (to.group_id) return '群号 ' + to.group_id;
  return to.appId + (to.openid ? ' · 私聊 ' + to.openid : ' · 群聊 ' + to.group_openid);
}

function clearBinding() {
  select('binding').hidden = true;
  select('code').textContent = '';
  select('confirm').disabled = true;
}

async function refresh() {
  clearBinding();
  const rows = await call('channels');
  const saved = rows.find(row => row.channel === select('channel').value);
  const to = saved.target;
  const state = saved.enabled ? '已启用' : '已停用';
  select('state').textContent = to ? state + ' · ' + describe(to) + (saved.credentialRef ? ' · ' + saved.credentialRef : '') : '尚未配置';
  if (saved.enabled && !saved.availability.available) select('state').textContent += ' · ' + saved.availability.reason;
  select('official').hidden = !official();
  select('label').textContent = official() ? 'OpenID' : '群号';
  select('target').placeholder = official() ? '例如 Alice 或 Team_A' : '例如 123456';
  select('target').value = to?.openid ?? to?.group_openid ?? to?.group_id ?? '';
  if (official() && to) {
    select('appId').value = to.appId;
    select('ref').value = saved.credentialRef;
    select('kind').value = to.openid ? 'openid' : 'group_openid';
  }
}

const states = {
  accepted: '已接受', failed: '发送失败', unconfirmed: '发送结果待确认',
  pending: '待发送', skipped: '已跳过', unavailable: '渠道不可用',
};
function describeRecord({ target, result }) {
  return [describe(target), states[result.status], result.receipt ?? result.reason].join(' · ');
}

async function act(id) {
  const channel = select('channel').value;
  if (id === 'bind') {
    const kind = select('kind').value === 'openid' ? 'private' : 'group';
    const binding = {
      action: 'start', kind, appId: select('appId').value.trim(), credentialRef: select('ref').value.trim(),
    };
    const { code, expiresAt } = await call('configure', { channel, binding });
    clearBinding();
    select('code').textContent = code;
    select('chat').textContent = kind === 'private' ? '私聊' : '群聊';
    select('expiry').textContent = new Date(expiresAt).toLocaleTimeString();
    select('binding').hidden = false;
    return '模拟发送后，请点击「核对目标」。';
  }
  if (id === 'check' || id === 'confirm') {
    const binding = { action: id, code: select('code').textContent };
    const { target } = await call('configure', { channel, binding });
    if (id === 'check') {
      select('confirm').disabled = !target;
      return target ? '请确认接收目标为 ' + describe(target) : '暂未收到匹配的绑定码';
    }
    await refresh();
    return '已绑定 ' + describe(target);
  }
  if (id === 'save') {
    const config = { channel, target: target() };
    if (official()) config.credentialRef = select('ref').value.trim();
    await call('configure', config);
    await refresh();
    return '配置已保存';
  }
  if (id === 'enable' || id === 'disable') {
    await call('setEnabled', { channel, enabled: id === 'enable' });
    await refresh();
    return id === 'enable' ? '已启用' : '已停用';
  }
  if (id === 'probe') {
    const result = await call('testConnection', { channel });
    return result.available ? '连接正常' : result.reason;
  }
  if (id === 'send') return describeRecord(await call('testSend', { channel, message: select('message').value }));
  if (id === 'history') {
    const rows = await call('list', { channel, target: target() });
    return rows.map(describeRecord).join('\n') || '尚无发送记录';
  }
  await refresh();
  return '';
}

async function run(id) {
  form.disabled = true;
  try { select('result').textContent = await act(id); }
  catch (error) { select('result').textContent = error.message; }
  finally { form.disabled = false; }
}
for (const id of ['kind', 'appId', 'ref']) select(id).oninput = clearBinding;
select('channel').onchange = () => run();
for (const button of form.querySelectorAll('button')) button.onclick = () => run(button.id);
await run();
