const form = document.querySelector('form');
const submit = form.querySelector('button');
const cancel = form.querySelector('[type=reset]');
const message = document.querySelector('output');
const list = document.querySelector('ul');
const records = document.querySelector('tbody');
let editing;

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

function row(plan) {
  const { id, time, timeZone, enabled, nextAt } = plan;
  const item = document.createElement('li');
  const info = document.createElement('div');
  info.append(element('strong', '每天 ' + time + ' · ' + timeZone + ' '),
    element('span', enabled ? '已启用' : '已暂停'));
  if (enabled) info.append(element('p', '下次执行 ' + format(nextAt, timeZone)));
  const edit = button('修改', () => {
    editing = id;
    form.elements.time.value = time;
    form.elements.timeZone.value = timeZone;
    submit.textContent = '保存修改';
    cancel.hidden = false;
    form.elements.time.focus();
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
};
form.onsubmit = event => {
  event.preventDefault();
  const schedule = { kind: 'daily', ...Object.fromEntries(new FormData(form)) };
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
