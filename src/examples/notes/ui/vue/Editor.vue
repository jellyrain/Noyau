<script setup>
import { onMounted, onUnmounted, shallowRef } from 'vue';
import { edit, load, loadMore, localServer, newNote, recover, removeNote, save, selectNote, snapshot, subscribe } from '../editor.js';

const state = shallowRef(snapshot());
const unsubscribe = subscribe(() => { state.value = snapshot(); });
onMounted(load);
onUnmounted(unsubscribe);
</script>

<template>
  <main>
    <header><h1>笔记</h1><small aria-label="框架版本">{{ state.version && 'Noyau ' + state.version }}</small></header>
    <nav aria-label="笔记操作">
      <select aria-label="选择笔记" :value="state.selected?.$ref ?? ''" :disabled="!state.ready || state.busy" @change="selectNote($event.target.value)">
        <option value="">新笔记</option>
        <option v-for="note in state.notes" :key="note.$ref" :value="note.$ref">{{ note.title || '无标题' }}</option>
      </select>
      <button v-if="state.more" :disabled="state.busy" @click="loadMore">加载更多</button>
      <button :disabled="!state.ready || state.busy" @click="newNote">新建</button>
      <button :disabled="!state.selected || !state.ready || state.busy" @click="removeNote">删除</button>
      <a v-if="localServer" href="/access/index.html" target="_blank" rel="noopener">局域网访问</a>
    </nav>
    <form @submit.prevent="save">
      <fieldset :disabled="!state.ready">
        <label for="title">标题</label>
        <input id="title" :value="state.title" @input="edit('title', $event.target.value)">
        <label for="body">正文</label>
        <textarea id="body" :value="state.body" @input="edit('body', $event.target.value)"></textarea>
      </fieldset>
      <footer>
        <output aria-live="polite">{{ state.status }}</output>
        <button v-if="state.needsCheck" type="button" :disabled="state.busy" @click="recover">重新读取</button>
        <button type="submit" :disabled="!state.canSave">保存</button>
      </footer>
    </form>
  </main>
</template>
