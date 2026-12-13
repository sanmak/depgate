// Registry facts: the contract between the registry sources (npm.ts, pypi.ts) and
// the trust rules (src/trust). Sources fill it from validated responses or
// projections; rules read it. Every gap is explicit (null or a cause), never a
// reassuring default (M3 design → Types, D5–D7).

import type {
  DependencyChange,
  EcosystemId,
  InstallScriptName,
  SourceCause,
  SourceDiagnostic,
} from '../../types.js';

export interface VersionFacts {
  /** ISO 8601 publish time; null when missing or invalid (rules → unknown). */
  published: string | null;
  /** Cause when `published` is null. */
  publishedCause?: SourceCause;
  /** npm install scripts (at most 1 000 characters each); null = unavailable. PyPI: null. */
  installScripts: Partial<Record<InstallScriptName, string>> | null;
  /** npm `dist.attestations.provenance` / PyPI PEP 740; null = unknown. */
  hasProvenance: boolean | null;
  /** Cause when `hasProvenance` is null. */
  provenanceCause?: SourceCause;
  /** npm: undefined = not deprecated, string = message (≤ 1 000 chars), null = unavailable. */
  deprecated: string | null | undefined;
}

export type VersionLookup =
  | { status: 'found'; facts: VersionFacts }
  /** Confirmed by a clean 404 on the per-version endpoint (D6). */
  | { status: 'not-found' }
  | { status: 'unknown'; cause: SourceCause };

export type PackageLookup =
  | {
      status: 'found';
      /** ISO 8601 first publish time; null when unknown (see `firstPublishedCause`). */
      firstPublished: string | null;
      firstPublishedCause?: SourceCause;
      /** Keyed by the version string as the change reports it. */
      versions: Map<string, VersionLookup>;
      /** npm weekly downloads; null = not requested or unavailable (see `downloadsCause`). */
      weeklyDownloads: number | null;
      downloadsCause?: SourceCause;
    }
  /** Clean 404 on the packument / project endpoint (D5). */
  | { status: 'not-found' }
  | { status: 'unknown'; cause: SourceCause };

export interface RegistryFacts {
  /** Keyed by lookupKey(ecosystem, lookupName). */
  lookups: Map<string, PackageLookup>;
  /** Changes not looked up (D7) or over the lookup cap, by object identity. */
  skipped: Map<DependencyChange, 'private-source' | 'limit'>;
  diagnostics: SourceDiagnostic[];
}

/** npm names keep their case (legacy `JSONStream`); PyPI names are PEP 503-normalised by M1. */
export const lookupKey = (ecosystem: EcosystemId, lookupName: string): string =>
  `${ecosystem}\u0000${lookupName}`;
