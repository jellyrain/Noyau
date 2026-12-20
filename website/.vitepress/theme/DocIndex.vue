<script setup>
import { ref } from 'vue'

defineProps({ label: String, placeholder: String })

const groups = ref(null)
const message = ref('')

function filter(event) {
  const query = event.target.value.trim().toLowerCase()
  const terms = query
    .replace(/^@rain-noyau\//, '')
    .replace(/^\/api\/modules\/(\w+)\//, '$1 ')
    .split(/[\s.]+/)
  let count = 0
  for (const group of groups.value.querySelectorAll('section')) {
    const title = group.querySelector('h2').textContent
    let matches = 0
    for (const item of group.querySelectorAll('li')) {
      const link = item.querySelector('a')
      const packageName = link?.pathname.match(/\/extensions\/([^/]+)/)?.[1] ?? ''
      const text = [title, item.textContent, packageName].join(' ').toLowerCase()
      item.hidden = !terms.every(term => text.includes(term))
      if (!item.hidden) matches++
    }
    group.hidden = !matches
    count += matches
  }
  message.value = !query ? '' : count ? `找到 ${count} 项` : '没有匹配项，请换个关键词。'
}
</script>

<template>
  <input class="doc-filter" type="search" :placeholder="placeholder" :aria-label="label" @input="filter">
  <div role="status">{{ message }}</div>
  <div ref="groups" class="doc-index"><slot /></div>
</template>
