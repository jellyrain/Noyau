const channel = 'desktop';
const target = 'local';
const form = document.querySelector('fieldset');
const select = id => document.getElementById(id);
const states = {
  accepted: '已接受', failed: '发送失败', unavailable: '本端不可用',
  unconfirmed: '发送结果待确认', skipped: '已跳过', pending: '待发送',
};

async function call(operation, input = null) {
  const response = await fetch('/api/modules/push/' + operation, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()).data;
}

function describe({ id, result }) {
  return states[result.status] + ' · ' + (result.receipt ?? result.reason) + '\n' + id;
}

function status({ available, reason }) {
  return available ? '本端可用' : reason;
}

async function act(id) {
  if (id === 'enable') await call('configure', { channel, target });
  if (id === 'enable' || id === 'disable') {
    await call('setEnabled', { channel, enabled: id === 'enable' });
  }
  if (id === 'probe') return status(await call('testConnection', { channel }));
  if (id === 'history') {
    const rows = await call('list', { channel, target });
    return rows.map(describe).join('\n\n') || '尚无发送记录';
  }
  if (id === 'send' || id === 'hide') {
    if (id === 'hide') window.noyauWindow.close();
    return describe(await call('send', { channel, target, message: select('message').value }));
  }
  return '';
}

async function run(id) {
  form.disabled = true;
  try {
    select('result').textContent = await act(id);
    const saved = (await call('channels')).find(row => row.channel === channel);
    select('state').textContent = saved.enabled ? '已启用 · ' + status(saved.availability) : '已停用';
    select('enable').disabled = saved.enabled;
    select('disable').disabled = !saved.enabled;
    select('send').disabled = select('hide').disabled = !saved.target;
  } catch (error) {
    select('result').textContent = error.message;
  } finally { form.disabled = false; }
}

select('hide').hidden = !window.noyauWindow;
for (const button of form.querySelectorAll('button')) button.onclick = () => run(button.id);
await run();
