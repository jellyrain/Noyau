const { join } = require('node:path');
const { defineModel } = require('../../src/packages/extension-contract');

const Check = defineModel('check', { at: 0 });
const updates = {
  id: 'updates',
  models: [Check],
  operations: {
    check(_, use) { return use(Check).create({ at: Date.now() }); },
    list(_, use) { return use(Check).get({}); },
  },
};

exports.readWriteProduct = () => ({
  page: join(__dirname, 'management-page'),
  modules: [updates],
});

exports.managementProduct = scope => ({
  ...exports.readWriteProduct(),
  modules: [{ ...updates, management: ['check'] }],
  managementAccess: scope && { updates: { check: scope } },
});
