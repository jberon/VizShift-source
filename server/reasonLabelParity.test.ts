import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SET_ANALYSIS_REASON_LABELS } from './expressionTranslator';
import { EXPRESSION_REASON_LABELS } from '@shared/reasonLabels';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, '..');

/**
 * Task #187 / Task #189 — drift guard for reason-code label maps.
 *
 * Every `[reason:KEY]` token or `mustRewriteReason(s)` value emitted by the
 * translators lands in `expressionFidelity.flaggedReasons` (see
 * `server/worker/processor.ts`) and is rendered in the conversion report's
 * Expressions tab + the fidelity pages. Each such key must carry a human
 * label — otherwise analysts see a raw `snake_case` code.
 *
 * Task #189 moved the label text to a single source of truth
 * (`shared/reasonLabels.ts`). The server map (`SET_ANALYSIS_REASON_LABELS`)
 * re-exports it, and every client consumer imports it, so the labels can no
 * longer disagree. This test:
 *   1. enumerates the emitted reason keys from the translator sources and
 *      fails if the shared map is missing any (a new pattern shipping without
 *      its label);
 *   2. asserts the server re-export is object-identical to the shared map
 *      (nobody re-inlined a divergent server copy); and
 *   3. asserts no client file hand-rolls its own `EXPRESSION_REASON_LABELS`
 *      literal — they must import the shared map, which is what keeps the
 *      label *strings* (not just the keys) in lockstep.
 */

const REASON_KEY_SOURCES = [
  'server/services/patternLibrary.ts',
  'server/expressionTranslator.ts',
];

const CLIENT_CONSUMERS = [
  'client/src/components/ConversionReport.tsx',
  'client/src/pages/FidelityReport.tsx',
  'client/src/pages/FidelityEstate.tsx',
];

function collectEmittedReasonKeys(): Set<string> {
  const keys = new Set<string>();
  // Case-sensitive lowercase on purpose: real reason keys are lowercase
  // snake_case, while doc comments use an uppercase `[reason:KEY]` placeholder
  // that must NOT be picked up as a real key.
  const patterns: RegExp[] = [
    /\[reason:([a-z0-9_]+)\]/g,
    /mustRewriteReason:\s*["']([a-z0-9_]+)["']/g,
    /mustRewriteReasons\.push\(\s*["']([a-z0-9_]+)["']\s*\)/g,
  ];
  for (const rel of REASON_KEY_SOURCES) {
    const source = readFileSync(resolve(repoRoot, rel), 'utf8');
    for (const pattern of patterns) {
      let match: RegExpExecArray | null;
      pattern.lastIndex = 0;
      while ((match = pattern.exec(source)) !== null) {
        keys.add(match[1]);
      }
    }
  }
  return keys;
}

describe('reason-code label parity (Task #187 / #189)', () => {
  const emittedKeys = collectEmittedReasonKeys();

  it('finds a non-trivial set of emitted reason keys (regex still matches)', () => {
    // Guards against the source regexes silently matching nothing after a
    // refactor, which would make the parity assertions vacuously pass.
    expect(emittedKeys.size).toBeGreaterThan(5);
  });

  it('shared EXPRESSION_REASON_LABELS has a label for every emitted reason key', () => {
    const missing = [...emittedKeys].filter(
      (k) => !(k in EXPRESSION_REASON_LABELS),
    );
    expect(
      missing,
      `Missing labels in shared/reasonLabels.ts: ${missing.join(
        ', ',
      )}. Add a human label so analysts never see the raw reason code.`,
    ).toEqual([]);
  });

  it('server SET_ANALYSIS_REASON_LABELS is the shared map (no re-inlined server copy)', () => {
    // The server export is an alias of the shared map. Object-identity is the
    // strongest possible guarantee that the label *strings* match: there is
    // literally one object, so no key can carry a divergent label.
    expect(SET_ANALYSIS_REASON_LABELS).toBe(EXPRESSION_REASON_LABELS);
  });

  it('no client file hand-rolls its own EXPRESSION_REASON_LABELS literal', () => {
    // A local `const EXPRESSION_REASON_LABELS = { ... }` is exactly the drift
    // this task removed: it lets a client copy disagree with the server on a
    // label string. Client files must import the shared map instead.
    const offenders: string[] = [];
    for (const rel of CLIENT_CONSUMERS) {
      const source = readFileSync(resolve(repoRoot, rel), 'utf8');
      if (/const\s+EXPRESSION_REASON_LABELS\s*[:=]/.test(source)) {
        offenders.push(rel);
      }
    }
    expect(
      offenders,
      `These client files declare a local EXPRESSION_REASON_LABELS instead of ` +
        `importing it from "@shared/reasonLabels": ${offenders.join(', ')}. ` +
        `Import the shared map so labels never drift from the server.`,
    ).toEqual([]);
  });

  it('every client consumer imports the reason labels from the shared module', () => {
    const missing: string[] = [];
    for (const rel of CLIENT_CONSUMERS) {
      const source = readFileSync(resolve(repoRoot, rel), 'utf8');
      const importsShared =
        /import\s*\{[^}]*(EXPRESSION_REASON_LABELS|humanizeReason)[^}]*\}\s*from\s*["']@shared\/reasonLabels["']/.test(
          source,
        );
      if (!importsShared) missing.push(rel);
    }
    expect(
      missing,
      `These client files render reason labels but don't import from ` +
        `"@shared/reasonLabels": ${missing.join(', ')}.`,
    ).toEqual([]);
  });
});
