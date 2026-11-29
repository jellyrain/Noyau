---
aside: false
sidebar: false
search: false
---

<script setup>
import { onMounted } from 'vue'
import { withBase } from 'vitepress'

onMounted(() => {
  window.location.replace(withBase('/extensions/transfer/api.html') + window.location.hash)
})
</script>

# Transfer 方法与模块操作

这份参考已移至扩展包文档。[打开 Transfer API](../extensions/transfer/api.md)
