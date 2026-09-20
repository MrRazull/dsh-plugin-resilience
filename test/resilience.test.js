import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TokenBucketLimiter,
  apply,
  computeRetryDelay,
  isRetryableFailure,
  parseBingRss,
} from '../lib/index.js';
import { apply as applyClient, repeatLast } from '../src/client.js';

test('browser bundle registers itself in the DSH ModuleLoader', async () => {
  let registration;
  globalThis.window = {
    __ModuleLoader__: {
      load(value) {
        registration = value;
      },
    },
  };
  try {
    await import(`../lib/client.js?test=${Date.now()}`);
  } finally {
    delete globalThis.window;
  }
  assert.equal(registration.id, 'dsh-plugin-resilience');
  const client = registration.factory((name) => name === 'react' ? {} : undefined);
  assert.equal(typeof client.apply, 'function');
  assert.deepEqual(client.inject, ['commandUi', 'sessions', 'uiConversation', 'conversation', 'slots', 'settingsScope']);
});

test('registers a Resilience page in DSH Settings', () => {
  let section;
  const settings = {};
  const ctx = {
    slots: {
      inject(name, callback) {
        assert.equal(name, 'settings.section');
        return callback();
      },
      register(options, component) {
        section = { options, component };
        return () => {};
      },
    },
    settingsScope: {
      bind(spec) {
        assert.deepEqual(spec, { namespace: 'dsh-resilience' });
        return settings;
      },
    },
    inject(deps, callback) {
      if (deps.every((dependency) => this[dependency] !== undefined)) callback(this);
    },
  };
  applyClient(ctx);
  assert.equal(section.options.id, 'resilience');
  assert.equal(section.options.label, 'Resilience');
  assert.equal(typeof section.component, 'function');
});

test('registers visible manual retry beside the composer', () => {
  let button;
  const ctx = {
    slots: {
      inject(name, callback) {
        if (name === 'conversation.composer.dock') callback();
      },
      register(options, component) {
        button = { options, component };
        return () => {};
      },
    },
    sessions: { list: {} },
    uiConversation: {},
    conversation: {},
    inject(deps, callback) {
      if (deps.every((dependency) => this[dependency] !== undefined)) callback(this);
    },
  };
  applyClient(ctx);
  assert.equal(button.options.name, 'conversation.composer.dock');
  assert.equal(button.options.id, 'resilience-retry');
  const element = button.component({ sessionId: 'session-1' });
  assert.equal(element.props.sessionId, 'session-1');
  assert.equal(typeof element.props.repeat, 'function');
});

test('force retry cancels an active turn before resending its last text', async () => {
  const calls = [];
  const conversation = {
    input: { for: () => ({ notify() {} }) },
    cancel: async () => { calls.push('cancel'); },
    send: async (text) => { calls.push(text); },
  };
  const ctx = {
    sessions: {
      list: { getSnapshot: () => ({ byId: { 'session-1': { running: true } } }) },
      scope: () => ({ conversation }),
    },
    uiConversation: {
      binding: () => ({ target: () => ({ getSnapshot: () => ({
        legacy: { nodes: [{ kind: 'user', content: [{ type: 'text', text: 'повтори сразу' }] }] },
      }) }) }),
    },
  };
  await repeatLast(ctx, 'session-1', true);
  assert.deepEqual(calls, ['cancel', 'повтори сразу']);
});

test('registers /retry and resends the latest text message', async () => {
  let contribution;
  let sent;
  const notices = [];
  const agentScope = {
    conversation: {
      input: { for: () => ({ notify: (level, text) => notices.push({ level, text }) }) },
      send: async (text) => { sent = text; },
    },
  };
  const ctx = {
    commandUi: {
      register(value) {
        contribution = value;
        return () => {};
      },
    },
    sessions: { scope: () => agentScope },
    uiConversation: {
      binding: () => ({
        target: () => ({
          getSnapshot: () => ({
            legacy: {
              nodes: [
                { kind: 'user', content: [{ type: 'text', text: 'первый' }] },
                { kind: 'assistant', blocks: [] },
                { kind: 'user', content: [{ type: 'text', text: 'повтори меня' }] },
                { kind: 'turn-error', code: 'RATE_LIMIT' },
              ],
            },
          }),
        }),
      }),
    },
    conversation: agentScope.conversation,
    inject(deps, callback) {
      if (deps.every((dependency) => this[dependency] !== undefined)) callback(this);
    },
    effect(factory) { return factory(); },
  };
  applyClient(ctx);
  assert.equal(contribution.name, 'retry');
  contribution.ui.run({ sessionId: 'session-1' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent, 'повтори меня');
  assert.deepEqual(notices, []);
});

test('owns an overload retry and stops after the configured budget', async () => {
  const listeners = new Map();
  const disposers = [];
  const ctx = {
    on(name, listener, options) {
      listeners.set(name, { listener, options });
      return () => listeners.delete(name);
    },
    effect(factory) {
      const dispose = factory();
      if (typeof dispose === 'function') disposers.push(dispose);
      return dispose;
    },
    inject() {},
    web: { registerSearchProvider() {} },
  };
  apply(ctx, {
    rateLimit: { enabled: false },
    retry: {
      enabled: true,
      maxRetries: 1,
      initialDelayMs: 0,
      maxDelayMs: 1,
      jitterRatio: 0,
      respectRetryAfter: false,
    },
    search: { enabled: false },
  });
  const registration = listeners.get('agent/request-error');
  assert.equal(registration.options.prepend, true);
  const events = [];
  const agent = { session: { append: (type, data) => events.push({ type, data }) } };
  let downstreamCalls = 0;
  const payload = {
    agent,
    turn: 1,
    step: 1,
    provider: 'glm',
    failure: { code: 'RATE_LIMIT', status: 429, message: 'model overloaded' },
    signal: new AbortController().signal,
  };
  assert.deepEqual(await registration.listener(payload, () => { downstreamCalls += 1; }), { kind: 'retry' });
  assert.equal(events[0].type, 'llm/retry');
  assert.equal(events[1].type, 'llm/retry-started');
  assert.equal(events[0].data.maxRetries, 1);
  assert.equal(await registration.listener(payload, () => { downstreamCalls += 1; }), undefined);
  assert.equal(downstreamCalls, 0);
  for (const dispose of disposers) dispose();
});

test('classifies 429 and overloaded failures', () => {
  assert.equal(isRetryableFailure({ code: 'PI_AI_ERROR', status: 429, message: 'model overloaded' }), true);
  assert.equal(isRetryableFailure({ code: 'PI_AI_ERROR', message: '429 model glm-5-3 is overloaded' }), true);
  assert.equal(isRetryableFailure({ code: 'AUTH', status: 401, message: 'bad key' }), false);
});

test('computes bounded exponential retry delays and honors Retry-After', () => {
  const config = {
    maxRetries: 6,
    initialDelayMs: 5000,
    maxDelayMs: 60000,
    jitterRatio: 0,
    respectRetryAfter: true,
  };
  assert.equal(computeRetryDelay(config, 1, {}, () => 0.5), 5000);
  assert.equal(computeRetryDelay(config, 4, {}, () => 0.5), 40000);
  assert.equal(computeRetryDelay(config, 8, {}, () => 0.5), 60000);
  assert.equal(computeRetryDelay(config, 1, { providerRetryAfterMs: 12000 }, () => 0.5), 12000);
});

test('parses and deduplicates Bing RSS sources', () => {
  const xml = `<?xml version="1.0"?><rss><channel>
    <item><title><![CDATA[One &amp; Two]]></title><link>https://example.com/a</link><description>Alpha</description></item>
    <item><title>Duplicate</title><link>https://example.com/a</link><description>Beta</description></item>
    <item><title>Three</title><link>https://example.org/b</link><description><![CDATA[<b>Gamma</b>]]></description></item>
  </channel></rss>`;
  const sources = parseBingRss(xml);
  assert.equal(sources.length, 2);
  assert.deepEqual(sources[0], { url: 'https://example.com/a', title: 'One & Two', snippet: 'Alpha' });
  assert.equal(sources[1].snippet, 'Gamma');
});

test('token bucket enforces concurrency and releases queued callers', async () => {
  const limiter = new TokenBucketLimiter({
    requestsPerMinute: 60000,
    burst: 2,
    maxConcurrent: 1,
    scope: 'provider',
  });
  const releaseFirst = await limiter.acquire('glm');
  let secondStarted = false;
  const second = limiter.acquire('glm').then((release) => {
    secondStarted = true;
    release();
  });
  await Promise.resolve();
  assert.equal(secondStarted, false);
  releaseFirst();
  await second;
  assert.equal(secondStarted, true);
  limiter.dispose();
});

test('DSH settings update retry and search behavior live', async () => {
  const listeners = new Map();
  let settingsHooks;
  let searchProvider;
  let source = {
    rateLimit: { enabled: false, requestsPerMinute: 12, burst: 2, maxConcurrent: 2, scope: 'provider' },
    retry: { enabled: true, maxRetries: 1, initialDelayMs: 0, maxDelayMs: 1, jitterRatio: 0, respectRetryAfter: false },
    search: { enabled: true, providerId: 'resilience-bing', endpoint: 'https://www.bing.com/search', timeoutMs: 30000 },
  };
  const ctx = {
    on(name, listener) { listeners.set(name, listener); },
    effect(factory) { return factory(); },
    inject(deps, callback) {
      if (deps.includes('settings')) callback({
        settings: {
          installSection(_owner, ns, _schema, _entry, hooks) {
            assert.equal(ns, 'dsh-resilience');
            settingsHooks = hooks;
            hooks.setSource(() => source);
            hooks.onChange();
          },
        },
      });
    },
    web: { registerSearchProvider(provider) { searchProvider = provider; } },
  };
  apply(ctx, source);
  assert.equal(searchProvider.available(), true);

  source = {
    ...source,
    retry: { ...source.retry, enabled: false },
    search: { ...source.search, enabled: false },
  };
  settingsHooks.onChange();
  assert.equal(searchProvider.available(), false);

  let downstream = 0;
  const result = await listeners.get('agent/request-error')({
    failure: { status: 429, message: 'overloaded' },
  }, () => { downstream += 1; return 'downstream'; });
  assert.equal(result, 'downstream');
  assert.equal(downstream, 1);
});
