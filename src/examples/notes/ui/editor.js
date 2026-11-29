import { callOperation, OperationError } from '@rain-noyau/extension-contract/client';
import { objectRef } from '@rain-noyau/extension-contract';

const pageSize = 20;
const blank = { title: '', body: '' };
let state = { ...blank, selected: null, notes: [], more: false, version: '', ready: false, busy: false, status: '正在读取…' };
let original = blank;
const listeners = new Set();

function update(patch) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export const snapshot = () => state;
export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const dirty = () => state.title !== original.title || state.body !== original.body;
const mayLeave = () => !dirty() || window.confirm('放弃未保存的修改？');

function show(note, status = '') {
  original = note ?? blank;
  update({ selected: note && objectRef(note), title: original.title, body: original.body, status });
}

async function read(note) {
  const { data } = await callOperation('notes', 'get', objectRef(note));
  return data[0];
}

export async function load() {
  if (state.busy || state.ready) return;
  update({ busy: true });
  try {
    const { data: notes, version } = await callOperation('notes', 'list', { limit: pageSize });
    const selected = notes.length ? await read(notes[0]) : null;
    show(selected);
    update({ notes, version, more: notes.length === pageSize, ready: true });
  } catch {
    update({ status: '无法读取笔记，请重新打开' });
  } finally {
    update({ busy: false });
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

export function newNote() {
  if (state.ready && !state.busy && mayLeave()) show(null);
}

export async function selectNote(ref) {
  if (!state.ready || state.busy) return;
  if (!ref) return newNote();
  const target = state.notes.find(note => note.$ref === ref);
  if (!target || !mayLeave()) { update({}); return; }
  update({ busy: true, ready: false });
  try {
    const note = await read(target);
    if (note) show(note);
    else {
      update({ notes: state.notes.filter(item => item !== target) });
      show(null, '该笔记已删除');
    }
  } catch {
    update({ status: '无法读取所选笔记' });
  } finally {
    update({ busy: false, ready: true });
  }
}

export function edit(field, value) {
  update({ [field]: value, status: '有未保存的修改' });
}

function mutationError(error, action) {
  if (error instanceof OperationError && error.status >= 400 && error.status < 500) {
    update({ status: error.status === 413 ? '未保存，笔记超过单次保存的大小限制' : action + '被拒绝：' + error.message });
  } else {
    update({ ready: false, status: action + '结果待确认，请重新打开核对' });
  }
}

export async function save() {
  if (!state.ready || state.busy) return;
  const draft = { title: state.title, body: state.body };
  update({ busy: true, status: '正在保存…' });
  try {
    const changes = Object.fromEntries(Object.entries(draft).filter(([key, value]) => value !== original[key]));
    let note;
    if (state.selected) {
      const { data: count } = await callOperation('notes', 'update', { where: state.selected, changes });
      if (!count) {
        update({ notes: state.notes.filter(item => item.$ref !== state.selected.$ref), selected: null, status: '原笔记已删除，可另存为新笔记' });
        return;
      }
      note = { ...state.selected, ...draft };
    } else {
      note = (await callOperation('notes', 'create', draft)).data;
    }
    original = note;
    const notes = [{ ...objectRef(note), title: note.title }, ...state.notes.filter(item => item.$ref !== note.$ref)];
    update({ selected: objectRef(note), notes, status: dirty() ? '有未保存的修改' : '已保存' });
  } catch (error) {
    mutationError(error, '保存');
  } finally {
    update({ busy: false });
  }
}

export async function removeNote() {
  if (!state.ready || state.busy || !state.selected || !window.confirm('删除当前笔记？')) return;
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
