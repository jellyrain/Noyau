export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export type ModelFields = Readonly<Record<string, string | number | boolean | readonly string[]>>;

export interface Model<F extends ModelFields = ModelFields> {
  readonly name: string;
  readonly defaults: F;
}

export function defineModel<F extends ModelFields>(name: string, defaults: F): Model<F> {
  return { name, defaults };
}

type FieldValue<T> = T extends readonly string[] ? string[] :
  T extends string ? string : T extends number ? number : boolean;

type Properties<F extends ModelFields> = { -readonly [K in keyof F]: FieldValue<F[K]> };
export type Saved<F extends ModelFields> = { id: string } & Properties<F>;

export interface FindOptions<F extends ModelFields> {
  where?: { [K in keyof F]?: F[K] extends readonly string[] ? { contains: string } : FieldValue<F[K]> };
  orderBy?: Partial<Record<keyof F | 'id', 'asc' | 'desc'>>;
  limit?: number;
  offset?: number;
}

export interface Collection<F extends ModelFields> {
  get(id: string): Saved<F> | undefined;
  save(value: { id: string } & Partial<Properties<F>>): void;
  find(options?: FindOptions<F>): Saved<F>[];
  remove(id: string): void;
}

export type UseModel = <F extends ModelFields>(model: Model<F>) => Collection<F>;
/** 操作成功后统一提交，抛错或 Promise 被拒绝时整体回滚。 */
export type Operation = (input: unknown, use: UseModel) => Json | void | Promise<Json | void>;

export interface ProductModule {
  id: string;
  requires?: readonly string[];
  models?: readonly Model[];
  operations: Readonly<Record<string, Operation>>;
}

export interface ProductEntry {
  page: string;
  modules: readonly ProductModule[];
  /** 单次提交的 JSON 请求体上限，按 UTF-8 字节计。 */
  maxDraftBytes?: number;
}

export class InvalidDraft extends Error {}
