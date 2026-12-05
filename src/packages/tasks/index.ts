import { defineModel, type ModuleRuntime, type ProductModule } from '@rain-noyau/extension-contract';

export type TaskTrigger = (submit: () => Promise<string>, signal: AbortSignal) => void;

export function every(milliseconds: number): TaskTrigger {
  if (!Number.isInteger(milliseconds) || milliseconds < 1 || milliseconds > 2_147_483_647) {
    throw new RangeError('触发间隔须为 1 到 2147483647 之间的整数毫秒数');
  }
  return (submit, signal) => {
    if (signal.aborted) return;
    const timer = setInterval(() => {
      void submit().catch(error => console.error('定时触发未保存', error));
    }, milliseconds);
    signal.addEventListener('abort', () => clearInterval(timer), { once: true });
  };
}

export interface TaskContext {
  readonly id: string;
  readonly signal: AbortSignal;
  readonly call: ModuleRuntime['call'];
}

export interface TaskDefinition {
  name: string;
  trigger: TaskTrigger;
  run(context: TaskContext): void | Promise<void>;
}

enum RunStatus {
  Pending = 'pending',
  Running = 'running',
  Completed = 'completed',
  Unconfirmed = 'unconfirmed',
}

const Runs = defineModel('run', { name: '', status: RunStatus.Pending });

async function execute(task: TaskDefinition, id: string, { signal, transaction, call }: ModuleRuntime) {
  if (signal.aborted) return;
  const claimed = await transaction(use => signal.aborted ? 0 :
    use(Runs).update({ $ref: id, status: RunStatus.Pending }, { status: RunStatus.Running }));
  if (!claimed) return;
  let status = RunStatus.Pending;
  try {
    if (signal.aborted) return;
    status = RunStatus.Unconfirmed;
    await task.run({ id, signal, call });
    status = RunStatus.Completed;
  } finally {
    await transaction(use => use(Runs).update({ $ref: id, status: RunStatus.Running }, { status }));
  }
}

async function schedule(definitions: ReadonlyMap<string, TaskDefinition>, runtime: ModuleRuntime) {
  const { signal } = runtime;
  const stopped = new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
  const submissions = new Set<Promise<string>>();
  let worker = Promise.resolve();

  function queue(task: TaskDefinition, id: string) {
    worker = worker.then(() => execute(task, id, runtime)).catch(error => {
      if (error !== signal.reason) console.error('后台任务执行失败', task.name, id, error);
    });
  }
  function submit(task: TaskDefinition, subscription: AbortSignal) {
    if (subscription.aborted) return Promise.reject(new Error('资料目录已停止受理触发'));
    const saved = runtime.transaction(use => use(Runs).create({ name: task.name, status: RunStatus.Pending }).$ref)
      .then(id => { queue(task, id); return id; });
    submissions.add(saved);
    return saved.finally(() => { submissions.delete(saved); });
  }
  try {
    const pending = await runtime.transaction(use => {
      const runs = use(Runs);
      runs.update({ status: RunStatus.Running }, { status: RunStatus.Unconfirmed });
      return runs.get({ status: RunStatus.Pending });
    });
    for (const record of pending) {
      const task = definitions.get(record.name);
      if (task) queue(task, record.$ref);
    }
    for (const task of definitions.values()) {
      if (signal.aborted) break;
      const failed = new AbortController();
      const subscription = AbortSignal.any([signal, failed.signal]);
      try {
        task.trigger(() => submit(task, subscription), subscription);
      } catch (error) {
        failed.abort();
        console.error('无法订阅任务触发条件', task.name, error);
      }
    }
    if (!signal.aborted) await stopped;
  } finally {
    await Promise.allSettled(submissions);
    await worker;
  }
}

export function createTasksModule(tasks: readonly TaskDefinition[]): ProductModule {
  const definitions = new Map<string, TaskDefinition>();
  for (const definition of tasks) {
    const { name, trigger, run } = definition;
    if (!name.trim() || definitions.has(name)) throw new Error('无效或重复的任务名称：' + name);
    if (typeof trigger !== 'function' || typeof run !== 'function') throw new Error('任务需要触发条件和函数：' + name);
    definitions.set(name, { name, trigger, run });
  }

  return {
    id: 'tasks',
    models: [Runs],
    operations: {
      list(_, use) {
        return use(Runs).get({}).map(({ $ref, name, status }) => ({ id: $ref, name, status }));
      },
    },
    background: runtime => schedule(definitions, runtime),
  };
}
