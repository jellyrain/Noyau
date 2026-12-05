import { selectTheme, watchTheme } from '@rain-noyau/theme/client';
import { OperationError } from '@rain-noyau/extension-contract/client';
import { themes } from '../themes';

export function followTheme(apply) {
  const controller = new AbortController();
  async function follow() {
    for await (const id of watchTheme(controller.signal)) {
      document.documentElement.dataset.theme = id;
      apply?.(id);
    }
  }
  void follow();
  return () => controller.abort();
}

export function mountThemePicker(host) {
  host.innerHTML = `<button type="button" disabled>外观</button>
    <dialog aria-label="主题"><fieldset><legend>主题</legend></fieldset>
      <p role="status"></p><button type="button">关闭</button></dialog>`;
  const [open, close] = host.querySelectorAll('button');
  const dialog = host.querySelector('dialog');
  const choices = dialog.querySelector('fieldset');
  const status = dialog.querySelector('[role=status]');
  for (const [id, name] of Object.entries(themes)) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'theme';
    radio.value = id;
    label.append(radio, ' ' + name);
    choices.append(label);
  }
  let current;
  let lastSaved;
  function show(id) {
    for (const radio of choices.elements) radio.checked = radio.value === id;
  }
  const stop = followTheme(id => {
    current = id;
    open.disabled = false;
    show(id);
    if (lastSaved && lastSaved !== id) {
      lastSaved = undefined;
      status.textContent = '';
    }
  });
  open.onclick = () => dialog.showModal();
  close.onclick = () => dialog.close();
  choices.onchange = async event => {
    const id = event.target.value;
    choices.disabled = true;
    lastSaved = undefined;
    status.textContent = '正在保存主题…';
    try {
      lastSaved = await selectTheme(id);
      status.textContent = '主题选择已保存（' + themes[lastSaved] + '）';
    } catch (error) {
      show(current);
      status.textContent = error instanceof OperationError && error.rejected
        ? '主题选择被拒绝：' + error.message : '主题选择保存结果待确认';
    } finally {
      choices.disabled = false;
    }
  };
  return stop;
}
