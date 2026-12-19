import {
  appendFileSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, unlinkSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { InvalidDraft, type ActionContext, type ProductModule } from '@rain-noyau/extension-contract';
import { moduleId } from './modules';
import { inside } from './pages';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogEntry = { time: number; module: string; level: LogLevel; message: string };

const credentialField = /(?:token|secret|key|pass(?:word|wd)|pwd|authorization|cookie|session[-_]?id|credential|密码|凭据|密钥|令牌)['"]?\s*[:=：]/i;
const authorization = /(?:bearer|basic)\s+\S|:\/\/[^\s/?#@]+@/i;

function redact(message: string, values: readonly string[]) {
  if (credentialField.test(message) || authorization.test(message) || values.some(value => message.includes(value))) {
    return '[敏感信息已隐藏]';
  }
  return message;
}

async function loadSensitiveValues(source: LogsOptions['sensitiveValues']) {
  if (source === undefined) return [];
  try {
    const values = await source();
    if (!Array.isArray(values) || values.some(value => typeof value !== 'string' || !value.trim())) throw new Error();
    return values;
  } catch {
    throw new InvalidDraft('无法取得日志脱敏所需的敏感值');
  }
}

function fields(input: unknown, write = false) {
  const keys = write ? ['module', 'level', 'message'] : ['module', 'level'];
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !keys.includes(key))) {
    throw new InvalidDraft('无效的日志参数');
  }
  const { module, level, message } = input as Record<string, unknown>;
  if (module !== undefined && (typeof module !== 'string' || !moduleId.test(module))) throw new InvalidDraft('无效的日志模块标识');
  if (level !== undefined && level !== 'debug' && level !== 'info' && level !== 'warn' && level !== 'error') {
    throw new InvalidDraft('无效的日志级别');
  }
  return { module, level, message };
}

export interface LogsOptions {
  directory: string;
  maxBytes?: number;
  maxFiles?: number;
  sensitiveValues?(): readonly string[] | Promise<readonly string[]>;
}

function localDirectory(configured: string, context: ActionContext) {
  const requested = resolve(configured);
  let ancestor = requested;
  while (!existsSync(ancestor)) {
    const parent = dirname(ancestor);
    if (parent === ancestor) throw new InvalidDraft('本机日志目录不可用');
    ancestor = parent;
  }
  const path = join(realpathSync.native(ancestor), relative(ancestor, requested));
  for (const root of [context.directory, context.page, context.verificationPage]) {
    if (root && (inside(root, requested) || (existsSync(root) && inside(realpathSync.native(root), path)))) {
      throw new InvalidDraft('请将本机日志放在资料目录和公开页面目录外');
    }
  }
  return path;
}

function logFiles(directory: string) {
  return readdirSync(directory)
    .filter(name => /^events-[1-9]\d*\.jsonl$/.test(name))
    .map(name => {
      const file = join(directory, name);
      const stat = lstatSync(file);
      const index = parseInt(name.slice(7), 10);
      if (!stat.isFile() || stat.nlink !== 1 || !Number.isSafeInteger(index)) throw new InvalidDraft('请检查本机日志文件');
      return { file, index, size: stat.size };
    })
    .sort((a, b) => a.index - b.index);
}

function endsWithNewline({ file, size }: { file: string; size: number }) {
  if (size === 0) return true;
  const descriptor = openSync(file, 'r');
  try {
    const last = Buffer.alloc(1);
    readSync(descriptor, last, 0, 1, size - 1);
    return last[0] === 10;
  } finally { closeSync(descriptor); }
}

export function createLogsModule({ directory: configured, maxBytes = 1024 * 1024, maxFiles = 5, sensitiveValues }: LogsOptions): ProductModule {
  if (typeof configured !== 'string' || !configured.trim()) throw new Error('请指定本机日志目录');
  if (![maxBytes, maxFiles].every(limit => Number.isSafeInteger(limit) && limit > 0)) {
    throw new Error('日志文件大小和保留数量须为正整数');
  }
  return {
    id: 'logs',
    management: ['write', 'list'],
    operations: {},
    actions: {
      async write(input, context) {
        const { module, level, message } = fields(input, true);
        if (!module || !level || typeof message !== 'string' || !message.trim()) {
          throw new InvalidDraft('请指定日志模块、级别和消息');
        }
        const values = await loadSensitiveValues(sensitiveValues);
        if (values.some(value => module.includes(value))) throw new InvalidDraft('日志模块标识不能包含敏感值');
        const line = JSON.stringify({ time: Date.now(), module, level, message: redact(message, values) }) + '\n';
        const size = Buffer.byteLength(line);
        if (size > maxBytes) throw new InvalidDraft('日志记录超过单文件字节上限');
        const directory = localDirectory(configured, context);
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        const files = logFiles(directory);
        const last = files.at(-1);
        if (last && last.size + size <= maxBytes && endsWithNewline(last)) {
          appendFileSync(last.file, line);
        } else {
          const index = (last?.index ?? 0) + 1;
          const file = join(directory, 'events-' + index + '.jsonl');
          appendFileSync(file, line, { flag: 'wx', mode: 0o600 });
          files.push({ index, file, size });
        }
        for (const { file } of files.slice(0, -maxFiles)) unlinkSync(file);
      },
      list(input, context) {
        const { module, level } = fields(input ?? {});
        const directory = localDirectory(configured, context);
        if (!existsSync(directory)) return [];
        const rows: LogEntry[] = [];
        for (const { file } of logFiles(directory).slice(-maxFiles)) {
          const lines = readFileSync(file, 'utf8').split('\n');
          lines.pop();
          for (const line of lines) {
            const row = JSON.parse(line);
            if ((!module || row.module === module) && (!level || row.level === level)) rows.push(row);
          }
        }
        return rows;
      },
    },
  };
}
