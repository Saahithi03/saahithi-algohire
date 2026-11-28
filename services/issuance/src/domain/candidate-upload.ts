import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';

/**
 * Upload format (same field names for JSON and CSV):
 *   candidate_ref, full_name, phone, attendance_pct, marks, practical_passed
 *
 * Everything here is pure: parse + validate the WHOLE file and return either
 * every valid row or every error. The route only touches the DB if there are
 * zero errors — that is what makes the upload all-or-nothing.
 */
export const UPLOAD_COLUMNS = [
  'candidate_ref',
  'full_name',
  'phone',
  'attendance_pct',
  'marks',
  'practical_passed',
] as const;

export const MAX_ROWS = 5000;

export type RowError = { row: number; field: string; message: string };

const blankToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

/** CSV gives strings; JSON may give numbers. Blank is "missing", not 0. */
const percentField = (label: string) =>
  z.preprocess(
    (v) => {
      const b = blankToUndefined(v);
      return typeof b === 'string' ? Number(b) : b;
    },
    z
      .number({ required_error: `${label} is required`, invalid_type_error: `${label} must be a number` })
      .int(`${label} must be a whole number`)
      .min(0, `${label} must be between 0 and 100`)
      .max(100, `${label} must be between 0 and 100`),
  );

const TRUE = new Set(['true', 'yes', 'y', '1']);
const FALSE = new Set(['false', 'no', 'n', '0']);
const boolField = z.preprocess(
  (v) => {
    const b = blankToUndefined(v);
    if (typeof b !== 'string') return b;
    const s = b.trim().toLowerCase();
    return TRUE.has(s) ? true : FALSE.has(s) ? false : b;
  },
  z.boolean({ required_error: 'practical_passed is required', invalid_type_error: 'practical_passed must be true/false' }),
);

const requiredText = (label: string) =>
  z.preprocess(blankToUndefined, z.string({ required_error: `${label} is required` }).trim());

export const CandidateRowSchema = z
  .object({
    candidate_ref: requiredText('candidate_ref').pipe(
      z
        .string()
        .max(50)
        .regex(/^[A-Za-z0-9-]+$/, 'candidate_ref may only contain letters, digits and "-"')
        // Normalised so "cand-1" and "CAND-1" are the same person everywhere.
        .transform((s) => s.toUpperCase()),
    ),
    full_name: requiredText('full_name').pipe(z.string().max(200)),
    phone: requiredText('phone').pipe(
      z.string().regex(/^\+[1-9]\d{7,14}$/, 'phone must be in international format, e.g. +919876543210'),
    ),
    attendance_pct: percentField('attendance_pct'),
    marks: percentField('marks'),
    practical_passed: boolField,
  })
  .strict();

export type CandidateRow = z.infer<typeof CandidateRowSchema>;

export type ValidationResult = { ok: true; rows: CandidateRow[] } | { ok: false; errors: RowError[] };

/** Validate every row (row numbers are 1-based data rows), then cross-row checks. */
export const validateRows = (input: unknown[]): ValidationResult => {
  if (input.length === 0) return { ok: false, errors: [{ row: 0, field: '(file)', message: 'File contains no rows' }] };
  if (input.length > MAX_ROWS) {
    return { ok: false, errors: [{ row: 0, field: '(file)', message: `At most ${MAX_ROWS} rows per upload` }] };
  }

  const errors: RowError[] = [];
  const rows: CandidateRow[] = [];
  const firstSeen = new Map<string, number>();

  input.forEach((raw, i) => {
    const row = i + 1;
    const parsed = CandidateRowSchema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        if (issue.code === 'unrecognized_keys') {
          for (const key of issue.keys) errors.push({ row, field: key, message: 'Unknown field' });
        } else {
          errors.push({ row, field: String(issue.path[0] ?? '(row)'), message: issue.message });
        }
      }
      return;
    }
    const ref = parsed.data.candidate_ref;
    const earlier = firstSeen.get(ref);
    if (earlier !== undefined) {
      errors.push({ row, field: 'candidate_ref', message: `Duplicate candidate_ref (also on row ${earlier})` });
      return;
    }
    firstSeen.set(ref, row);
    rows.push(parsed.data);
  });

  return errors.length ? { ok: false, errors } : { ok: true, rows };
};

/** Turn a request body into raw rows: JSON `{ rows: [...] }` / `[...]`, or a CSV string. */
export const extractRows = (contentType: string | undefined, body: unknown): { rows: unknown[] } | { errors: RowError[] } => {
  if (contentType?.startsWith('text/csv')) {
    if (typeof body !== 'string') return { errors: [{ row: 0, field: '(file)', message: 'Empty CSV body' }] };
    let records: Record<string, string>[];
    try {
      records = parseCsv(body, { columns: true, skip_empty_lines: true, trim: true, bom: true });
    } catch (err) {
      return { errors: [{ row: 0, field: '(file)', message: `Malformed CSV: ${(err as Error).message}` }] };
    }
    // Header problems are reported once, not once per row.
    const header = body.replace(/^﻿/, '').split(/\r?\n/, 1)[0].split(',').map((h) => h.trim());
    const missing = UPLOAD_COLUMNS.filter((c) => !header.includes(c));
    const unknown = header.filter((h) => !(UPLOAD_COLUMNS as readonly string[]).includes(h));
    const headerErrors: RowError[] = [
      ...(missing.length ? [{ row: 0, field: '(header)', message: `Missing column(s): ${missing.join(', ')}` }] : []),
      ...(unknown.length ? [{ row: 0, field: '(header)', message: `Unknown column(s): ${unknown.join(', ')}` }] : []),
    ];
    return headerErrors.length ? { errors: headerErrors } : { rows: records };
  }

  const rows = Array.isArray(body) ? body : (body as { rows?: unknown })?.rows;
  if (!Array.isArray(rows)) {
    return { errors: [{ row: 0, field: '(file)', message: 'Expected a JSON array of rows or { "rows": [...] }' }] };
  }
  return { rows };
};
