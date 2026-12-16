import type { Model, ModuleAction, Operation, ProductModule } from '@rain-noyau/extension-contract';
import { ModuleObservation } from './observation';

const moduleId = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

export type RegisteredOperation = { transaction: Operation } | { action: ModuleAction };

export interface RegisteredModule {
  operations: Map<string, RegisteredOperation>;
  observation?: ModuleObservation;
  models: Set<Model>;
  snapshotModels: Set<string>;
  registerPush?: ProductModule['registerPush'];
  afterRestore?: ProductModule['afterRestore'];
  id: string;
}

export function registerModules(modules: readonly ProductModule[]) {
  const registry = new Map<string, RegisteredModule>();
  for (const module of modules) {
    if (!moduleId.test(module.id)) throw new Error('无效的模块标识：' + module.id);
    if (module.id === 'system') throw new Error('system 是内置模块的保留标识');
    if (registry.has(module.id)) throw new Error('重复的模块标识：' + module.id);
    const operations = new Map<string, RegisteredOperation>();
    function register(name: string, operation: RegisteredOperation) {
      const handler = 'action' in operation ? operation.action : operation.transaction;
      if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name) || operations.has(name) || typeof handler !== 'function') {
        throw new Error('无效的模块操作：' + module.id + '/' + name);
      }
      operations.set(name, operation);
    }
    for (const [name, transaction] of Object.entries(module.operations)) register(name, { transaction });
    for (const [name, action] of Object.entries(module.actions ?? {})) register(name, { action });
    const models = new Set<Model>();
    const names = new Set<string>();
    for (const model of module.models ?? []) {
      if (!/^[a-z][a-z0-9_]*$/i.test(model.name) || names.has(model.name.toLowerCase())) {
        throw new Error('无效或重复的模型名称：' + model.name);
      }
      names.add(model.name.toLowerCase());
      models.add(model);
    }
    const observable = new Set(module.observable);
    for (const name of observable) {
      const operation = operations.get(name);
      if (!operation || !('transaction' in operation)) throw new Error('未注册的可订阅操作：' + module.id + '/' + name);
    }
    registry.set(module.id, {
      id: module.id, operations, models, snapshotModels: new Set(module.snapshotModels),
      afterRestore: module.afterRestore,
      registerPush: module.id === 'push' ? module.registerPush : undefined,
      observation: observable.size ? new ModuleObservation(observable) : undefined,
    });
  }
  for (const module of modules) {
    for (const id of module.requires ?? []) {
      if (!registry.has(id)) throw new Error(module.id + ' 缺少依赖：' + id);
    }
  }
  return registry;
}
