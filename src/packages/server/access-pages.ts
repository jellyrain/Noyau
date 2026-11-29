import { networkInterfaces } from 'node:os';
import type { AccessSettings } from './access';

function page(title: string, content: string) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>
* { box-sizing: border-box } body { margin: 0; background: #f8f6f0; color: #242c28; font: 1rem/1.6 "Source Sans 3", system-ui, sans-serif }
main { max-width: 36rem; margin: clamp(2rem, 8vh, 6rem) auto; padding: 0 1.25rem }
h1 { font: 500 2rem/1.4 serif; border-bottom: 2px solid #32493b; padding-bottom: .5rem }
label, output { display: block; margin: .75rem 0 } input, button { font: inherit }
input[type=text] { width: 100%; padding: .5rem } input[type=checkbox] { accent-color: #304d3a }
button { color: white; background: #304d3a; padding: .5rem 1rem; border: 0; border-radius: .25rem; cursor: pointer }
form { margin: 1.5rem 0 } a { color: #304d3a } output, li { overflow-wrap: anywhere }
</style></head><body><main><h1>${title}</h1>${content}</main></body></html>`;
}

export function settingsPage({ lan, requireKey }: AccessSettings, port: number, key?: string) {
  const urls = Object.values(networkInterfaces()).flatMap(addresses => (addresses ?? [])
    .filter(address => !address.internal && !(address.family === 'IPv6' && address.scopeid))
    .map(({ address, family }) => 'http://' + (family === 'IPv6' ? '[' + address + ']' : address) + ':' + port));
  return page('局域网访问', `<a href="/">返回产品页面</a>
<form method="post" action="/api/server/access">
<label><input type="checkbox" name="lan"${lan ? ' checked' : ''}> 开放局域网访问</label>
<label><input type="checkbox" name="requireKey"${requireKey ? ' checked' : ''}> 需要临时 key</label>
<button>应用设置</button></form>
${lan ? '<p>同一网络中的设备可通过对应的地址打开产品。</p><ul>' + urls.map(url => '<li>' + url + '</li>').join('') + '</ul>' : ''}
${lan && requireKey ? '<form method="post" action="/api/server/key"><button>生成临时 key</button></form>' : ''}
${key ? '<p>把以下 key 发给访客。五分钟内可供多台设备验证。</p><output aria-label="本次临时 key">' + key + '</output>' : ''}`);
}

export function verificationPage(invalid = false) {
  return page('验证局域网访问', `<form method="post" action="/api/server/verify">
<label for="key">临时 key</label>
<input id="key" name="key" type="text" inputmode="numeric" autocomplete="off" required>
<p role="status">${invalid ? '临时 key 无效或已过期，请向本机使用者取得新 key。' : '请向本机使用者取得五分钟内生成的 key。'}</p>
<button>验证</button></form><script src="/_noyau/verify.js"></script>`);
}

export const verificationScript = `
const form = document.querySelector('form');
const status = form.querySelector('[role=status]');
const storageKey = 'noyau.browserGrant';
async function verify(fields) {
  const response = await fetch(form.action, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(fields),
  });
  if (!response.ok) return false;
  const { browserGrant } = await response.json();
  try { localStorage.setItem(storageKey, browserGrant); } catch {}
  if ((await fetch('/', { method: 'HEAD' })).ok) location.replace(location.pathname === '/api/server/verify' ? '/' : location.href);
  else status.textContent = '请允许此站点使用 Cookie 后重试。';
  return true;
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  try {
    if (!await verify({ key: form.elements.key.value })) status.textContent = '临时 key 无效或已过期，请向本机使用者取得新 key。';
  } catch { status.textContent = '无法连接 Server，请重试。'; }
});
async function restore() {
  try {
    const browserGrant = localStorage.getItem(storageKey);
    if (browserGrant) {
      form.hidden = true;
      await verify({ browserGrant });
    }
  } finally { form.hidden = false; }
}
restore().catch(() => {});
`;
