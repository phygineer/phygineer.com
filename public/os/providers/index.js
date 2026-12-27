/* The models a person can choose from, and where their keys are kept. */
import { KV } from '../keys.js';
import { ANTHROPIC_KEY, createAnthropicProvider } from './anthropic.js';
import { createLocalProvider } from './local.js';
import { SERVICES, createServiceProvider, serviceKey } from './openai.js';

export { ANTHROPIC_KEY } from './anthropic.js';
export { SECRET_PREFIX, redactSecrets } from './shared.js';

/** One stored credential. Only this module reads or writes it. */
export function createSecret(store, key) {
  return {
    get: async () => (await store.get(KV, key)) || null,
    set: (value) => store.set(KV, key, value),
    clear: () => store.delete(KV, key),
  };
}

const DEFAULT_MODEL = 'ai:default';

/**
 * `extra` adds providers, such as the scripted demo. Returns { list(), get(id), getDefault(), setDefault(choice), changed(), subscribe(fn) }.
 * The default, { providerId, modelId }, is what a project uses until a person chooses for it.
 */
export function createProviderRegistry({ store, extra = [], anthropic, local, services } = {}) {
  const listeners = new Set();
  const emit = () => { for (const fn of [...listeners]) fn(); };
  const providers = [
    anthropic ?? createAnthropicProvider({ secrets: createSecret(store, ANTHROPIC_KEY) }),
    ...(services ?? SERVICES.map((service) => createServiceProvider(service, {
      secrets: createSecret(store, serviceKey(service.id)), saved: createSecret(store, `models:${service.id}`),
    }))),
    local ?? createLocalProvider(),
    ...extra,
  ];
  for (const provider of providers) provider.subscribe?.(emit);
  let chosen = null;
  void Promise.resolve(store?.get(KV, DEFAULT_MODEL)).then((saved) => {
    if (chosen || typeof saved?.providerId !== 'string') return;
    chosen = saved;
    emit();
  }).catch(() => {});
  return {
    getDefault: () => chosen,
    async setDefault({ providerId, modelId = null }) {
      chosen = { providerId, modelId };
      emit();
      await store?.set(KV, DEFAULT_MODEL, chosen);
    },
    list: () => [...providers],
    get: (id) => providers.find((provider) => provider.describe().id === id) ?? null,
    changed: emit,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
