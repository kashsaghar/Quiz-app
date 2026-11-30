-- ============================================================================
-- Claude grading queue — ADDITIVE migration.
--
-- Run this once in the Supabase SQL Editor, AFTER theory_schema.sql.
-- Safe to re-run. It only adds one function; it changes no tables, data or
-- policies.
--
-- In Claude mode, submissions sit in theory_submissions with
-- status = 'pending' until the hourly Claude scheduled task grades them
-- (see grading/GRADER_INSTRUCTIONS.md). Teachers still have no UPDATE rights
-- on theory_submissions, so this RPC is how the "Regrade"/"Retry" button
-- puts a submission back in the queue. It can only ever reset the status to
-- 'pending' -- it can never write marks.
-- ============================================================================

-- The grader connects with the project's secret (service_role) key. Newer
-- Supabase projects don't give service_role table privileges automatically,
-- so grant exactly what the grader needs: read exams, read/update
-- submissions.
grant usage on schema public to service_role;
grant select on public.theory_exams to service_role;
grant select, update on public.theory_submissions to service_role;

create or replace function public.request_theory_regrade(p_submission_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.theory_submissions ts
  set status = 'pending', error_message = null
  where ts.id = p_submission_id
    and ts.answer_sheet_path is not null
    and exists (
      select 1 from public.theory_exams te
      where te.id = ts.exam_id and te.teacher_id = auth.uid()
    );

  if not found then
    raise exception 'Submission not found, has no answer sheet, or you do not own this exam';
  end if;
end;
$$;

revoke all on function public.request_theory_regrade(uuid) from public;
grant execute on function public.request_theory_regrade(uuid) to authenticated;
