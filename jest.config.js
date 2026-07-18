/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['**/*.spec.ts'],
  collectCoverageFrom: [
    '<rootDir>/src/**/*.service.ts',
    '<rootDir>/src/**/*.controller.ts',
    '<rootDir>/src/**/*.guard.ts',
    '<rootDir>/src/**/*.strategy.ts',
    '<rootDir>/src/**/*.middleware.ts',
    '<rootDir>/src/common/config.ts',
    '<rootDir>/src/common/config.validation.ts',
    '<rootDir>/src/common/current-user.decorator.ts',
    '<rootDir>/src/common/ephemeral-state.service.ts',
    '<rootDir>/src/common/error-log.service.ts',
    '<rootDir>/src/common/error-logging.filter.ts',
    '<rootDir>/src/common/errors.ts',
    '<rootDir>/src/common/rate-limiter-compat.ts',
    '<rootDir>/src/common/security-event.service.ts',
    '<rootDir>/src/common/storage-path.ts',
    '<rootDir>/src/common/storage-redundancy.ts',
    '<rootDir>/src/common/storage-usage.ts',
    '<rootDir>/src/common/storage-volumes.ts',
    '<rootDir>/src/common/upload-temp.ts',
    '!<rootDir>/src/**/*.spec.ts',
    '!<rootDir>/src/**/*.module.ts',
    '!<rootDir>/src/**/*.dto.ts',
    '!<rootDir>/src/**/dto/**',
    '!<rootDir>/src/**/schemas/**',
    '!<rootDir>/src/app.module.ts',
    '!<rootDir>/src/main.ts',
    '!<rootDir>/src/worker.ts'
  ],
  coverageThreshold: {
    '<rootDir>/src/cv-agent/cv-agent.controller.ts': {
      branches: 95,
      functions: 95,
      lines: 95,
      statements: 95
    },
    '<rootDir>/src/cv-agent/cv-agent-generator.service.ts': {
      branches: 95,
      functions: 95,
      lines: 95,
      statements: 95
    },
    '<rootDir>/src/cv-agent/cv-agent-latex.service.ts': {
      branches: 95,
      functions: 95,
      lines: 95,
      statements: 95
    },
    '<rootDir>/src/cv-agent/cv-agent.service.ts': {
      branches: 95,
      functions: 95,
      lines: 95,
      statements: 95
    }
  },
  moduleFileExtensions: ['ts', 'js', 'json'],
  modulePathIgnorePatterns: ['<rootDir>/dist/'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }]
  },
  clearMocks: true
};
