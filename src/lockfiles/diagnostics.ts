// Diagnostic constructor with no dependencies, shared by the main thread and the
// parse worker.

import type { Diagnostic, DiagnosticCode } from '../types.js';

export function diagnostic(
  lockfile: string,
  code: DiagnosticCode,
  impact: Diagnostic['impact'],
  message: string,
): Diagnostic {
  return { lockfile, side: 'head', code, impact, message: message.slice(0, 200) };
}
