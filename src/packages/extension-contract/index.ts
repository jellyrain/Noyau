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
export type ObjectRef = { readonly $ref: string };
export type Saved<F extends ModelFields> = ObjectRef & Properties<F>;

export function objectRef(value: unknown): ObjectRef {
  if (!value || typeof value !== 'object' || !Object.hasOwn(value, '$ref') ||
      !('$ref' in value) || typeof value.$ref !== 'string' || !value.$ref) {
    throw new InvalidDraft('需要已创建或查询到的对象');
  }
  return { $ref: value.$ref };
}

export type Where<F extends ModelFields> = {
  [K in keyof F]?: F[K] extends readonly string[] ? readonly string[] | { contains: string } : FieldValue<F[K]>;
} & Partial<ObjectRef>;

export interface GetOptions<F extends ModelFields> {
  orderBy?: Partial<Record<keyof F, 'asc' | 'desc'>>;
  limit?: number;
  offset?: number;
}

export interface Collection<F extends ModelFields> {
  create(fields: Partial<Properties<F>>): Saved<F>;
  get(where: Where<F>, options?: GetOptions<F>): Saved<F>[];
  update(where: Where<F>, changes: Partial<Properties<F>>): number;
  remove(where: Where<F>): number;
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
