import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';

export default function config(phase: string): NextConfig {
  return { output: 'standalone', outputFileTracingRoot: __dirname, experimental: { cpus: 2 },
    distDir: phase === PHASE_DEVELOPMENT_SERVER ? '.next-dev' : '.next' };
}
