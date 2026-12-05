import { defineModel, InvalidDraft, objectRef, type ProductModule } from '@rain-noyau/extension-contract';

const Selection = defineModel('selection', { id: '' });

export function createThemeModule(options: { themes: readonly string[]; defaultTheme: string }): ProductModule {
  const { themes, defaultTheme } = options;
  const registered = new Set(themes);
  for (const id of registered) {
    if (typeof id !== 'string' || !id.trim() || /\p{Surrogate}/u.test(id)) {
      throw new Error('主题标识须为有效的非空 Unicode 文本');
    }
  }
  if (registered.size !== themes.length) throw new Error('主题标识不能重复');
  if (!registered.has(defaultTheme)) throw new Error('默认主题须在已注册的主题中');
  return {
    id: 'theme',
    models: [Selection],
    observable: ['current'],
    operations: {
      current(_, use) {
        const selected = use(Selection).get({})[0]?.id;
        return registered.has(selected) ? selected : defaultTheme;
      },
      select(id, use) {
        if (typeof id !== 'string' || !registered.has(id)) throw new InvalidDraft('未注册的主题标识');
        const selection = use(Selection);
        const previous = selection.get({})[0];
        if (!previous) selection.create({ id });
        else if (previous.id !== id) selection.update(objectRef(previous), { id });
        return id;
      },
    },
  };
}
