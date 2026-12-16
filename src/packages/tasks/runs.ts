import { defineModel, type Saved, type UseModel } from '@rain-noyau/extension-contract';

export enum RunStatus {
  Pending = 'pending',
  Running = 'running',
  Completed = 'completed',
  Skipped = 'skipped',
  Unconfirmed = 'unconfirmed',
}

export const Runs = defineModel('run', { name: '', status: RunStatus.Pending });
export type TaskRun = Saved<typeof Runs.defaults>;

export function acceptRun(use: UseModel, name: string) {
  return use(Runs).create({ name, status: RunStatus.Pending }).$ref;
}
