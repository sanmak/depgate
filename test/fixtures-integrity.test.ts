import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { familyForPath } from '../src/lockfiles/detect.js';
import { fixturesDir } from './helpers.js';

const sources = readFileSync(join(fixturesDir, 'SOURCES.md'), 'utf8');
const ROW = /^\| `(real\/[^`]+)` \|.*\| `([0-9a-f]{64})` \|/gm;
const pinned = [...sources.matchAll(ROW)].map((m) => ({ file: m[1] ?? '', sha256: m[2] ?? '' }));

describe('real-world fixtures', () => {
  it('every file in test/fixtures/real is listed in SOURCES.md', () => {
    const onDisk = readdirSync(join(fixturesDir, 'real'))
      .filter((f) => !f.startsWith('.'))
      .map((f) => `real/${f}`)
      .sort();
    expect(pinned.map((p) => p.file).sort()).toEqual(onDisk);
  });

  it.each(pinned)('$file matches its pinned SHA-256', ({ file, sha256 }) => {
    const actual = createHash('sha256')
      .update(readFileSync(join(fixturesDir, file)))
      .digest('hex');
    expect(actual).toBe(sha256);
  });

  it.each(pinned)(
    '$file is not named like a real lockfile (Dependabot/depgate must ignore it)',
    ({ file }) => {
      expect(familyForPath(file)).toBeNull();
    },
  );
});

// M2-AC7.3: recorded API responses (scripts/record-fixtures.mjs), dated by directory.
const RECORDED_ROW = /^\| `(sources\/\d{4}-\d{2}-\d{2}\/[^`]+)` \|.*\| `([0-9a-f]{64})` \|$/gm;
const recorded = [...sources.matchAll(RECORDED_ROW)].map((m) => ({
  file: m[1] ?? '',
  sha256: m[2] ?? '',
}));

function filesUnder(dir: string, prefix: string): string[] {
  return readdirSync(join(fixturesDir, dir), { withFileTypes: true }).flatMap((entry) =>
    entry.name.startsWith('.')
      ? []
      : entry.isDirectory()
        ? filesUnder(join(dir, entry.name), `${prefix}${entry.name}/`)
        : [`${prefix}${entry.name}`],
  );
}

describe('recorded API responses', () => {
  const REQUIRED = [
    /^sources\/[^/]+\/osv\/querybatch-lodash-4\.17\.15\.json$/,
    /^sources\/[^/]+\/osv\/vulns\/GHSA-35jh-r3h4-6jhm\.json$/,
    /^sources\/[^/]+\/osv\/vulns\/GHSA-29mw-wpgm-hmr9\.json$/,
    /^sources\/[^/]+\/osv\/vulns\/GHSA-p6mc-m468-83gw\.json$/,
    /^sources\/[^/]+\/osv\/vulns\/GHSA-xxjr-mmjv-4gpg\.json$/,
    /^sources\/[^/]+\/osv\/vulns\/GHSA-r5fr-rjxr-66jc\.json$/,
    /^sources\/[^/]+\/osv\/querybatch-requests-2\.19\.0\.json$/,
    /^sources\/[^/]+\/osv\/querybatch-lodash-4\.17\.23\.json$/,
    /^sources\/[^/]+\/osv\/querybatch-mal-.+\.json$/,
    /^sources\/[^/]+\/osv\/vulns\/MAL-.+\.json$/,
    /^sources\/[^/]+\/kev\/known_exploited_vulnerabilities\.json$/,
    /^sources\/[^/]+\/epss\/epss-lodash\.json$/,
  ];

  it('M2-AC7.3 every file in test/fixtures/sources is listed in SOURCES.md', () => {
    expect(recorded.map((r) => r.file).sort()).toEqual(filesUnder('sources', 'sources/').sort());
  });

  const REQUIRED_M3 = [
    /^sources\/[^/]+\/npm\/this-package-does-not-exist-zz9q\.json$/,
    /^sources\/[^/]+\/pypi\/this-package-does-not-exist-zz9q\.json$/,
    /^sources\/[^/]+\/npm\/left-pad\.json$/,
    /^sources\/[^/]+\/npm\/bufferutil\.json$/,
    /^sources\/[^/]+\/npm\/sigstore\.json$/,
    /^sources\/[^/]+\/npm\/sigstore\/5\.0\.2\.json$/,
    /^sources\/[^/]+\/pypi\/sigstore\.json$/,
    /^sources\/[^/]+\/pypi\/requests\/2\.19\.0\.json$/,
    /^sources\/[^/]+\/integrity\/sigstore\/.+\.json$/,
    /^sources\/[^/]+\/integrity\/requests\/.+\.json$/,
  ];

  it.each(REQUIRED_M3.map((re) => [re.source, re] as const))(
    'M3-AC8.2 the required registry recording %s is present',
    (_label, re) => {
      expect(recorded.some((r) => re.test(r.file))).toBe(true);
    },
  );

  it.each(REQUIRED.map((re) => [re.source, re] as const))(
    'M2-AC7.3 the required recording %s is present',
    (_label, re) => {
      expect(recorded.some((r) => re.test(r.file))).toBe(true);
    },
  );

  it.each(recorded)('M2-AC7.3 $file matches its pinned SHA-256', ({ file, sha256 }) => {
    const actual = createHash('sha256')
      .update(readFileSync(join(fixturesDir, file)))
      .digest('hex');
    expect(actual).toBe(sha256);
  });
});
