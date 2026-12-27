import { defineConfig, mergeConfig } from 'vitest/config';
import base from './vitest.config.ts';

/** For `npm run mutation`: without the tests that measure time, which would run for every mutant. */
export default mergeConfig(
  base,
  defineConfig({
    test: { testNamePattern: /^(?!.*(?:\bin time\b|stay fast|grows evenly|million))/u },
  }),
);
