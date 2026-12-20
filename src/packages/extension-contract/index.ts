export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export const operationOutcomeHeader = 'noyau-operation-outcome';

type Scalar = string | number | boolean;
export type JsonField = { readonly kind: 'json'; readonly value: NonNullable<Json> };
type ModelField = Scalar | readonly string[] | JsonField;
export type NullableField<T extends ModelField> = { readonly kind: 'nullable'; readonly value: T };

export function json(value: NonNullable<Json>): JsonField {
  return { kind: 'json', value };
}

export function nullable<T extends ModelField>(value: T): NullableField<T> {
  return { kind: 'nullable', value };
}

export type ModelFields = Readonly<Record<string, ModelField | NullableField<ModelField>>>;

export interface Model<F extends ModelFields = ModelFields> {
  readonly name: string;
  readonly defaults: F;
  readonly unique?: readonly (readonly string[])[];
}

export type KeyField<F extends ModelFields> = {
  [K in keyof F]: F[K] extends string | number | boolean ? K : never
}[keyof F] & string;

export function defineModel<F extends ModelFields>(name: string, defaults: F,
  options?: { unique?: readonly (readonly KeyField<F>[])[] }): Model<F> {
  return options?.unique === undefined ? { name, defaults } : { name, defaults, unique: options.unique };
}

type FieldValue<T> = T extends NullableField<infer V> ? FieldValue<V> | null :
  T extends JsonField ? NonNullable<Json> :
  T extends readonly string[] ? string[] :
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

type RangeFilter<T> = { gt?: T; gte?: T; lt?: T; lte?: T };
type FieldFilter<T> = T extends NullableField<infer V> ? FieldFilter<V> | null :
  T extends JsonField ? never :
  T extends readonly string[] ? readonly string[] | { contains: string } :
  T extends string ? string | RangeFilter<string> | { contains: string; ignoreCase?: boolean } :
  T extends number ? number | RangeFilter<number> : boolean;

export type Where<F extends ModelFields> = {
  [K in keyof F]?: FieldFilter<F[K]>;
} & Partial<ObjectRef>;

export interface GetOptions<F extends ModelFields> {
  orderBy?: Partial<Record<keyof F, 'asc' | 'desc'>>;
  limit?: number;
  offset?: number;
}

export type BatchWrite<F extends ModelFields> =
  | { operation: 'create'; fields: Partial<Properties<F>> }
  | { operation: 'upsert' | 'insertIgnore'; key: readonly KeyField<F>[]; fields: Partial<Properties<F>> };

export interface Collection<F extends ModelFields> {
  batch(items: readonly BatchWrite<F>[]): { status: 'created' | 'updated' | 'skipped'; record: Saved<F> }[];
  create(fields: Partial<Properties<F>>): Saved<F>;
  upsert(key: readonly KeyField<F>[], fields: Partial<Properties<F>>): { status: 'created' | 'updated'; record: Saved<F> };
  insertIgnore(key: readonly KeyField<F>[], fields: Partial<Properties<F>>): { status: 'created' | 'skipped'; record: Saved<F> };
  get(where: Where<F>, options?: GetOptions<F>): Saved<F>[];
  count(where: Where<F>): number;
  update(where: Where<F>, changes: Partial<Properties<F>>): number;
  remove(where: Where<F>): number;
}

export interface UseModel {
  <F extends ModelFields>(model: Model<F>): Collection<F>;
  registerPush?(input: Json): Json;
}
export interface SnapshotRecord {
  model: string;
  ref: string;
  fields: Record<string, Json>;
}

export type RestoreEffect = 'skipTask' | 'skipMessage' | 'reschedulePlan' | { credentialRef: string };

export interface CredentialEntry {
  ref: string;
  value: string;
}

export interface CredentialRestore {
  file: string;
  entries: { ref: string; nonce: Uint8Array; ciphertext: Uint8Array; tag: Uint8Array }[];
}

export interface ModelSnapshot {
  selectedFile?: string | null;
  previewRestore?(record: SnapshotRecord, converted?: boolean): RestoreEffect | undefined;
  validateReplacement?(records: Iterable<SnapshotRecord>): void;
  previewReplacement?(file: string, version: string): { token: string; models: Record<string, number>; files: string[] };
  confirmReplacement?(token: string, recheck?: (file: string, version: string) => void): { file: string; version: string };
  cancelReplacement?(token: string): void;
  withAttachments?(records: Iterable<SnapshotRecord>): Iterable<SnapshotRecord>;
  previewCredentials?(entries: unknown): string[];
  restoreCredentials?(entries: unknown): Promise<void>;
  exportCredentials?(refs: string[]): Promise<CredentialEntry[]>;
  keyFields(model: string): readonly string[];
  read(model: string): Iterable<SnapshotRecord>;
  restoreIntoEmpty(): (record: SnapshotRecord) => void;
  replaceAll(): (record: SnapshotRecord) => void;
}

export type Operation = (input: unknown, use: UseModel, snapshot?: ModelSnapshot) => Json | void | Promise<Json | void>;

export interface ModuleRuntime {
  readonly directory: string;
  readonly signal: AbortSignal;
  readonly shutdownSignal?: AbortSignal;
  changes(): AsyncIterable<void>;
  transaction<T>(run: (use: UseModel) => T | Promise<T>): Promise<T>;
  call(module: string, operation: string, input?: Json, runId?: string): Promise<Json | void>;
}

export type ActionContext = Pick<ModuleRuntime, 'directory' | 'signal' | 'transaction'> & {
  readonly host?: 'desktop' | 'server';
  readonly page?: string;
  readonly verificationPage?: string;
  readDiagnostics?(input: unknown): Promise<Record<string, Json>>;
  canUpdateInPlace?(product: string, version: string): boolean;
};
export type ModuleAction = (input: unknown, context: ActionContext) => Json | void | Promise<Json | void>;

export interface ProductModule {
  id: string;
  requires?: readonly string[];
  models?: readonly Model[];
  snapshotModels?: readonly string[];
  allowEmptyImport?: boolean;
  attachmentFields?: Readonly<Record<string, readonly string[]>>;
  verifyAttachment?(digest: string, content: string): void;
  previewCredentials?(entries: unknown): string[];
  prepareCredentials?(entries: unknown, use: UseModel): Promise<CredentialRestore>;
  exportCredentials?(refs: string[], use: UseModel): Promise<CredentialEntry[]>;
  registerPush?(input: Json, use: UseModel, runId?: string): Json;
  previewRestore?(record: SnapshotRecord, converted?: boolean): RestoreEffect | undefined;
  afterRestore?(use: UseModel): void | Promise<void>;
  scheduleRestoredPlans?(use: UseModel): undefined;
  operations: Readonly<Record<string, Operation>>;
  actions?: Readonly<Record<string, ModuleAction>>;
  management?: readonly string[];
  observable?: readonly string[];
  observableInputs?: readonly string[];
  background?(runtime: ModuleRuntime): Promise<void>;
}

export type ManagementAccess = 'background' | 'local' | 'guest';

export type MigrationCollection<F extends ModelFields> = Pick<Collection<F>, 'get' | 'count' | 'update' | 'remove'>;
export type MigrationStep = (directory: string,
  use: <F extends ModelFields>(moduleId: string, model: Model<F>) => MigrationCollection<F>) => undefined;

export interface ProductEntry {
  page: string;
  verificationPage?: string;
  modules: readonly ProductModule[];
  managementAccess?: Readonly<Record<string, Readonly<Record<string, ManagementAccess>>>>;
  maxDraftBytes?: number;
  migration?: {
    version: number;
    additionalBytes?: number;
    steps?: Readonly<Record<number, MigrationStep>>;
    validate(directory: string): undefined;
  };
}

export class InvalidDraft extends Error {}

export class NonEmptyDirectory extends InvalidDraft {}
