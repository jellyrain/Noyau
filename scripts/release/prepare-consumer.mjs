import { cpSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const artifacts = resolve(process.argv[2]);
const consumer = resolve(process.argv[3]);
const read = path => JSON.parse(readFileSync(path));
const write = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2));
const packages = read(join(artifacts, 'manifest.json'));
const dependencies = {};
const overrides = {};
for (const { name, file } of packages) {
  dependencies[name] = pathToFileURL(join(artifacts, file)).href;
  overrides[name] = '$' + name;
}

mkdirSync(consumer, { recursive: true });
write(join(consumer, 'package.json'), {
  name: 'noyau-release-consumer', private: true, workspaces: ['src/examples/*'],
  dependencies, overrides, devDependencies: read('package.json').devDependencies,
});
cpSync('tsconfig.base.json', join(consumer, 'tsconfig.base.json'));
cpSync('src/examples', join(consumer, 'src/examples'), {
  recursive: true, filter: path => !['node_modules', 'dist'].includes(basename(path)) && !path.endsWith('.tsbuildinfo'),
});
for (const file of globSync('src/examples/*/package.json', { cwd: consumer })) {
  const path = join(consumer, file);
  const manifest = read(path);
  for (const [name, version] of Object.entries(manifest.dependencies ?? {})) {
    manifest.dependencies[name] = version.replace(/^workspace:/, '');
  }
  write(path, manifest);
}
const tsconfig = join(consumer, 'src/examples/notes/tsconfig.json');
const { references, ...notesConfig } = read(tsconfig);
write(tsconfig, notesConfig);
cpSync('tests/notes.test.cjs', join(consumer, 'tests/notes.test.cjs'));
cpSync('tests/transfer.test.cjs', join(consumer, 'tests/transfer.test.cjs'));
cpSync('tests/fixtures', join(consumer, 'tests/fixtures'), { recursive: true });
