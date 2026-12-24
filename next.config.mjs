import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

/**
 * The dev server and `next build` use separate output folders, so building
 * while the dev server runs does not break it.
 *
 * @type {(phase: string) => import('next').NextConfig}
 */
const nextConfig = (phase) => ({
  reactStrictMode: true,
  poweredByHeader: false,
  distDir: phase === PHASE_DEVELOPMENT_SERVER ? '.next-dev' : '.next',
});

export default nextConfig;
