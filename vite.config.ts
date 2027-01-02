/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { configDefaults } from 'vitest/config'
import { BaseSequencer, type TestSpecification } from 'vitest/node'

// Long simulations run in a separate parallel job in CI. Locally, npm test runs every suite.
const slowTests = [
  "tests/organic-alliances-slow.test.ts",
  "tests/organic-alliances-natural-slow.test.ts",
  "tests/hunt-odds.test.ts",
  "tests/hunt-odds-slow.test.ts"
]
const suite = process.env.RW_TEST_SUITE
if (suite && suite !== 'main' && suite !== 'slow') throw new Error('Unknown RW_TEST_SUITE: ' + suite)
const slowFile = process.env.RW_SLOW_TEST_FILE

class SlowTestsFirst extends BaseSequencer {
  async sort(files: TestSpecification[]) {
    const sorted = await super.sort(files)
    const priority = (f: TestSpecification) => {
      const path = f.moduleId.replace(/\\/g, '/')
      const i = slowTests.findIndex((name) => path.endsWith('/' + name))
      return i < 0 ? slowTests.length : i
    }
    return sorted.sort((a, b) => priority(a) - priority(b))
  }
}

// https://vite.dev/config/
export default defineConfig({
  base: '/realm-wars/',
  plugins: [react()],
  build: {
    target: ['es2020', 'safari15', 'ios15', 'chrome87', 'firefox78', 'edge88'],
    cssTarget: ['safari15', 'ios15', 'chrome87', 'firefox78', 'edge88'],
  },
  test: {
    environment: 'node',
    include: suite === 'slow' ? (slowFile ? slowTests.filter((f) => f === slowFile) : slowTests) : ['tests/**/*.test.ts', 'src/**/__tests__/**/*.test.ts'],
    exclude: [...configDefaults.exclude, ...(suite === 'main' ? slowTests : [])],
    sequence: { sequencer: SlowTestsFirst },
    // The 9-zone kingdom simulates ~4x more lords; slower CI runners need more than the 5s default.
    testTimeout: suite === 'slow' ? 600000 : 20000,
  },
})
