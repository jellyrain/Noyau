export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface ModuleStore {
  get(key: string): Json | undefined;
  set(key: string, value: Json): void;
  delete(key: string): void;
  entries(): [string, Json][];
}

/** 操作成功后统一提交，抛错或 Promise 被拒绝时整体回滚。 */
export type Operation = (input: unknown, store: ModuleStore) => Json | void | Promise<Json | void>;

export interface ProductModule {
  id: string;
  requires?: readonly string[];
  operations: Readonly<Record<string, Operation>>;
}

export interface ProductEntry {
  page: string;
  modules: readonly ProductModule[];
  /** 单次提交的 JSON 请求体上限，按 UTF-8 字节计。 */
  maxDraftBytes?: number;
}

export class InvalidDraft extends Error {}
