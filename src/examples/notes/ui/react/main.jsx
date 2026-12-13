import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { edit, installUpdate, load, loadMore, localServer, newNote, recover, removeNote, save, selectAttachments, selectNote, snapshot, subscribe, toggleExportTag, transfer } from '../editor.js';
import '../editor.css';
import { mountThemePicker } from '../theme.js';

function Editor() {
  const state = useSyncExternalStore(subscribe, snapshot);
  const passwordInput = useRef(null);
  const themePicker = useRef(null);
  useEffect(() => mountThemePicker(themePicker.current), []);
  useEffect(() => { void load(); }, []);
  return (
    <main>
      <header><h1>笔记 {state.desktopVersion}</h1><small aria-label="框架版本">{state.version && 'Noyau ' + state.version}</small></header>
      <nav aria-label="笔记操作">
        <select aria-label="选择笔记" value={state.selected?.$ref ?? ''} disabled={!state.ready || state.busy} onChange={event => selectNote(event.target.value)}>
          <option value="">新笔记</option>
          {state.notes.map(note => <option key={note.$ref} value={note.$ref}>{note.title || '无标题'}</option>)}
        </select>
        {state.more && <button disabled={state.busy} onClick={loadMore}>加载更多</button>}
        <button disabled={!state.ready || state.busy} onClick={newNote}>新建</button>
        <button disabled={!state.selected || !state.ready || state.busy} onClick={removeNote}>删除</button>
        {localServer && <a href="/access/index.html" target="_blank" rel="noopener">局域网访问</a>}
        <div ref={themePicker} />
        {state.desktopVersion && <button disabled={!state.canSave || state.busy} onClick={installUpdate}>安装更新</button>}
      </nav>
      {state.updateStatus && <p role="status">{state.updateStatus}</p>}
      <form onSubmit={event => { event.preventDefault(); void save(); }}>
        <fieldset disabled={!state.ready}>
          <label htmlFor="title">标题</label>
          <input id="title" value={state.title} onChange={event => edit('title', event.target.value)} />
          <label htmlFor="body">正文</label>
          <textarea id="body" value={state.body} onChange={event => edit('body', event.target.value)} />
          <label htmlFor="attachments">选择附件</label>
          <input id="attachments" type="file" multiple disabled={state.busy} onChange={event => selectAttachments(event.target)} />
          {state.attachments.map((bytes, i) => <a key={i} download={'附件-' + (i + 1) + '.bin'}
            href={'data:application/octet-stream;base64,' + bytes}>附件 {i + 1}</a>)}
        </fieldset>
        <footer>
          <output aria-live="polite">{state.status}</output>
          {state.needsCheck && <button type="button" disabled={state.busy} onClick={recover}>重新读取</button>}
          <button type="submit" disabled={!state.canSave}>保存</button>
        </footer>
      </form>
      {state.choices.length > 0 && <fieldset disabled={!state.ready || state.busy || !!state.needsCheck}>
        <legend>手动导出与导入</legend>
        <p>文件位于资料目录旁，名为 <code>{state.fileName}</code>。</p>
        {state.choices.map(({ tag, description }) => <div key={tag}><label><input type="checkbox"
          aria-describedby={'option-' + tag} checked={state.exportTags.includes(tag)} onChange={event => toggleExportTag(tag, event.target.checked)} /> {tag}</label>
          <small id={'option-' + tag}>{description}</small></div>)}
        <label>导入导出口令 <input ref={passwordInput} type="password" autoComplete="off" /></label>
        <small>导出「设置」或「凭据」时须填口令。导入加密包时输入导出时的口令。</small>
        <button onClick={() => transfer('export', passwordInput.current)}>导出到文件</button>
        <button onClick={() => transfer('import', passwordInput.current)}>从文件导入</button>
      </fieldset>}
      {state.transferStatus && <p role="status">{state.transferStatus}</p>}
      {(state.reminderTargets.length > 0 || state.reminderStatus) && <section aria-label="QQ 导出提醒">
        <h2>QQ 导出提醒</h2>
        {state.reminderStatus && <p role="status">{state.reminderStatus}</p>}
        <ul>{state.reminders.map(record => <li key={record.id}>{record.text}</li>)}</ul>
      </section>}
    </main>
  );
}

createRoot(document.getElementById('app')).render(<Editor />);
