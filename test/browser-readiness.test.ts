import { describe, expect, it } from 'vitest';
import { browserReadinessError } from '../src/browser-readiness.js';

describe('browser readiness diagnostics', () => {
  it('distinguishes missing Chromium from missing operating system dependencies', () => {
    expect(browserReadinessError(new Error("Executable doesn't exist"))).toMatchObject({
      code: 'chromium-not-installed',
    });
    expect(browserReadinessError(new Error('Host system is missing dependencies'))).toMatchObject({
      code: 'missing-system-dependencies',
    });
  });

  it('prioritizes system dependency failures over generic installation advice', () => {
    expect(
      browserReadinessError(new Error('Host system is missing dependencies; playwright install')),
    ).toMatchObject({ code: 'missing-system-dependencies' });
  });

  it('classifies unknown launch failures without leaking raw browser diagnostics', () => {
    const failure = browserReadinessError(new Error('launch failed: sensitive process details'));
    expect(failure.code).toBe('chromium-launch-failed');
    expect(failure.message).not.toContain('sensitive process details');
    expect(browserReadinessError(failure)).toBe(failure);
  });
});
