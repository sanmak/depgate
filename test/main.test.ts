import { beforeEach, describe, expect, it, vi } from 'vitest';

const inputs = new Map<string, string>();

const summary = {
  addHeading: vi.fn(() => summary),
  addRaw: vi.fn(() => summary),
  write: vi.fn(async () => summary),
};

vi.mock('@actions/core', () => ({
  getInput: vi.fn((name: string) => inputs.get(name) ?? ''),
  info: vi.fn(),
  setOutput: vi.fn(),
  setFailed: vi.fn(),
  summary,
}));

const core = await import('@actions/core');
const { run } = await import('../src/main.js');

describe('run (M0 skeleton)', () => {
  beforeEach(() => {
    inputs.clear();
  });

  it('defaults to warn mode and allows', async () => {
    const result = await run();
    expect(result.decision).toBe('allow');
    expect(core.setOutput).toHaveBeenCalledWith('decision', 'allow');
    expect(core.setOutput).toHaveBeenCalledWith('blocked-count', 0);
    expect(core.setFailed).not.toHaveBeenCalled();
    expect(summary.write).toHaveBeenCalledOnce();
  });

  it('accepts enforce mode', async () => {
    inputs.set('mode', 'enforce');
    await run();
    expect(core.info).toHaveBeenCalledWith(expect.stringContaining('"enforce" mode'));
    expect(core.setFailed).not.toHaveBeenCalled();
  });

  it('fails clearly on an invalid mode', async () => {
    inputs.set('mode', 'strict');
    await run();
    expect(core.setFailed).toHaveBeenCalledWith(
      'Input "mode" must be "warn" or "enforce", got "strict".',
    );
  });

  it('fails clearly on an invalid fail-closed value', async () => {
    inputs.set('fail-closed', 'yes');
    await run();
    expect(core.setFailed).toHaveBeenCalledWith(
      'Input "fail-closed" must be "true" or "false", got "yes".',
    );
  });
});
