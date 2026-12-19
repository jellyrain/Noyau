import { callOperation } from '@rain-noyau/extension-contract/client';
import type { ChannelAvailability, ChannelSettings, ChannelStatus, PushDetail, PushRecord, PushRequest, PushRetryResult } from './index.js';

export async function sendPush(input: PushRequest): Promise<PushRecord> {
  return (await callOperation<PushRecord>('push', 'send', input)).data;
}

export async function clearPushHistory(): Promise<number> {
  return (await callOperation<number>('push', 'clearHistory')).data;
}

export async function listPushRecords(filter?: Partial<Pick<PushRequest, 'channel' | 'target'>>): Promise<PushRecord[]> {
  return (await callOperation<PushRecord[]>('push', 'list', filter)).data;
}

export async function getPushDetail(input: { id: string }): Promise<PushDetail> {
  return (await callOperation<PushDetail>('push', 'detail', input)).data;
}

export async function retryPush(input: { id: string; attempts: number }): Promise<PushRetryResult> {
  return (await callOperation<PushRetryResult>('push', 'retry', input)).data;
}

export async function listTaskPushIds(input: { runId: string }): Promise<string[]> {
  return (await callOperation<string[]>('push', 'messagesForTask', input)).data;
}

export async function getPushSourceTask(input: { id: string }): Promise<string | null> {
  return (await callOperation<string | null>('push', 'sourceTask', input)).data;
}

export async function listPushChannels(): Promise<ChannelStatus[]> {
  return (await callOperation<ChannelStatus[]>('push', 'channels')).data;
}

export async function configurePushChannel(input: Omit<ChannelSettings, 'enabled'>): Promise<ChannelSettings> {
  return (await callOperation<ChannelSettings>('push', 'configure', input)).data;
}

export async function setPushChannelEnabled(input: { channel: string; enabled: boolean }): Promise<ChannelSettings> {
  return (await callOperation<ChannelSettings>('push', 'setEnabled', input)).data;
}

export async function testPushConnection(input: { channel: string }): Promise<ChannelAvailability> {
  return (await callOperation<ChannelAvailability>('push', 'testConnection', input)).data;
}

export async function sendTestPush(input: { channel: string; message: string }): Promise<PushRecord> {
  return (await callOperation<PushRecord>('push', 'testSend', input)).data;
}
