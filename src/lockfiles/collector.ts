// Shared plumbing for parsers: validates and collects packages, aggregates
// entry-level diagnostics, and turns any parser exception into a diagnostic
// (design D5). Parsers set side 'head'; collectChanges re-labels base results.

import type {
  Diagnostic,
  DiagnosticCode,
  EcosystemId,
  LockfileFormat,
  LockfileParser,
  ParseBudgetLike,
  ParseInput,
  ParsedLockfile,
  ResolvedPackage,
} from '../types.js';
import {
  ParseBudget,
  ParseTimeout,
  PARSE_BUDGET_MS,
  TooManyEntries,
  normaliseText,
} from './limits.js';
import {
  isValidNpmName,
  isValidPypiName,
  isValidVersion,
  normalisePypiName,
  tarballIdentity,
} from './names.js';
import { diagnostic } from './diagnostics.js';
import { SafeParseError } from './safe-json.js';

export { diagnostic };

/** Thrown by parsers for structural problems; becomes a `malformed` diagnostic. */
export class MalformedLockfile extends Error {
  override name = 'MalformedLockfile';
}

/** Thrown by parsers for lockfile versions they do not support. */
export class UnsupportedVersion extends Error {
  override name = 'UnsupportedVersion';
}

export class PackageCollector {
  readonly packages: ResolvedPackage[] = [];
  readonly diagnostics: Diagnostic[] = [];
  private invalidCount = 0;
  private mismatches = 0;
  private firstInvalid = '';

  constructor(
    readonly path: string,
    readonly ecosystem: EcosystemId,
    readonly budget: ParseBudgetLike,
  ) {}

  /** Validates and records a package. Invalid names/versions are counted, not thrown. */
  add(p: ResolvedPackage): void {
    this.budget.entry();
    const name = p.name;
    const validName = this.ecosystem === 'PyPI' ? isValidPypiName(name) : isValidNpmName(name);
    if (!validName || !isValidVersion(p.version)) {
      this.invalid(validName ? `${name}@${p.version}` : name);
      return;
    }
    this.packages.push(this.ecosystem === 'PyPI' ? { ...p, name: normalisePypiName(name) } : p);
  }

  /**
   * Trusts the registry tarball over the entry's own name/version (evaluation
   * finding P1): a mismatch is reported once and the tarball identity is used,
   * so a PR cannot relabel a new package as one already on base.
   */
  reconcile(
    name: string,
    version: string,
    resolved: string | undefined,
  ): { name: string; version: string } {
    const fromUrl = tarballIdentity(resolved);
    if (fromUrl === null) return { name, version };
    if (fromUrl === 'unparseable') {
      this.flagTarball(
        `${name}@${version}: resolved registry tarball URL cannot be parsed; entry not verified`,
      );
      return { name, version };
    }
    // npm strips semver build metadata from tarball names; names compare case-insensitively.
    const sameName = fromUrl.name.toLowerCase() === name.toLowerCase();
    const sameVersion = fromUrl.version === version.replace(/\+.*$/, '');
    if (sameName && sameVersion) return { name, version };
    this.flagTarball(
      `${name}@${version} does not match its resolved tarball ${fromUrl.name}@${fromUrl.version}; using the tarball`,
    );
    return fromUrl;
  }

  private flagTarball(message: string): void {
    this.mismatches++;
    if (this.mismatches === 1) this.note('invalid-entry', 'unverified', message);
  }

  invalid(label: string): void {
    this.invalidCount++;
    if (this.invalidCount === 1) this.firstInvalid = label.slice(0, 120);
  }

  note(code: DiagnosticCode, impact: Diagnostic['impact'], message: string): void {
    this.diagnostics.push(diagnostic(this.path, code, impact, message));
  }

  result(format: LockfileFormat): ParsedLockfile {
    const diagnostics = [...this.diagnostics];
    if (this.invalidCount > 0) {
      diagnostics.push(
        diagnostic(
          this.path,
          'invalid-entry',
          'unverified',
          `${this.invalidCount} entr${this.invalidCount === 1 ? 'y' : 'ies'} dropped (invalid name or version), first: ${this.firstInvalid}`,
        ),
      );
    }
    return { format, packages: this.packages, diagnostics };
  }
}

function failure(path: string, code: DiagnosticCode, message: string): ParsedLockfile {
  return {
    format: null,
    packages: [],
    diagnostics: [diagnostic(path, code, 'unverified', message)],
  };
}

/**
 * Runs a parser with BOM/CRLF normalisation and converts every failure into a
 * whole-file diagnostic. Never throws.
 */
export function runParser(
  parser: LockfileParser,
  input: ParseInput,
  budget: ParseBudgetLike = new ParseBudget(PARSE_BUDGET_MS),
): ParsedLockfile {
  const normalised: ParseInput = {
    ...input,
    content: normaliseText(input.content),
    manifest: input.manifest === undefined ? undefined : normaliseText(input.manifest),
  };
  try {
    return parser.parse(normalised, budget);
  } catch (error) {
    if (error instanceof ParseTimeout)
      return failure(input.path, 'parse-timeout', 'parse time budget exceeded');
    if (error instanceof TooManyEntries)
      return failure(input.path, 'too-many-entries', error.message);
    if (error instanceof UnsupportedVersion)
      return failure(input.path, 'unsupported-version', error.message);
    if (error instanceof SafeParseError || error instanceof MalformedLockfile) {
      return failure(input.path, 'malformed', error.message);
    }
    const message = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
    return failure(input.path, 'malformed', `could not parse (${message.slice(0, 150)})`);
  }
}
