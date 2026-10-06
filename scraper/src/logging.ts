import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { LoggerService } from '@nestjs/common';
import pino, { type DestinationStream, type Logger } from 'pino';
import { createStream } from 'rotating-file-stream';

export const requestContext = new AsyncLocalStorage<{ requestId: string }>();
const privateKey = /^(?:password|pass|senha|cookie|cookies|sessionid|csrftoken|token|authorization|secret|api[_-]?key|email|headers|body|payload|credentials)$/i;
const localClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' });

export function saoPauloTimestamp(value: Date): string {
  const parts = Object.fromEntries(localClock.formatToParts(value).map(part => [part.type, part.value]));
  const offset = /^GMT([+-]\d{2}:\d{2})$/.exec(parts.timeZoneName)?.[1] ?? '+00:00';
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}.` +
    `${String(value.getUTCMilliseconds()).padStart(3, '0')}${offset}`;
}

export function sanitizeLog(value: unknown, secrets: string[], seen = new WeakSet<object>(), depth = 0): unknown {
  if (typeof value === 'string') return secrets.filter(s => s.length >= 3).reduce((s, secret) => s.split(secret).join('[redacted]'), value);
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value) || depth > 8) return '[omitted]';
  seen.add(value);
  if (value instanceof Error) return { name: value.name, code: 'code' in value && /^[a-zA-Z0-9_]{1,80}$/.test(String(value.code)) ? value.code : 'operation_failed' };
  if (Array.isArray(value)) return value.map(v => sanitizeLog(v,secrets,seen,depth+1));
  return Object.fromEntries(Object.entries(value).map(([key,item]) => [key, privateKey.test(key) ? '[redacted]' : sanitizeLog(item,secrets,seen,depth+1)]));
}

export function createLogger(destination: DestinationStream, secrets = secretValues()): Logger {
  return pino({ level: process.env.LOG_LEVEL || 'info', base: { service: process.env.OTEL_SERVICE_NAME || 'instagram-scraper' },
    timestamp: () => `,"time":"${saoPauloTimestamp(new Date())}"`,
    formatters: { level: label => ({ level: label }) },
    mixin: () => requestContext.getStore() || {},
    hooks: { logMethod(args, method) { method.apply(this, args.map(arg => sanitizeLog(arg,secrets)) as typeof args); } },
  }, destination);
}

function secretValues(): string[] {
  return ['EMAIL','SENHA','API_KEY','POSTGRES_PASSWORD','GRAFANA_ADMIN_PASSWORD','MONGO_PASSWORD','MONGODB_URI','API_MONGODB_URI','JEV_KEY_ENCRYPTION_SECRET','TYPESAFE_API_KEY'].map(key => process.env[key] || '').filter(Boolean);
}

let root: Logger | undefined;
export function logger(): Logger {
  if (root) return root;
  if (process.env.NODE_ENV === 'test') { root=createLogger({write:()=>undefined});return root; }
  const directory = resolve(process.env.LOG_DIR || './data/logs');
  mkdirSync(directory,{recursive:true});
  const role = process.env.OTEL_SERVICE_NAME === 'instagram-api' ? 'api' : 'scraper';
  const file = createStream((time,index) => !time ? `${role}.log` : `${role}-${new Date(time).toISOString().replace(/[:.]/g,'-')}-${index}.log`,
    { path:directory,size:'10M',interval:'1d',maxFiles:14,mode:0o600 });
  file.on('error', () => process.stderr.write('{"level":"error","service":"instagram-scraper","event":"log_file_unavailable"}\n'));
  root = createLogger(pino.multistream([{stream:process.stdout},{stream:file}]));
  return root;
}

export class NestLogger implements LoggerService {
  log(message: unknown, context?: string) { logger().info({component:context},String(sanitizeLog(message,secretValues()))); }
  error(message: unknown, _trace?: string, context?: string) { logger().error({component:context,error:sanitizeLog(message,secretValues())},'application_error'); }
  warn(message: unknown, context?: string) { logger().warn({component:context},String(sanitizeLog(message,secretValues()))); }
  debug(message: unknown, context?: string) { logger().debug({component:context},String(sanitizeLog(message,secretValues()))); }
  verbose(message: unknown, context?: string) { logger().trace({component:context},String(sanitizeLog(message,secretValues()))); }
  fatal(message: unknown, context?: string) { logger().fatal({component:context,error:sanitizeLog(message,secretValues())},'application_fatal'); }
}
