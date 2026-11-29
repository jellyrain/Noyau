---
aside: false
---

# 独立 Server

## serve() {#serve}

从 `@rain-noyau/server` 导入。在 Node.js 中启动独立 Server，供本机浏览器访问。

```ts
function serve(product: ProductEntry, directory: string, port?: number): Promise<{
  url: string
  close: () => Promise<void>
}>
```

- `product` 和 `directory` 分别指定产品入口与资料目录。
- `port` 默认是 `3210`。传入 `0` 让系统分配可用端口。
- 启动后，从 `url` 读取实际的 `127.0.0.1` 访问地址。调用并等待 `close()` 后，其他实例就可以接管资料目录。

启动时使用本机访问。产品可在运行中开启局域网访问。[system 模块操作](./system-access.md) · [局域网 HTTP 端点](./http/server-access.md)
