import { callOperation, OperationError } from '@rain-noyau/extension-contract/client';
import { objectRef } from '@rain-noyau/extension-contract';
import { confirmAction } from './confirm.js';
import { readReminders, sendExportReminders } from './onebot.js';

const pageSize = 20;
export const localServer = location.protocol === 'http:' && location.hostname === '127.0.0.1';
const blank = { title: '', body: '', attachments: [] };
let state = { ...blank, selected: null, notes: [], more: false, version: '', ready: false, busy: false, canSave: false, needsCheck: null, status: '正在读取…',
  choices: [], exportTags: [], transferStatus: '', reminderTargets: [], reminders: [], reminderStatus: '' };
let original = blank;
let revision = 0;
const submissions = [];
let saving;
const listeners = new Set();

function update(patch) {
  state = { ...state, ...patch };
  state.canSave = state.ready && !state.needsCheck &&
    (!state.busy || (submissions.length > 0 && submissions.at(-1).revision !== revision));
  for (const listener of listeners) listener();
}

export const snapshot = () => state;
export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const dirty = () => Object.keys(changedFields(original, draftFields(state))).length > 0;
const mayLeave = () => !dirty() || confirmAction('放弃未保存的修改？', '放弃修改');

export async function installUpdate() {
  if (!state.ready || state.busy || state.needsCheck || !await mayLeave()) return;
  update({ busy: true, updateStatus: '' });
  try {
    const { data } = await callOperation('desktop', 'upgrade');
    update({ updateStatus: data });
  } catch {
    update({ updateStatus: '请等待升级完成或重新打开应用。' });
  } finally { update({ busy: false }); }
}

function draftFields({ title, body, attachments }) {
  return { title, body, attachments };
}

function changedFields(base, draft) {
  return Object.fromEntries(Object.entries(draft).filter(([field, value]) => {
    const old = base[field];
    return Array.isArray(value) ? old?.length !== value.length || value.some((item, i) => item !== old[i]) : old !== value;
  }));
}

function show(note, status = '', draft = note ?? blank) {
  original = note ?? blank;
  update({ selected: note && objectRef(note), ...draftFields(draft), needsCheck: null, status });
}

async function read(note) {
  const { data } = await callOperation('notes', 'get', objectRef(note));
  return data[0];
}

async function refreshNotes() {
  const { data: notes, version } = await callOperation('notes', 'list', { limit: pageSize });
  show(notes.length ? await read(notes[0]) : null);
  update({ notes, version, more: notes.length === pageSize, ready: true });
}

export async function load() {
  if (state.busy || state.ready) return;
  update({ busy: true });
  if (!localServer) {
    try {
      const { data } = await callOperation('desktop', 'info');
      update({ desktopVersion: data.version });
    } catch (error) {
      if (error.status !== 404) update({ updateStatus: '无法读取桌面版本。' });
    }
  }
  try {
    await refreshNotes();
  } catch {
    update({ status: '无法读取笔记，请重新打开' });
  } finally {
    update({ busy: false });
  }
  try {
    const { data: { choices, defaultTags, fileName } } = await callOperation('transfer', 'choices');
    let reminderTargets = [];
    try {
      ({ data: reminderTargets } = await callOperation('delivery', 'reminderTargets'));
    } catch (error) {
      if (error.status !== 404) update({ reminderStatus: '无法读取提醒目标，请重新打开页面核对' });
    }
    if (reminderTargets.length) await refreshReminders();
    update({ choices, fileName, exportTags: defaultTags, reminderTargets });
  } catch (error) {
    if (error.status !== 404) update({ transferStatus: '无法读取导出选项' });
  }
}

export async function selectAttachments(input) {
  if (!state.ready || state.busy || !input.files.length) return;
  const files = [...input.files];
  input.value = '';
  update({ busy: true });
  try {
    const attachments = await Promise.all(files.map(file => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    })));
    edit('attachments', attachments);
  } catch {
    update({ status: '无法读取所选附件' });
  } finally {
    update({ busy: false });
  }
}

export function toggleExportTag(tag, checked) {
  update({ exportTags: checked ? [...state.exportTags, tag] : state.exportTags.filter(value => value !== tag) });
}

async function refreshReminders() {
  try {
    update({ reminders: await readReminders() });
  } catch {
    update({ reminderStatus: '无法读取提醒记录，请重新打开页面核对' });
  }
}

export async function transfer(operation, passwordInput) {
  if (!state.ready || state.busy || state.needsCheck) return;
  const importing = operation === 'import';
  if (importing && !await mayLeave()) return;
  const options = {};
  if (passwordInput.value) options.passphrase = passwordInput.value;
  passwordInput.value = '';
  update({ busy: true, ready: !importing, transferStatus: importing ? '正在导入…' : '正在导出…', reminderStatus: '' });
  try {
    if (!importing) options.tags = state.exportTags;
    let result;
    try {
      result = await callOperation('transfer', operation, options);
    } catch (error) {
      if (!importing || error.status !== 409) throw error;
      if (!await confirmAction('整份替换当前资料目录？旧笔记、设置和未完成任务都会移除，只保留导出包包含的资料。', '替换资料')) {
        update({ transferStatus: '已取消导入' });
        return;
      }
      result = await callOperation('transfer', operation, { ...options, replace: true });
    }
    const count = result.data;
    update({ transferStatus: (importing ? '已导入 ' : '已导出 ') + count + ' 条记录' });
    if (importing) {
      await refreshNotes();
      if (state.reminderTargets.length) await refreshReminders();
    } else if (state.reminderTargets.length) {
      const sent = await sendExportReminders(state.reminderTargets, count);
      update({ reminders: [...sent, ...state.reminders] });
    }
  } catch (error) {
    update({ transferStatus: error.message });
  } finally {
    update({ busy: false, ready: true });
  }
}

export async function loadMore() {
  if (!state.ready || state.busy || !state.more) return;
  update({ busy: true });
  try {
    const { data } = await callOperation('notes', 'list', { limit: pageSize, offset: state.notes.length });
    const known = new Set(state.notes.map(note => note.$ref));
    update({ notes: [...state.notes, ...data.filter(note => !known.has(note.$ref))], more: data.length === pageSize });
  } catch {
    update({ status: '无法读取更多笔记' });
  } finally {
    update({ busy: false });
  }
}

export async function newNote() {
  if (!state.ready || state.busy) return;
  if (state.needsCheck?.submission && !state.selected) show(null, '有未保存的修改', state);
  else if (await mayLeave()) show(null);
}

export async function selectNote(ref) {
  if (!state.ready || state.busy) return;
  if (!ref) return newNote();
  const target = state.notes.find(note => note.$ref === ref);
  const checking = state.needsCheck?.submission;
  if (!target || (!checking && !await mayLeave())) { update({}); return; }
  update({ busy: true, ready: false });
  try {
    const note = await read(target);
    if (note) {
      if (checking && revision !== checking.revision) show(note, '有未保存的修改', state);
      else show(note);
    } else {
      update({ notes: state.notes.filter(item => item !== target) });
      if (checking) update({ status: '该笔记已删除，请继续核对或新建' });
      else show(null, '该笔记已删除');
    }
  } catch {
    update({ status: '无法读取所选笔记' });
  } finally {
    update({ busy: false, ready: true });
  }
}

export function edit(field, value) {
  if (state[field] === value) return;
  revision++;
  update({ [field]: value, status: '有未保存的修改' });
}

function mutationError(error, action, submission) {
  if (error instanceof OperationError && error.rejected) {
    if (!submission || submission.revision === revision) {
      update({ status: error.status === 413 ? '未保存，笔记超过单次保存的大小限制' : action + '被拒绝：' + error.message });
    }
  } else {
    update({ ready: false, needsCheck: { action, submission }, status: action + '结果待确认，请重新读取核对' });
  }
}

export async function recover() {
  if (!state.needsCheck || state.busy) return;
  update({ busy: true });
  try {
    const { data: notes } = await callOperation('notes', 'list', { limit: pageSize });
    const note = state.selected && await read(state.selected);
    if (note) {
      const submitted = state.needsCheck.submission;
      const draft = submitted ? {
        ...draftFields(note), ...submitted.changes, ...changedFields(submitted.draft, draftFields(state)),
      } : draftFields(state);
      original = note;
      const matches = Object.keys(changedFields(note, draft)).length === 0;
      update({ ...draft, needsCheck: null, status: matches ? '已重新读取，内容与当前草稿一致' : '有未保存的修改' });
    } else {
      update({ selected: null, status: '已重新读取笔记列表，请选择笔记核对或新建' });
    }
    update({ notes, more: notes.length === pageSize, ready: true });
  } catch {
    update({ status: state.needsCheck.action + '结果待确认，无法读取笔记，请重试' });
  } finally {
    update({ busy: false });
  }
}

window.addEventListener('online', recover);

async function saveSubmissions() {
  let baseline = original;
  while (submissions.length) {
    const submitted = submissions[0];
    const target = state.selected;
    const changes = target ? changedFields(baseline, submitted.draft) : submitted.draft;
    try {
      const { data: note } = await callOperation('notes', 'save', { target, changes });
      if (!note) {
        const notes = state.notes.filter(item => item.$ref !== state.selected.$ref);
        update({ notes, selected: null, status: '原笔记已删除，可另存为新笔记' });
        break;
      }
      const selected = objectRef(note);
      baseline = submitted.draft;
      original = note;
      const notes = [{ ...selected, title: note.title }, ...state.notes.filter(item => item.$ref !== note.$ref)];
      const fields = submissions.length === 1
        ? { ...draftFields(note), ...changedFields(submitted.draft, draftFields(state)) } : {};
      update({ selected, notes, ...fields, status: revision === submitted.revision ? '已保存' : state.status });
    } catch (error) {
      mutationError(error, '保存', { ...submitted, changes });
      if (state.needsCheck) break;
    }
    submissions.shift();
  }
}

export function save() {
  if (!state.canSave) return;
  submissions.push({ revision, draft: draftFields(state) });
  update({ busy: true, status: '正在保存…' });
  saving ??= saveSubmissions().finally(() => {
    submissions.length = 0;
    saving = undefined;
    update({ busy: false });
  });
  return saving;
}

export async function removeNote() {
  if (!state.ready || state.busy || !state.selected || !await confirmAction('删除当前笔记？', '删除')) return;
  const target = state.selected;
  update({ busy: true, ready: false });
  try {
    await callOperation('notes', 'remove', target);
    update({ notes: state.notes.filter(note => note.$ref !== target.$ref), ready: true });
    show(null, '已删除');
  } catch (error) {
    update({ ready: true });
    mutationError(error, '删除');
  } finally {
    update({ busy: false });
  }
}
