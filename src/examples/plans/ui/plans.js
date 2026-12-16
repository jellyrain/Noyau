const form = document.querySelector('form');
const submit = form.querySelector('button');
const cancel = form.querySelector('[type=reset]');
const message = document.querySelector('output');
const list = document.querySelector('ul');
const records = document.querySelector('tbody');
const { kind, time, timeZone, startAt, seconds, catchUp } = form.elements;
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
    element('p', plan.catchUp === 'skip' ? '错过时跳过' : '错过时补最近一次'));
  if (enabled) {
    const next = plan.kind === 'interval' ? utc(nextAt) : format(nextAt, plan.timeZone);
    info.append(element('p', '下次执行 ' + next));
  }
  const edit = button('修改', () => {
    editing = id;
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

let previous;
async function refresh() {
  const plans = await call('listPlans');
  const current = JSON.stringify(plans);
  if (previous !== current) {
    list.replaceChildren(...plans.map(row));
    document.querySelector('#empty').hidden = plans.length > 0;
    previous = current;
  }
  const checks = await call('list', null, 'checks');
  records.replaceChildren(...checks.map(check => {
    const tr = document.createElement('tr');
    tr.append(element('td', format(check.checkedAt)), element('td', check.result), element('td', check.runId));
    return tr;
  }));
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
  const schedule = { kind: kind.value, catchUp: catchUp.value };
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
document.querySelector('#run').onclick = () => change('run', { name: '检查更新' });

async function update() {
  try { await refresh(); }
  catch (error) { message.textContent = error.message; }
  setTimeout(update, 2000);
}
update();
