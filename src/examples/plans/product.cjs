const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { defineModel } = require('../../packages/extension-contract');
const { createTasksModule } = require('../../packages/tasks');

const Check = defineModel('check', { runId: '', checkedAt: 0, result: '' });

exports.createPlansProduct = function (clock) {
  const checks = {
    id: 'checks',
    models: [Check],
    management: ['save', 'list'],
    operations: {
      save(input, use) { use(Check).create(input); },
      list(_, use) { return use(Check).get({}, { orderBy: { checkedAt: 'desc' } }); },
    },
  };
  const tasks = createTasksModule([{
    name: '检查更新',
    async run({ id, call }) {
      const { latest } = JSON.parse(readFileSync(join(__dirname, 'release.json'), 'utf8'));
      const result = latest > 1 ? '发现新版本 ' + latest : '已是最新版本';
      await call('checks', 'save', { runId: id, checkedAt: clock?.now() ?? Date.now(), result });
    },
  }], { clock });
  return {
    page: join(__dirname, 'ui'),
    modules: [checks, tasks],
    managementAccess: {
      checks: { list: 'local' },
      tasks: {
        listPlans: 'local', createPlan: 'local', updatePlan: 'local', deletePlan: 'local',
        pausePlan: 'local', enablePlan: 'local', run: 'local',
      },
    },
  };
};
