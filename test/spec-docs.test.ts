import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// CLAUDE.md "Workflow" and .specops/steering/docs.md: every completed milestone
// records a Phase 4 Documentation Review that names README.md, and the README
// status line names every milestone from M1 on.

const root = join(import.meta.dirname, '..');
const specopsDir = join(root, '.specops');

interface Milestone {
  id: string;
  number: number;
  implementation: string;
}

function completedMilestones(): Milestone[] {
  return readdirSync(specopsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(specopsDir, entry.name, 'spec.json')))
    .flatMap((entry) => {
      const dir = join(specopsDir, entry.name);
      const spec = JSON.parse(readFileSync(join(dir, 'spec.json'), 'utf8')) as {
        id?: unknown;
        status?: unknown;
      };
      const match = typeof spec.id === 'string' ? /^m(\d+)-/.exec(spec.id) : null;
      if (spec.status !== 'completed' || match === null) return [];
      const implPath = join(dir, 'implementation.md');
      return [
        {
          id: spec.id as string,
          number: Number(match[1]),
          implementation: existsSync(implPath) ? readFileSync(implPath, 'utf8') : '',
        },
      ];
    });
}

/** Text of a `## Heading` section, up to the next `## ` heading. */
function section(markdown: string, heading: string): string | undefined {
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  if (start === -1) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n');
}

/** The first paragraph that starts with the "Status:" call-out. */
function readmeStatus(): string {
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const paragraph = readme.split(/\n\s*\n/).find((p) => /^>?\s*\*\*Status:/.test(p.trim()));
  expect(paragraph, 'README.md has a "**Status:**" paragraph').toBeDefined();
  return paragraph ?? '';
}

describe('milestone documentation gate', () => {
  const milestones = completedMilestones();

  it('finds the completed milestone specs', () => {
    expect(milestones.map((m) => m.id)).toEqual(
      expect.arrayContaining(['m0-scaffold', 'm1-lockfile-diff', 'm2-vuln-data']),
    );
  });

  it.each(milestones.map((m) => [m.id, m] as const))(
    '%s has a Documentation Review that names README.md',
    (_id, milestone) => {
      const review = section(milestone.implementation, 'Documentation Review');
      expect(review, 'implementation.md has a "## Documentation Review" section').toBeDefined();
      expect(review).toMatch(/README\.md/);
    },
  );

  it.each(milestones.filter((m) => m.number >= 1).map((m) => [m.id, m] as const))(
    'the README status line names %s',
    (_id, milestone) => {
      expect(readmeStatus()).toMatch(new RegExp(`\\bM${String(milestone.number)}\\b`));
    },
  );
});
