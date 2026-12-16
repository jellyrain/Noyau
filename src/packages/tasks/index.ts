import type { ModuleRuntime, ProductModule } from '@rain-noyau/extension-contract';
import { acceptRun, Runs, RunStatus, type TaskRun } from './runs';
import { Plans, planOperations, restorePlans, watchPlans, systemClock, type TaskClock } from './plans';

export type { TaskClock } from './plans';

export function taskHistoryFields(tags: readonly string[]) {
  return {
    'tasks:plan': {
      name: tags, kind: tags, time: tags, timeZone: tags, weekdays: tags, startAt: tags, intervalMs: tags,
      enabled: tags, catchUp: tags, lastRunId: tags, lastScheduledAt: tags,
    },
    'tasks:run': { name: tags, status: tags },
  };
}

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
  safeToRetry?: boolean;
  trigger?: TaskTrigger;
  run(context: TaskContext): void | Promise<void>;
}

async function execute(task: TaskDefinition, record: TaskRun, { signal, transaction, call }: ModuleRuntime) {
  if (signal.aborted) return;
  const id = record.$ref;
  const claimed = await transaction(use => signal.aborted ? 0 :
    use(Runs).update({ $ref: id, status: record.status }, { status: RunStatus.Running }));
  if (!claimed) return;
  let status = record.status;
  try {
    if (signal.aborted) return;
    await task.run({ id, signal, call });
    status = RunStatus.Completed;
  } catch (error) {
    status = signal.aborted ? RunStatus.Running : RunStatus.Unconfirmed;
    throw error;
  } finally {
    if (status !== RunStatus.Running) {
      await transaction(use => use(Runs).update({ $ref: id, status: RunStatus.Running }, { status }));
    }
  }
}

async function runPending(definitions: ReadonlyMap<string, TaskDefinition>, runtime: ModuleRuntime) {
  const { signal } = runtime;
  for await (const _ of runtime.changes()) {
    const pending = await runtime.transaction(use => use(Runs).get({ status: RunStatus.Pending }));
    for (const record of pending) {
      if (signal.aborted) return;
      const task = definitions.get(record.name);
      if (!task) continue;
      try {
        await execute(task, record, runtime);
      } catch (error) {
        if (error !== signal.reason) console.error('后台任务执行失败', task.name, record.$ref, error);
      }
    }
  }
}

async function schedule(definitions: ReadonlyMap<string, TaskDefinition>, runtime: ModuleRuntime, clock: TaskClock) {
  const { signal } = runtime;
  const submissions = new Set<Promise<string>>();
  function submit(task: TaskDefinition, subscription: AbortSignal) {
    if (subscription.aborted) return Promise.reject(new Error('资料目录已停止受理触发'));
    const saved = runtime.transaction(use => acceptRun(use, task.name));
    submissions.add(saved);
    return saved.finally(() => { submissions.delete(saved); });
  }
  try {
    await runtime.transaction(use => {
      const runs = use(Runs);
      for (const record of runs.get({ status: RunStatus.Running })) {
        const retry = definitions.get(record.name)?.safeToRetry === true;
        runs.update({ $ref: record.$ref }, { status: retry ? RunStatus.Pending : RunStatus.Unconfirmed });
      }
    });
    for (const task of definitions.values()) {
      if (signal.aborted) break;
      if (!task.trigger) continue;
      const failed = new AbortController();
      const subscription = AbortSignal.any([signal, failed.signal]);
      try {
        task.trigger(() => submit(task, subscription), subscription);
      } catch (error) {
        failed.abort();
        console.error('无法订阅任务触发条件', task.name, error);
      }
    }
    await Promise.all([watchPlans(definitions, runtime, clock), runPending(definitions, runtime)]);
  } finally {
    await Promise.allSettled(submissions);
  }
}

export function createTasksModule(tasks: readonly TaskDefinition[], { clock = systemClock }: { clock?: TaskClock } = {}): ProductModule {
  const definitions = new Map<string, TaskDefinition>();
  for (const definition of tasks) {
    const { name, safeToRetry, trigger, run } = definition;
    if (!name.trim() || definitions.has(name)) throw new Error('无效或重复的任务名称：' + name);
    if ((trigger !== undefined && typeof trigger !== 'function') || typeof run !== 'function') throw new Error('无效的任务函数或触发条件：' + name);
    definitions.set(name, { name, safeToRetry, trigger, run });
  }

  const plans = planOperations(definitions, clock);
  return {
    id: 'tasks',
    models: [Runs, Plans],
    afterRestore(use) {
      const runs = use(Runs);
      runs.update({ status: RunStatus.Pending }, { status: RunStatus.Skipped });
      runs.update({ status: RunStatus.Running }, { status: RunStatus.Unconfirmed });
      restorePlans(use, clock.now());
    },
    management: Object.keys(plans),
    operations: {
      ...plans,
      list(_, use) {
        return use(Runs).get({}).map(({ $ref, name, status }) => ({ id: $ref, name, status }));
      },
    },
    background: runtime => schedule(definitions, runtime, clock),
  };
}
