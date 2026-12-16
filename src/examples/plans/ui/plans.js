const form = document.querySelector('form');
const submit = form.querySelector('button');
const cancel = form.querySelector('[type=reset]');
const message = document.querySelector('output');
const list = document.querySelector('ul');
const manual = document.querySelector('#manual');
const { kind, time, timeZone, startAt, seconds, catchUp, scope } = form.elements;
for (const option of manual.options) scope.append(option.cloneNode(true));
const weekdays = document.querySelector('#weekdays');
let editing;

function showFields() {
  const weekly = kind.value === 'weekly';
  const interval = kind.value === 'interval';
  weekdays.hidden = weekdays.disabled = !weekly;
  document.querySelector('#time-label').textContent = weekly ? '每周时刻' : '每日时刻';
  for (const input of [time, timeZone]) input.parentElement.hidden = input.disabled = interval;
  for (const input of [startAt, seconds]) input.parentElement.hidden = input.disabled = !interval;
  if (interval && !startAt.value) startAt.value = new Date().toISOString().slice(0, 16);
}

kind.onchange = showFields;

async function call(operation, input = null, module = 'tasks') {
  const response = await fetch('/api/modules/' + module + '/' + operation, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()).data;
}

function format(at, timeZone) {
  return new Date(at).toLocaleString('zh-CN', {
    timeZone, dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
  });
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function button(text, action) {
  const node = element('button', text);
  node.onclick = action;
  return node;
}

function utc(at) {
  return new Date(at).toISOString().replace('T', ' ').replace(/(\.000)?Z$/, ' UTC');
}

function describe(plan) {
  if (plan.kind === 'interval') return '每 ' + plan.intervalMs / 1000 + ' 秒 · 起点 ' + utc(plan.startAt);
  const days = plan.kind === 'daily' ? '每天' : '每' + plan.weekdays.map(day => '周' + '一二三四五六日'[day - 1]).join('、');
  return days + ' ' + plan.time + ' · ' + plan.timeZone;
}

function row(plan) {
  const { id, enabled, nextAt } = plan;
  const item = document.createElement('li');
  const info = document.createElement('div');
  info.append(element('strong', describe(plan) + ' '),
    element('span', enabled ? '已启用' : '已暂停'),
    element('p', [...scope.options].find(option => option.value === (plan.input ?? ''))?.textContent),
    element('p', plan.catchUp === 'skip' ? '错过时跳过' : '错过时补最近一次'));
  if (enabled) {
    const next = plan.kind === 'interval' ? utc(nextAt) : format(nextAt, plan.timeZone);
    info.append(element('p', '下次执行 ' + next));
  }
  if (plan.lastRunId) info.append(element('p', '上次触发 ' + plan.lastRunId));
  const edit = button('修改', () => {
    editing = id;
    scope.value = plan.input ?? '';
    kind.value = plan.kind;
    catchUp.value = plan.catchUp;
    if (plan.kind === 'interval') {
      startAt.value = new Date(plan.startAt).toISOString().slice(0, -1);
      seconds.value = plan.intervalMs / 1000;
    } else {
      time.value = plan.time;
      timeZone.value = plan.timeZone;
    }
    for (const box of weekdays.elements) box.checked = plan.weekdays?.includes(Number(box.value)) ?? false;
    showFields();
    submit.textContent = '保存修改';
    cancel.hidden = false;
    kind.focus();
  });
  item.append(info, edit,
    button(enabled ? '暂停' : '启用', () => change(enabled ? 'pausePlan' : 'enablePlan', { id })),
    button('删除', () => change('deletePlan', { id })));
  return item;
}

const taskStates = { pending: '等待中', running: '检查中', completed: '已完成', skipped: '已跳过', unconfirmed: '结果待确认' };
const pushStates = {
  pending: '待发送', accepted: '已接受', failed: '未接受', unavailable: '渠道不可用',
  unconfirmed: '发送结果待确认', skipped: '已跳过',
};

function showRows(selector, rows, empty) {
  const body = document.querySelector(selector);
  const headings = body.closest('table').rows[0].cells;
  if (!rows.length) {
    const tr = document.createElement('tr');
    const td = element('td', empty);
    td.colSpan = headings.length;
    tr.append(td);
    body.replaceChildren(tr);
    return;
  }
  body.replaceChildren(...rows.map(values => {
    const tr = document.createElement('tr');
    for (const [index, value] of values.entries()) {
      const td = document.createElement('td');
      td.dataset.label = headings[index].textContent;
      td.append(value);
      tr.append(td);
    }
    return tr;
  }));
}

function delivery({ result, target, dedupKey, id }) {
  const state = element('span', pushStates[result.status]);
  state.className = ['failed', 'unavailable', 'unconfirmed'].includes(result.status) ? 'state warning' : 'state';
  const outcome = document.createElement('div');
  outcome.append(state, element('p', result.receipt ?? result.reason ?? ''));
  return [dedupKey?.replace('/', ' ') ?? '即时发送', target, outcome, id];
}

function progressCard(track, progress) {
  const current = progress.find(row => row.track === track);
  const card = document.createElement('div');
  card.append(element('p', track + ' · 上次检查'), element('strong', current ? '版本 ' + current.version : '尚未检查'));
  if (current) {
    const id = element('small', current.runId);
    id.className = 'ref';
    card.append(id);
  }
  return card;
}

let previous, previousHistory;
async function refresh() {
  const plans = await call('listPlans');
  const current = JSON.stringify(plans);
  if (previous !== current) {
    list.replaceChildren(...plans.map(row));
    document.querySelector('#empty').hidden = plans.length > 0;
    previous = current;
  }
  const history = await Promise.all([
    call('list', null, 'checks'), call('list'), call('updates', null, 'checks'), call('list', null, 'push'),
  ]);
  const snapshot = JSON.stringify(history);
  if (snapshot === previousHistory) return;
  previousHistory = snapshot;
  const [checks, tasks, { progress, events, backup }, deliveries] = history;
  tools.hidden = !backup;
  document.querySelector('#progress').replaceChildren(...['正式版', '预览版'].map(track => progressCard(track, progress)));
  const checkedAt = new Map(checks.map(row => [row.runId, format(row.checkedAt)]));
  const statuses = new Map(tasks.map(row => [row.id, taskStates[row.status]]));
  showRows('#events', events.map(row => [
    row.track + ' ' + row.version, checkedAt.get(row.runId) ?? '—', row.runId,
  ]), '尚未发现新版本');
  showRows('#deliveries', deliveries.map(delivery), '尚无提醒');
  const pending = tasks.filter(task => !checkedAt.has(task.id)).map(task => ['—', '—', statuses.get(task.id), task.id]);
  showRows('#checks', pending.concat(checks.map(row => [
    checkedAt.get(row.runId), row.result, statuses.get(row.runId) ?? '—', row.runId,
  ])), '尚无检查记录');
}

async function change(operation, input) {
  try {
    const result = await call(operation, input);
    message.textContent = operation === 'run' ? '已受理 ' + result : '计划已保存';
    if (operation === 'updatePlan' || (operation === 'deletePlan' && input.id === editing)) form.reset();
    await refresh();
  } catch (error) { message.textContent = error.message; }
}

form.onreset = () => {
  editing = undefined;
  submit.textContent = '新建计划';
  cancel.hidden = true;
  queueMicrotask(showFields);
};
form.onsubmit = event => {
  event.preventDefault();
  const schedule = { kind: kind.value, catchUp: catchUp.value, input: scope.value || null };
  if (kind.value === 'interval') {
    schedule.startAt = Date.parse(startAt.value + 'Z');
    schedule.intervalMs = Math.round(seconds.valueAsNumber * 1000);
  } else {
    schedule.time = time.value;
    schedule.timeZone = timeZone.value;
    if (kind.value === 'weekly') {
      schedule.weekdays = new FormData(form).getAll('weekday').map(Number);
      if (!schedule.weekdays.length) {
        message.textContent = '请至少选择一天';
        return;
      }
    }
  }
  if (editing) change('updatePlan', { ...schedule, id: editing });
  else change('createPlan', { ...schedule, name: '检查更新' });
};
document.querySelector('#run').onclick = () => change('run', { name: '检查更新', input: manual.value });

const tools = document.querySelector('#backup');
const status = tools.querySelector('output');
const review = document.querySelector('#review');
const passphrase = document.querySelector('#passphrase');
let preview;

function showImpact({ incoming, removed, skipped, rescheduledPlans, credentials, encrypted }) {
  function describeRows(data) {
    const models = Object.entries(data.models).map(([name, count]) => name + ' × ' + count);
    return data.records + ' 条记录、' + data.attachments + ' 份附件。' + models.join('，');
  }
  const names = ids => ids.length ? ids.join('、') : '无';
  document.querySelector('#impact').replaceChildren(
    element('p', '将恢复 ' + describeRows(incoming)),
    element('p', '将移除 ' + describeRows(removed)),
    element('p', '一并移除的文件或目录　' + names(removed.files)),
    element('p', '随包迁移的凭据　' + names(credentials.included) + '。仅含引用　' + names(credentials.referencesOnly)),
    element('p', '从下次开始的计划　' + names(rescheduledPlans)),
    element('p', '不会重跑的任务　' + names(skipped.tasks)),
    element('p', '不会重发的提醒　' + names(skipped.messages)),
  );
  status.textContent = (encrypted ? '加密包' : '明文包') + ' · 请核对以下内容';
}

tools.addEventListener('click', async event => {
  const operation = event.target.dataset.operation;
  if (!operation) return;
  const input = passphrase.value ? { passphrase: passphrase.value } : {};
  if (preview) input.token = preview.token;
  preview = undefined;
  const controls = tools.querySelectorAll('button, input');
  for (const control of controls) control.disabled = true;
  status.textContent = operation === 'import' ? '正在等待写入和发送完成…' : '处理中…';
  try {
    const result = await call(operation, operation === 'cancelImport' ? { token: input.token } : input, 'transfer');
    if (operation === 'preview' && result) {
      preview = result;
      showImpact(result);
    } else if (operation === 'export') {
      status.textContent = '已导出 ' + result + ' 条记录';
    } else if (operation === 'import') {
      status.textContent = '已恢复 ' + result + ' 条记录';
      form.reset();
      await refresh();
    } else {
      status.textContent = '已取消恢复';
    }
  } catch (error) {
    status.textContent = error.message;
  } finally {
    review.hidden = !preview;
    for (const control of controls) control.disabled = !!preview && !review.contains(control);
    if (!preview) passphrase.value = '';
  }
});

async function update() {
  try { await refresh(); }
  catch (error) { message.textContent = error.message; }
  setTimeout(update, 2000);
}
update();
