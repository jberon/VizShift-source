import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXPRESSION_REASON_HINT } from './routes/punchList-pure';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, '..');

/**
 * Task #188 — drift guard for the punch-list rewrite-hint map.
 *
 * `EXPRESSION_REASON_HINT` in `server/routes/punchList-pure.ts` gives analysts
 * the concrete hand-rewrite recipe for each expression the translator refuses
 * to convert. When a key is missing, `humanizeExpressionReasons()` silently
 * falls back to a generic, machine-generated "Qlik pattern the translator
 * cannot faithfully express in DAX (Title Cased Key)." line — technically
 * readable, but it strips the analyst of the specific rewrite guidance.
 *
 * This mirrors the label-parity guard in `server/reasonLabelParity.test.ts`:
 * it enumerates the emitted reason keys directly from the two translator
 * modules and fails loudly if the hint map is missing an entry, so a future
 * refusal pattern can never ship without its rewrite recipe.
 *
 * If a key is *deliberately* left to the generic fallback, add it to
 * `INTENTIONAL_FALLBACK_KEYS` below with a comment explaining why — the test
 * treats that as an explicit, reviewed decision rather than an accident.
 */

const REASON_KEY_SOURCES = [
  'server/services/patternLibrary.ts',
  'server/expressionTranslator.ts',
];

/**
 * Reason keys that are intentionally left to the generic humanized fallback
 * (no concrete per-key rewrite recipe). Keep this empty unless there is a
 * documented reason a key cannot carry specific guidance.
 */
const INTENTIONAL_FALLBACK_KEYS = new Set<string>([]);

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

describe('reason-code rewrite-hint parity (Task #188)', () => {
  const emittedKeys = collectEmittedReasonKeys();

  it('finds a non-trivial set of emitted reason keys (regex still matches)', () => {
    // Guards against the source regexes silently matching nothing after a
    // refactor, which would make the parity assertion vacuously pass.
    expect(emittedKeys.size).toBeGreaterThan(5);
  });

  it('EXPRESSION_REASON_HINT has a concrete hint for every emitted reason key', () => {
    const missing = [...emittedKeys].filter(
      (k) => !(k in EXPRESSION_REASON_HINT) && !INTENTIONAL_FALLBACK_KEYS.has(k),
    );
    expect(
      missing,
      `Missing rewrite hints in EXPRESSION_REASON_HINT (server/routes/punchList-pure.ts): ${missing.join(
        ', ',
      )}. Add a concrete rewrite recipe so analysts don't fall through to the generic "Qlik pattern the translator cannot faithfully express" fallback — or add the key to INTENTIONAL_FALLBACK_KEYS with a documented reason.`,
    ).toEqual([]);
  });

  it('INTENTIONAL_FALLBACK_KEYS only lists keys that are actually emitted (no stale allow-list entries)', () => {
    const stale = [...INTENTIONAL_FALLBACK_KEYS].filter(
      (k) => !emittedKeys.has(k),
    );
    expect(
      stale,
      `Stale INTENTIONAL_FALLBACK_KEYS entries no longer emitted by any translator: ${stale.join(
        ', ',
      )}. Remove them.`,
    ).toEqual([]);
  });

  it('every INTENTIONAL_FALLBACK_KEYS entry is genuinely absent from the hint map', () => {
    const contradictory = [...INTENTIONAL_FALLBACK_KEYS].filter(
      (k) => k in EXPRESSION_REASON_HINT,
    );
    expect(
      contradictory,
      `Keys both allow-listed as fallback AND present in EXPRESSION_REASON_HINT: ${contradictory.join(
        ', ',
      )}. Drop them from INTENTIONAL_FALLBACK_KEYS.`,
    ).toEqual([]);
  });
});
