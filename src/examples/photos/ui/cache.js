const controls = document.querySelector('fieldset');
const capacity = controls.querySelector('input');
const names = { thumbnail: '缩略图', preview: '预览图' };

function showUsage(stats) {
  capacity.value = stats.capacity ?? '';
  document.querySelector('#total').textContent = '已用 ' + stats.bytes + ' 字节，' +
    (stats.capacity === null ? '不限容量' : '上限 ' + stats.capacity + ' 字节');
  for (const { category, files, bytes } of stats.categories) {
    document.getElementById(category).textContent = names[category] + ' ' + files + ' 份，' + bytes + ' 字节';
  }
  controls.hidden = false;
}

async function preview(note, category) {
  const input = { category, photo: note.photo };
  const cached = await call('notes/preview', input);
  if (cached) return cached;
  const image = new Image();
  image.src = note.url;
  await image.decode();
  const limit = category === 'thumbnail' ? 96 : 320;
  const scale = Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  input.content = canvas.toDataURL('image/png').split(',')[1];
  return call('notes/preview', input);
}

async function showPreviews(category) {
  const previews = new Map();
  for (const note of await call('notes/list')) {
    if (!previews.has(note.photo)) {
      const content = await preview(note, category);
      previews.set(note.photo, 'data:image/png;base64,' + content);
    }
  }
  await showNotes(previews);
}

controls.addEventListener('click', async event => {
  if (!(event.target instanceof HTMLButtonElement)) return;
  const { action, clear, show } = event.target.dataset;
  controls.disabled = true;
  try {
    if (action === 'capacity') {
      if (!capacity.reportValidity()) return;
      const bytes = capacity.value === '' ? null : capacity.valueAsNumber;
      showUsage(await call('cache/setCapacity', { bytes }));
    } else if (clear) {
      showUsage(await call('cache/clear', { category: clear }));
    } else {
      if (show) await showPreviews(show);
      else await showNotes();
      showUsage(await call('cache/stats'));
    }
  } catch (error) { report(error); }
  finally { controls.disabled = false; }
});

call('cache/stats').then(showUsage).catch(() => { controls.hidden = true; });
