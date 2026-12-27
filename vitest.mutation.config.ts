import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config.ts';

/**
 * For `npm run mutation`: without the slowest tests, which would run for every change. Those of time
 * say nothing about it, and the others find every change without the whole official samples.
 */
export default mergeConfig(
  base,
  defineConfig({
    test: {
      exclude: ['node_modules/**', 'test/official-check.test.ts', 'test/official-reading.test.ts'],
      testNamePattern: /^(?!.*(?:\bin time\b|stay fast|grows evenly|million))/u,
    },
  }),
);
