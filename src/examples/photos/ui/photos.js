const form = document.querySelector('form');
const statusLine = document.querySelector('[role=status]');
const gallery = document.querySelector('section');

async function call(path, input = null) {
  const response = await fetch('/api/modules/' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(await response.text() || '请求失败 ' + response.status);
  return (await response.json()).data;
}

async function showNotes(previews) {
  const notes = await call('notes/list');
  gallery.replaceChildren(...notes.map(note => {
    const article = document.createElement('article');
    const image = document.createElement('img');
    image.src = previews?.get(note.photo) ?? note.url;
    image.alt = note.title;
    const title = document.createElement('h2');
    title.textContent = note.title;
    article.append(image, title);
    return article;
  }));
  statusLine.textContent = notes.length ? '已保存 ' + notes.length + ' 条笔记' : '选择一张照片，写下第一条笔记。';
}

function report(error) {
  statusLine.textContent = error.message;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const input = new FormData(form);
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    const file = input.get('file');
    if (file.size > 5 * 1024 * 1024) throw new Error('请选择不超过 5 MiB 的原图');
    const content = new Uint8Array(await file.arrayBuffer()).toBase64();
    const photo = await call('attachments/save', { content });
    await call('notes/save', { title: input.get('title'), photo });
    form.reset();
    await showNotes();
  } catch (error) { report(error); }
  finally { button.disabled = false; }
});

showNotes().catch(report);
