import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const inputs = new Map<string, string>();
vi.mock('@actions/core', () => ({ getInput: (name: string) => inputs.get(name) ?? '' }));
const { InputError, readInputs } = await import('../src/inputs.js');

describe('readInputs', () => {
  beforeEach(() => inputs.clear());

  it('M4-AC1.2 unset and blank inputs stay undefined, so the config can apply', () => {
    inputs.set('mode', '  ');
    expect(readInputs()).toEqual({ mode: undefined, failClosed: undefined, githubToken: '' });
  });

  it('M4-AC1.2 reads set inputs', () => {
    inputs.set('mode', ' Enforce ');
    inputs.set('fail-closed', 'FALSE');
    inputs.set('github-token', 't');
    expect(readInputs()).toEqual({ mode: 'enforce', failClosed: false, githubToken: 't' });
  });

  it.each([
    ['mode', 'strict'],
    ['fail-closed', 'yes'],
  ])('M4-AC1.2 rejects an invalid %s', (name, value) => {
    inputs.set(name, value);
    expect(() => readInputs()).toThrow(InputError);
  });

  it('M4-AC1.2 action.yml declares no default for mode or fail-closed', () => {
    const yml = readFileSync(join(import.meta.dirname, '..', 'action.yml'), 'utf8');
    const block = (name: string) =>
      new RegExp(`^  ${name}:\\n((?: {4}.*\\n)+)`, 'm').exec(yml)?.[1] ?? '';
    expect(block('mode')).toContain('description');
    expect(block('mode')).not.toContain('default:');
    expect(block('fail-closed')).toContain('description');
    expect(block('fail-closed')).not.toContain('default:');
    expect(block('github-token')).toContain('default: ${{ github.token }}');
  });
});
