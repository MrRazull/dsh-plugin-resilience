import type { Context } from '@deepseek-ai/cordis';
import type z from '@deepseek-ai/schemastery';
import type { LlmFailure } from '@deepseek-ai/dsh-llm';
import type { WebSearchProvider, WebSearchRequest, WebSearchResult } from '@deepseek-ai/dsh-web';

export interface RateLimitConfig {
  enabled?: boolean;
  requestsPerMinute?: number;
  burst?: number;
  maxConcurrent?: number;
  scope?: 'global' | 'provider';
}
export interface RetryConfig {
  enabled?: boolean;
  maxRetries?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  respectRetryAfter?: boolean;
}
export interface SearchConfig {
  enabled?: boolean;
  providerId?: string;
  endpoint?: string;
  timeoutMs?: number;
}
export interface Config {
  rateLimit?: RateLimitConfig;
  retry?: RetryConfig;
  search?: SearchConfig;
}
export declare const name = "dsh-plugin-resilience";
export declare const inject: string[];
export declare const SETTINGS_NAMESPACE = "dsh-resilience";
export declare const Config: z<Config>;
export declare class TokenBucketLimiter {
  constructor(config: Required<Omit<RateLimitConfig, 'enabled'>>, now?: () => number);
  acquire(key: string, signal?: AbortSignal): Promise<() => void>;
  reconfigure(config: Required<Omit<RateLimitConfig, 'enabled'>> & { enabled?: boolean }): void;
  dispose(reason?: Error): void;
}
export declare function isRetryableFailure(failure: LlmFailure): boolean;
export declare function computeRetryDelay(config: Required<Omit<RetryConfig, 'enabled'>>, retry: number, failure: LlmFailure, random?: () => number): number;
export declare function parseBingRss(xml: string): Array<{ url: string; title?: string; snippet?: string; publishedAt?: string }>;
export declare class BingRssSearchProvider implements WebSearchProvider {
  readonly id: string;
  constructor(config: Required<SearchConfig>);
  available(): boolean;
  search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResult>;
}
export declare function apply(ctx: Context, config?: Config): void;
