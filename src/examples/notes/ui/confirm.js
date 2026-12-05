export function confirmAction(message, action) {
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', message);
  const prompt = document.createElement('p');
  prompt.textContent = message;
  const cancel = document.createElement('button');
  cancel.textContent = '取消';
  cancel.autofocus = true;
  cancel.onclick = () => dialog.close();
  const confirm = document.createElement('button');
  confirm.textContent = action;
  confirm.onclick = () => dialog.close('confirmed');
  dialog.append(prompt, cancel, ' ', confirm);
  document.body.append(dialog);
  return new Promise(resolve => {
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue === 'confirmed');
    };
    dialog.showModal();
  });
}
