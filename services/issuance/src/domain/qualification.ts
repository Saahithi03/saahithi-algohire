/**
 * Qualification is a PURE function of (candidate scores, rule): no DB, no clock,
 * no I/O. Same inputs always give the same answer, so a stored decision can be
 * re-derived and explained from (candidate row, rule_version_id) at any time.
 */
export type QualificationRule = {
  minAttendance: number;
  minMarks: number;
  practicalRequired: boolean;
};

export type CandidateScores = {
  attendancePct: number;
  marks: number;
  practicalPassed: boolean;
};

export type Evaluation = { qualified: boolean; reasons: string[] };

export const evaluate = (c: CandidateScores, rule: QualificationRule): Evaluation => {
  const reasons: string[] = [];
  if (c.attendancePct < rule.minAttendance) {
    reasons.push(`Attendance ${c.attendancePct}% is below the required ${rule.minAttendance}%`);
  }
  if (c.marks < rule.minMarks) {
    reasons.push(`Marks ${c.marks} are below the pass mark ${rule.minMarks}`);
  }
  if (rule.practicalRequired && !c.practicalPassed) {
    reasons.push('Practical assessment is required but was not passed');
  }
  return { qualified: reasons.length === 0, reasons };
};
