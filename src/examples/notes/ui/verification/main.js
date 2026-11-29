import { callOperation } from '@rain-noyau/extension-contract/client';
import '../editor.css';

const form = document.querySelector('form');
const status = form.querySelector('[role=status]');
const storageKey = 'notes.browserGrant';

async function verify(input) {
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    const { data } = await callOperation('system', 'verifyAccess', input);
    try { localStorage.setItem(storageKey, data.browserGrant); } catch {}
    const page = await fetch('/', { method: 'HEAD' });
    if (page.ok && !page.headers.has('noyau-verification-required')) location.reload();
    else status.textContent = '请允许此站点使用 Cookie 后重试。';
  } catch (error) {
    status.textContent = error.status === 403 ? '请向本机使用者取得有效的临时 key。' : '无法连接，请重试。';
  } finally {
    button.disabled = false;
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  void verify({ key: form.elements.key.value });
});
let browserGrant;
try { browserGrant = localStorage.getItem(storageKey); } catch {}
if (browserGrant) void verify({ browserGrant });
