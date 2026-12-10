import { describe, it, expect } from 'vitest';
import {
  plainEmitReason,
  POWERQUERY_EMIT_REASON_PLAIN,
} from './reasonLabels';

/**
 * Unit tests for the Power Query emitter reason humanizer used by the Script
 * Analyzer's "needs review" callout. The point of the function is that a raw
 * `snake_case` emitter slug never reaches an analyst — so these tests pin the
 * three slug shapes the emitter produces (plain, compound `+`, dynamic-suffix
 * `key:detail`) plus the unknown-key fallback.
 */
describe('plainEmitReason', () => {
  it('returns empty string for null/undefined/empty', () => {
    expect(plainEmitReason(null)).toBe('');
    expect(plainEmitReason(undefined)).toBe('');
    expect(plainEmitReason('')).toBe('');
  });

  it('maps a known plain slug to its description', () => {
    expect(plainEmitReason('binary_load_manual_review')).toBe(
      POWERQUERY_EMIT_REASON_PLAIN.binary_load_manual_review,
    );
    expect(plainEmitReason('resident_where_unsupported')).toBe(
      POWERQUERY_EMIT_REASON_PLAIN.resident_where_unsupported,
    );
  });

  it('appends short token-like details for dynamic-suffix slugs', () => {
    // unknown_source_kind:<kind> — the kind is useful, so it is appended.
    const out = plainEmitReason('unknown_source_kind:excel');
    expect(out).toContain('(excel)');
    expect(out).not.toContain('unknown_source_kind');
  });

  it('uses the curated label (not the raw prose detail) for a mapped key:detail slug', () => {
    // mapping_arity_invalid carries a human-readable detail after the colon.
    // The mapped label already covers it, so the label (not the slug/detail) shows.
    const out = plainEmitReason(
      'mapping_arity_invalid: MAPPING LOAD must declare exactly 2 columns (got 3)',
    );
    expect(out).toBe(POWERQUERY_EMIT_REASON_PLAIN.mapping_arity_invalid);
    expect(out).not.toContain('mapping_arity_invalid');
  });

  it('maps parser parseFailReason slugs to their curated label over the raw detail', () => {
    // These arrive as `key: prose detail`; the curated label must win so the
    // common INLINE/BINARY/etc. cases read as intent, not the parser's terse note.
    const out = plainEmitReason(
      'inline_table_unsupported: INLINE table literal — emit DATATABLE in DAX or paste manually',
    );
    expect(out).toBe(POWERQUERY_EMIT_REASON_PLAIN.inline_table_unsupported);
    expect(out).not.toContain('inline_table_unsupported');
  });

  it('uses the prose detail for a fully-unknown key:detail slug', () => {
    const out = plainEmitReason('some_new_reason: a human explanation here');
    expect(out).toBe('a human explanation here');
  });

  it('title-cases an unknown plain slug so no snake_case leaks', () => {
    expect(plainEmitReason('brand_new_slug')).toBe('Brand New Slug');
  });

  it('joins compound (+) reasons and humanizes each part', () => {
    const out = plainEmitReason('binary_load_manual_review+concatenate_implicit');
    expect(out).toContain(POWERQUERY_EMIT_REASON_PLAIN.binary_load_manual_review);
    expect(out).toContain(POWERQUERY_EMIT_REASON_PLAIN.concatenate_implicit);
    expect(out).toContain(' · ');
    // No raw slug survives the humanization.
    expect(out).not.toContain('binary_load_manual_review');
    expect(out).not.toContain('concatenate_implicit');
  });
});
