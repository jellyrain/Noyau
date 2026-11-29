const { DatabaseSync } = require('node:sqlite');

exports.limitDatabasePages = function (t, pages) {
  const exec = DatabaseSync.prototype.exec;
  return t.mock.method(DatabaseSync.prototype, 'exec', function (sql) {
    exec.call(this, 'PRAGMA max_page_count = ' + pages);
    return exec.call(this, sql);
  }).mock;
};
