const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { defineModel, InvalidDraft } = require('../../packages/extension-contract');
const { createTasksModule, taskHistoryFields } = require('../../packages/tasks');
const { createPushModule, pushHistoryFields, registerPush } = require('../../packages/push');
const { createTransferModule } = require('../../packages/transfer');

const Check = defineModel('check', { runId: '', checkedAt: 0, result: '' });
const Progress = defineModel('progress', { track: '', version: 0, runId: '' }, { unique: [['track']] });
const Event = defineModel('event', { track: '', version: 0, runId: '' }, { unique: [['track', 'version']] });

const inbox = {
  id: 'inbox',
  availability() { return { available: true }; },
  send({ target, message }, signal, id) {
    console.log('本机收件箱', target, message, id);
    return { status: 'accepted', receipt: target + ' 已收' };
  },
};

function createChecks(channel, backup) {
  return {
    id: 'checks',
    models: [Check, Progress, Event],
    management: ['save', 'list', 'updates'],
    operations: {
      save({ releases = [], ...check }, use) {
        const { runId } = check;
        if (use(Check).count({ runId })) return;
        use(Check).create(check);
        for (const { track, version } of releases) {
          const entry = { track, version, runId };
          use(Progress).upsert(['track'], entry);
          if (version <= 1) continue;
          const event = use(Event).insertIgnore(['track', 'version'], entry);
          if (event.status !== 'created') continue;
          for (const target of ['开发组', '测试组']) {
            registerPush(use, {
              channel, target, dedupKey: track + '/' + version,
              message: track + ' ' + version + ' 已发布',
            });
          }
        }
      },
      list(_, use) { return use(Check).get({}, { orderBy: { checkedAt: 'desc' } }); },
      updates(_, use) {
        return {
          ...(backup && { backup: true }),
          progress: use(Progress).get({}, { orderBy: { track: 'asc' } }),
          events: use(Event).get({}, { orderBy: { version: 'desc', track: 'asc' } }),
        };
      },
    },
  };
}

function localRelease() {
  return JSON.parse(readFileSync(join(__dirname, 'release.json'), 'utf8'));
}

function backup(file) {
  const tags = ['检查历史'];
  const version = { track: tags, version: tags, runId: tags };
  const transfer = createTransferModule({
    product: 'plans', file, defaultTags: tags, confirmImport: true,
    fields: {
      ...taskHistoryFields(tags), ...pushHistoryFields(tags),
      'checks:check': { runId: tags, checkedAt: tags, result: tags },
      'checks:progress': version,
      'checks:event': version,
    },
  });
  return { ...transfer, management: ['export', ...transfer.management] };
}

exports.createPlansProduct = function (clock, { channel = inbox, readRelease = localRelease, backupFile } = {}) {
  const push = createPushModule([channel], { reliable: true });
  const tasks = createTasksModule([{
    name: '检查更新',
    group(input) {
      if (![null, '日常', '预览', '全量'].includes(input)) throw new InvalidDraft('请指定检查范围');
      return '版本';
    },
    merge(waiting, incoming) {
      if (waiting === null || incoming === null) return;
      return waiting === incoming ? waiting : '全量';
    },
    safeToRetry: true,
    async run({ id, input, call, signal, report }) {
      await report({ stage: '读取版本', completed: 0 });
      const { latest, preview } = await readRelease(input, signal);
      const releases = [];
      if (input !== '预览') releases.push({ track: '正式版', version: latest });
      if (input === '预览' || input === '全量') releases.push({ track: '预览版', version: preview });
      const result = releases.map(({ track, version }) => {
        if (version <= 1) return track + '已是最新版本';
        return (track === '正式版' ? '发现新版本 ' : '发现预览版 ') + version;
      }).join('，');
      await call('checks', 'save', { runId: id, checkedAt: clock?.now() ?? Date.now(), result, releases });
      await report({ stage: '已保存检查结果', completed: releases.length, result });
    },
  }], { clock });
  return {
    page: join(__dirname, 'ui'),
    modules: [
      createChecks(channel.id, backupFile), tasks,
      { ...push, management: [...push.management, 'list', 'send'] },
      ...(backupFile ? [backup(backupFile)] : []),
    ],
    managementAccess: {
      checks: { list: 'local', updates: 'local' },
      push: { list: 'local', detail: 'local', messagesForTask: 'local', sourceTask: 'local' },
      ...(backupFile && { transfer: { export: 'local', preview: 'local', cancelImport: 'local', import: 'local' } }),
      tasks: {
        listPlans: 'local', createPlan: 'local', updatePlan: 'local', deletePlan: 'local',
        pausePlan: 'local', enablePlan: 'local', run: 'local', detail: 'local', planHistory: 'local', sourcePlans: 'local',
      },
    },
  };
};
