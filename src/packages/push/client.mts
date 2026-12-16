import { callOperation } from '@rain-noyau/extension-contract/client';
import type { PushRecord, PushRequest } from './index.js';

export async function sendPush(input: PushRequest): Promise<PushRecord> {
  return (await callOperation<PushRecord>('push', 'send', input)).data;
}

export async function clearPushHistory(): Promise<number> {
  return (await callOperation<number>('push', 'clearHistory')).data;
}

export async function listPushRecords(): Promise<PushRecord[]> {
  return (await callOperation<PushRecord[]>('push', 'list')).data;
}
