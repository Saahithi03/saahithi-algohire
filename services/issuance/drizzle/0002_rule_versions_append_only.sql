-- Rules are data and history is immutable: a rule change is a NEW row (version N+1).
-- Enforced in the database so no code path (or ad-hoc SQL) can rewrite a decided rule.
CREATE FUNCTION forbid_rule_version_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'course_rule_versions is append-only: insert a new version instead of %', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER course_rule_versions_append_only
  BEFORE UPDATE OR DELETE ON course_rule_versions
  FOR EACH ROW EXECUTE FUNCTION forbid_rule_version_mutation();
