import { callOperation } from '@rain-noyau/extension-contract/client';
import '../editor.css';
import { followTheme } from '../theme.js';

followTheme();

const form = document.querySelector('#access');
const fields = form.querySelector('fieldset');
const issue = document.querySelector('#issue');
const key = document.querySelector('#key');
const urls = document.querySelector('#urls');
const status = document.querySelector('#status');

async function show(settings) {
  form.elements.lan.checked = settings.lan;
  form.elements.requireKey.checked = settings.requireKey;
  issue.hidden = !(settings.lan && settings.requireKey);
  key.textContent = '';
  urls.replaceChildren();
  const { data } = await callOperation('system', 'getAccessUrls');
  for (const url of data) {
    const item = document.createElement('li');
    item.textContent = url;
    urls.append(item);
  }
}

async function run(action) {
  fields.disabled = true;
  status.textContent = '';
  try {
    await action();
  } catch (error) {
    status.textContent = '无法完成操作：' + error.message;
  } finally {
    fields.disabled = false;
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  void run(async () => {
    const { data } = await callOperation('system', 'setAccess', {
      lan: form.elements.lan.checked, requireKey: form.elements.requireKey.checked,
    });
    await show(data);
    status.textContent = '设置已生效';
  });
});
issue.addEventListener('click', () => run(async () => {
  const { data } = await callOperation('system', 'issueKey');
  key.textContent = data.key;
  status.textContent = '临时 key 五分钟内有效';
}));
void run(async () => show((await callOperation('system', 'getAccess')).data));
