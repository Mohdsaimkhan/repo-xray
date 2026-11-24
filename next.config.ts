import type { NextConfig } from 'next';

const config: NextConfig = {
  // Precomputed example analyses are read from disk by the API routes.
  outputFileTracingIncludes: { '/api/**': ['./data/examples/**'] },
};

export default config;
