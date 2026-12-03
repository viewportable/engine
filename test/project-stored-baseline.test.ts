import { describe, expect, it } from 'vitest';
import {
  differingProvenance,
  storedProjectTargets,
  validateProjectStoredBaseline,
} from '../src/compare/stored-baseline.js';

const options = { widths: [390], height: 900, waitMs: 0, timeoutMs: 1000, boundary: false };

function baseline(targetKey: string) {
  return {
    schemaVersion: 'viewportable.structural-baseline.v1',
    provenance: {
      engine: 'chromium',
      browserVersion: 'test',
      os: 'linux',
      arch: 'x64',
      collector: 'cdp-structural-v1',
      deviceScaleFactor: 1,
      targetKey,
      readySelector: null,
      waitMs: 0,
    },
    surfaces: [
      {
        platform: 'web',
        viewport: { width: 390, height: 900 },
        capabilities: ['geometry', 'computed-styles', 'tree'],
        nodes: [
          {
            index: 0,
            parentIndex: -1,
            tagName: 'HTML',
            attributes: {},
            rect: { x: 0, y: 0, width: 390, height: 900 },
            styles: { position: 'static', transform: 'none' },
            paintOrder: 0,
            isVisible: true,
            nthChild: 1,
          },
        ],
      },
    ],
  };
}

describe('stored project baseline manifest', () => {
  const targets = storedProjectTargets('http://localhost:3000', ['/', '/checkout']);
  const manifest = {
    schemaVersion: 'viewportable.project-structural-baseline.v1',
    routes: targets.map((target) => baseline(target.key)),
  };

  it('matches routes across origins and preserves query distinctions', () => {
    const candidate = storedProjectTargets('https://candidate.example', ['/checkout', '/']);
    expect(validateProjectStoredBaseline(manifest, candidate, options).size).toBe(2);
    const queries = storedProjectTargets('https://candidate.example', ['/a?q=1', '/a?q=2']);
    expect(new Set(queries.map((target) => target.key)).size).toBe(2);
  });

  it('accepts V2 manifests and rejects mixed-version or unredacted V3 manifests', () => {
    const routes = manifest.routes.map((route) => {
      const { readySelector, ...common } = route.provenance;
      return {
        ...route,
        schemaVersion: 'viewportable.structural-baseline.v2',
        provenance: {
          ...common,
          readySelectorDigest: readySelector,
          stateDigest: null,
          environment: {
            nodeVersion: 'v24.0.0',
            locale: 'en-US',
            timezone: 'UTC',
            devicePixelRatio: 1,
            stabilization: 'fonts-ready-scroll-origin-v1',
            fontProbe: 'generic-font-metrics-v1',
            fontMetricsDigest: 'a'.repeat(64),
          },
        },
      };
    });
    const v2 = { schemaVersion: 'viewportable.project-structural-baseline.v2', routes };
    expect(validateProjectStoredBaseline(v2, targets, options).size).toBe(2);
    expect(() =>
      validateProjectStoredBaseline({ ...v2, routes: manifest.routes }, targets, options),
    ).toThrow('Invalid input');
    const v3 = { ...v2, schemaVersion: 'viewportable.project-structural-baseline.v3' };
    expect(() => validateProjectStoredBaseline(v3, targets, options)).toThrow('Invalid input');
  });

  it('rejects ambiguous normalized and cross-origin routes', () => {
    expect(() => storedProjectTargets('http://localhost', ['/a/../', '/'])).toThrow('Duplicate');
    expect(() => storedProjectTargets('http://localhost', ['//example.com'])).toThrow(
      'origin-relative',
    );
    expect(() => storedProjectTargets('http://localhost', [])).toThrow('explicit routes');
  });

  it('rejects missing, extra, duplicate and incompatible captures', () => {
    expect(() => validateProjectStoredBaseline(manifest, targets.slice(0, 1), options)).toThrow(
      'route set differs',
    );
    expect(() =>
      validateProjectStoredBaseline(
        { ...manifest, routes: [manifest.routes[0]] },
        targets,
        options,
      ),
    ).toThrow('route set differs');
    expect(() =>
      validateProjectStoredBaseline(
        { ...manifest, routes: [manifest.routes[0], manifest.routes[0]] },
        targets,
        options,
      ),
    ).toThrow('route set differs');
    expect(() =>
      validateProjectStoredBaseline(manifest, targets, { ...options, widths: [390, 768] }),
    ).toThrow('viewport matrix differs');
  });
});

describe('stored baseline provenance', () => {
  it('compares nested environment fields by value and identifies mismatches', () => {
    const expected = { browserVersion: '1', environment: { locale: 'en-US', timezone: 'UTC' } };
    const actual = { browserVersion: '1', environment: { timezone: 'UTC', locale: 'en-US' } };
    expect(differingProvenance(expected, actual)).toEqual([]);
    expect(
      differingProvenance(expected, {
        ...actual,
        environment: { ...actual.environment, timezone: 'Europe/Helsinki' },
      }),
    ).toEqual(['environment.timezone']);
    expect(differingProvenance(expected, { browserVersion: '1' })).toEqual(['environment']);
  });

  it('identifies a font metrics digest mismatch', () => {
    const expected = { environment: { fontMetricsDigest: 'a'.repeat(64) } };
    const actual = { environment: { fontMetricsDigest: 'b'.repeat(64) } };
    expect(differingProvenance(expected, actual)).toEqual(['environment.fontMetricsDigest']);
  });

  it('does not require V2 fields when comparing a legacy V1 baseline', () => {
    expect(differingProvenance({ browserVersion: '1' }, { browserVersion: '1' })).toEqual([]);
  });
});
