import { randomUUID } from 'node:crypto';
import z from '@deepseek-ai/schemastery';

export const name = 'dsh-plugin-resilience';
export const inject = ['llm', 'web'];
export const SETTINGS_NAMESPACE = 'dsh-resilience';

// Схема конфигурации одновременно задаёт значения по умолчанию и проверяет
// пользовательские значения, которые DSH читает из cordis.patch.yml.
const RateLimitConfig = z.object({
  enabled: z.boolean().default(true),
  requestsPerMinute: z.number().min(1).default(12),
  burst: z.number().min(1).default(2),
  maxConcurrent: z.number().min(1).default(2),
  scope: z.union(['global', 'provider']).default('provider'),
});

const RetryConfig = z.object({
  enabled: z.boolean().default(true),
  maxRetries: z.number().min(0).default(6),
  initialDelayMs: z.number().min(0).default(5000),
  maxDelayMs: z.number().min(1).default(60000),
  jitterRatio: z.number().min(0).max(1).default(0.15),
  respectRetryAfter: z.boolean().default(true),
});

const SearchConfig = z.object({
  enabled: z.boolean().default(true),
  providerId: z.string().default('resilience-bing'),
  endpoint: z.string().default('https://www.bing.com/search'),
  timeoutMs: z.number().min(1000).default(30000),
});

export const Config = z.object({
  rateLimit: RateLimitConfig,
  retry: RetryConfig,
  search: SearchConfig,
});

function abortError(reason) {
  if (reason instanceof Error) return reason;
  return new DOMException('The operation was aborted', 'AbortError');
}

function cancellableDelay(delayMs, signal) {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, delayMs);
    function onAbort() {
      clearTimeout(timer);
      resolve(false);
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function webProviderError(message, cause) {
  const error = new Error(message, cause === undefined ? undefined : { cause });
  error.code = 'WEB_PROVIDER_FAILURE';
  return error;
}

export class TokenBucketLimiter {
  constructor(config, now = () => Date.now()) {
    this.config = config;
    this.now = now;
    this.buckets = new Map();
  }

  bucket(key) {
    let bucket = this.buckets.get(key);
    if (bucket === undefined) {
      bucket = {
        tokens: this.config.burst,
        lastRefill: this.now(),
        active: 0,
        queue: [],
        timer: undefined,
      };
      this.buckets.set(key, bucket);
    }
    return bucket;
  }

  refill(bucket) {
    // Token bucket позволяет краткий burst, но удерживает среднюю скорость RPM.
    const now = this.now();
    const elapsed = Math.max(0, now - bucket.lastRefill);
    bucket.tokens = Math.min(
      this.config.burst,
      bucket.tokens + elapsed * this.config.requestsPerMinute / 60000,
    );
    bucket.lastRefill = now;
  }

  acquire(key, signal) {
    if (signal?.aborted) return Promise.reject(abortError(signal.reason));
    const bucket = this.bucket(key);
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject, signal, onAbort: undefined };
      entry.onAbort = () => {
        const index = bucket.queue.indexOf(entry);
        if (index !== -1) bucket.queue.splice(index, 1);
        reject(abortError(signal.reason));
        this.drain(key, bucket);
      };
      signal?.addEventListener('abort', entry.onAbort, { once: true });
      bucket.queue.push(entry);
      this.drain(key, bucket);
    });
  }

  drain(key, bucket) {
    if (bucket.timer !== undefined) {
      clearTimeout(bucket.timer);
      bucket.timer = undefined;
    }
    this.refill(bucket);
    while (
      bucket.queue.length > 0 &&
      bucket.active < this.config.maxConcurrent &&
      bucket.tokens >= 1
    ) {
      const entry = bucket.queue.shift();
      entry.signal?.removeEventListener('abort', entry.onAbort);
      bucket.tokens -= 1;
      bucket.active += 1;
      let released = false;
      entry.resolve(() => {
        if (released) return;
        released = true;
        bucket.active -= 1;
        this.drain(key, bucket);
      });
    }
    if (
      bucket.queue.length > 0 &&
      bucket.active < this.config.maxConcurrent &&
      bucket.tokens < 1
    ) {
      const missing = 1 - bucket.tokens;
      const waitMs = Math.max(1, Math.ceil(missing * 60000 / this.config.requestsPerMinute));
      bucket.timer = setTimeout(() => {
        bucket.timer = undefined;
        this.drain(key, bucket);
      }, waitMs);
      bucket.timer.unref?.();
    }
    if (bucket.queue.length === 0 && bucket.active === 0 && bucket.tokens >= this.config.burst) {
      this.buckets.delete(key);
    }
  }

  reconfigure(config) {
    this.config = config;
    for (const [key, bucket] of this.buckets) this.drain(key, bucket);
  }

  dispose(reason = new Error('rate limiter disposed')) {
    for (const bucket of this.buckets.values()) {
      if (bucket.timer !== undefined) clearTimeout(bucket.timer);
      for (const entry of bucket.queue.splice(0)) {
        entry.signal?.removeEventListener('abort', entry.onAbort);
        entry.reject(reason);
      }
    }
    this.buckets.clear();
  }
}

export function isRetryableFailure(failure) {
  // Некоторые провайдеры присылают только текст ошибки без структурного кода,
  // поэтому перегрузка GLM вида "model ... is overloaded" тоже распознаётся.
  if (failure?.status === 429) return true;
  if (['RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'EMPTY_RESPONSE'].includes(failure?.code)) return true;
  const message = String(failure?.message ?? '');
  return /\b429\b|overload(?:ed)?|rate[ _-]?limit|too many requests/i.test(message);
}

export function computeRetryDelay(config, retry, failure, random = Math.random) {
  if (
    config.respectRetryAfter &&
    Number.isFinite(failure?.providerRetryAfterMs) &&
    failure.providerRetryAfterMs > 0
  ) {
    return Math.min(config.maxDelayMs, Math.round(failure.providerRetryAfterMs));
  }
  // Экспоненциальная пауза: initial, initial*2, initial*4 ... до maxDelayMs.
  // Jitter разводит во времени несколько клиентов, повторяющих запрос вместе.
  const base = Math.min(config.maxDelayMs, config.initialDelayMs * 2 ** Math.max(0, retry - 1));
  const jitter = base * config.jitterRatio * (random() * 2 - 1);
  return Math.max(0, Math.min(config.maxDelayMs, Math.round(base + jitter)));
}

function decodeXml(value) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function stripTags(value) {
  return decodeXml(value).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function element(item, tag) {
  const match = item.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return match ? stripTags(match[1]) : undefined;
}

export function parseBingRss(xml) {
  const items = xml.match(/<item>[\s\S]*?<\/item>/gi) ?? [];
  const sources = [];
  const seen = new Set();
  for (const item of items) {
    const url = element(item, 'link');
    if (!url || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    const title = element(item, 'title');
    const snippet = element(item, 'description');
    const publishedRaw = element(item, 'pubDate');
    const publishedMs = publishedRaw ? Date.parse(publishedRaw) : Number.NaN;
    sources.push({
      url,
      ...(title ? { title } : {}),
      ...(snippet ? { snippet } : {}),
      ...(Number.isFinite(publishedMs) ? { publishedAt: new Date(publishedMs).toISOString() } : {}),
    });
  }
  return sources;
}

export class BingRssSearchProvider {
  constructor(config) {
    this.id = config.providerId;
    this.config = config;
  }

  available() {
    return this.config.enabled;
  }

  async search(request, signal) {
    // RSS-выдача Bing не требует отдельного API-ключа. Модель получает обычный
    // список источников и дальше работает с ним через штатные инструменты DSH.
    const url = new URL(this.config.endpoint);
    url.searchParams.set('q', request.query);
    url.searchParams.set('format', 'rss');
    const timeout = AbortSignal.timeout(this.config.timeoutMs);
    const fused = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let response;
    try {
      response = await fetch(url, {
        signal: fused,
        headers: {
          accept: 'application/rss+xml, application/xml, text/xml',
          'user-agent': 'Mozilla/5.0 (compatible; DSH-Resilience/0.1)',
        },
        redirect: 'follow',
      });
    } catch (cause) {
      throw webProviderError('web search request failed', cause);
    }
    if (!response.ok) {
      throw webProviderError(`web search returned HTTP ${response.status}`);
    }
    const xml = await response.text();
    const sources = parseBingRss(xml);
    if (sources.length === 0) {
      throw webProviderError('web search returned no parseable sources');
    }
    return {
      sources: request.maxResults ? sources.slice(0, request.maxResults) : sources,
      truncated: request.maxResults !== undefined && sources.length > request.maxResults,
    };
  }
}

export function apply(ctx, rawConfig = {}) {
  // Значения ниже дублируют схему как безопасный fallback для версий DSH,
  // которые передают в apply частично заполненную конфигурацию.
  const rateLimit = {
    enabled: rawConfig.rateLimit?.enabled ?? true,
    requestsPerMinute: rawConfig.rateLimit?.requestsPerMinute ?? 12,
    burst: rawConfig.rateLimit?.burst ?? 2,
    maxConcurrent: rawConfig.rateLimit?.maxConcurrent ?? 2,
    scope: rawConfig.rateLimit?.scope ?? 'provider',
  };
  const retry = {
    enabled: rawConfig.retry?.enabled ?? true,
    maxRetries: rawConfig.retry?.maxRetries ?? 6,
    initialDelayMs: rawConfig.retry?.initialDelayMs ?? 5000,
    maxDelayMs: rawConfig.retry?.maxDelayMs ?? 60000,
    jitterRatio: rawConfig.retry?.jitterRatio ?? 0.15,
    respectRetryAfter: rawConfig.retry?.respectRetryAfter ?? true,
  };
  const search = {
    enabled: rawConfig.search?.enabled ?? true,
    providerId: rawConfig.search?.providerId ?? 'resilience-bing',
    endpoint: rawConfig.search?.endpoint ?? 'https://www.bing.com/search',
    timeoutMs: rawConfig.search?.timeoutMs ?? 30000,
  };

  const lifetime = new AbortController();
  const limiter = new TokenBucketLimiter(rateLimit);
  const attemptsByAgent = new WeakMap();

  // Settings DSH накладываются поверх cordis.patch.yml и применяются без
  // перезапуска. Если settings-провайдер отсутствует, остаётся YAML-конфигурация.
  let configSource = () => ({ rateLimit, retry, search });
  const refreshConfig = () => {
    const next = configSource();
    Object.assign(rateLimit, next.rateLimit);
    Object.assign(retry, next.retry);
    Object.assign(search, next.search);
    limiter.reconfigure(rateLimit);
  };
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.settings.installSection(ctx, SETTINGS_NAMESPACE, Config, {
      rateLimit: { ...rateLimit },
      retry: { ...retry },
      search: { ...search },
    }, {
      validate: (value) => {
        if (value.retry.initialDelayMs > value.retry.maxDelayMs) {
          throw new Error('initialDelayMs не может быть больше maxDelayMs');
        }
      },
      setSource: (current) => {
        configSource = current;
      },
      onChange: refreshConfig,
    });
  });

  // Обработчик остаётся подключённым постоянно: enabled можно менять live.
  // prepend гарантирует, что запрос попадёт в очередь до вызова провайдера.
  ctx.on('llm/stream', (options, next) => (async function* limitedStream() {
      if (!rateLimit.enabled) {
        yield* next();
        return;
      }
      const key = rateLimit.scope === 'global' ? 'global' : String(options.provider ?? 'unknown');
      const signal = options.signal
        ? AbortSignal.any([options.signal, lifetime.signal])
        : lifetime.signal;
      const release = await limiter.acquire(key, signal);
      try {
        yield* next();
      } finally {
        release();
      }
  })(), { prepend: true });

  ctx.on('agent/request-error', async (payload, next) => {
      if (!retry.enabled || !isRetryableFailure(payload.failure)) return next();
      let attempts = attemptsByAgent.get(payload.agent);
      if (attempts === undefined) {
        attempts = new Map();
        attemptsByAgent.set(payload.agent, attempts);
      }
      const key = `${payload.turn}:${payload.step}:${payload.provider}`;
      const previous = attempts.get(key);
      const retryNumber = (previous?.retry ?? 0) + 1;
      if (retryNumber > retry.maxRetries) return undefined;
      const retryId = previous?.retryId ?? randomUUID();
      attempts.set(key, { retry: retryNumber, retryId });
      if (attempts.size > 256) {
        const oldest = attempts.keys().next().value;
        if (oldest !== undefined && oldest !== key) attempts.delete(oldest);
      }
      const delayMs = computeRetryDelay(retry, retryNumber, payload.failure);
      // События пишутся в сессию DSH: после перезапуска интерфейс видит историю
      // повторов, а один и тот же сбой не обрабатывается вторым ретраером.
      const policyKey = `dsh-plugin-resilience:v1:${retry.maxRetries}:${retry.initialDelayMs}:${retry.maxDelayMs}:${retry.jitterRatio}`;
      payload.agent.session.append('llm/retry', {
        retryId,
        turn: payload.turn,
        step: payload.step,
        provider: payload.provider,
        mode: 'normal',
        policyKey,
        retry: retryNumber,
        maxRetries: retry.maxRetries,
        delayMs,
        failure: payload.failure,
      });
      const signal = AbortSignal.any([payload.signal, lifetime.signal]);
      if (!await cancellableDelay(delayMs, signal)) return undefined;
      payload.agent.session.append('llm/retry-started', {
        retryId,
        turn: payload.turn,
        step: payload.step,
        retry: retryNumber,
      });
      return { kind: 'retry' };
  }, { prepend: true });

  // Провайдер регистрируется один раз, а available() читает live-флаг enabled.
  // После регистрации выберите этот providerId в секции web конфигурации DSH.
  ctx.web.registerSearchProvider(new BingRssSearchProvider(search));

  ctx.effect(() => () => {
    lifetime.abort(new Error('dsh-plugin-resilience disposed'));
    limiter.dispose();
  }, 'dsh-plugin-resilience: dispose queues and retry waits');
}
