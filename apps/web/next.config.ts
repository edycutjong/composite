import path from 'node:path';
import type { NextConfig } from 'next';

const root = path.resolve(process.cwd(), '../..');
const config: NextConfig = {
  // The engine and guard are TypeScript workspace packages (ESM, '.js' import specifiers) shared with the collector.
  transpilePackages: ['@composite/engine', '@composite/guard'],
  outputFileTracingRoot: root,
  // build/ is public: Next must not write agent files into it (root rule: no AGENTS.md / CLAUDE.md in build/).
  agentRules: false,
  experimental: { agentUpgrade: false },
  // webpack (not Turbopack): the workspace packages import './x.js' for './x.ts' (TS ESM), which needs extensionAlias.
  webpack(cfg) {
    cfg.resolve.extensionAlias = { '.js': ['.ts', '.tsx', '.js'] };
    return cfg;
  },
  poweredByHeader: false,
  async headers() {
    return [{ source: '/(.*)', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'X-Frame-Options', value: 'DENY' },
    ] }];
  },
};
export default config;
