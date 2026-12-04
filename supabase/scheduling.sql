-- ============================================================================
-- Quiz / theory exam scheduling — ADDITIVE migration.
--
-- Run this once in the Supabase SQL Editor, AFTER schema.sql and
-- theory_schema.sql. Safe to re-run — it only adds two columns (defaulted so
-- every existing quiz/exam stays exactly as open as it already was) and
-- replaces a couple of policies/functions with content-identical versions
-- plus one extra check. It never drops or touches any quiz, question, exam
-- or submission data.
--
-- Lets a teacher keep a quiz/theory exam hidden from students until they
-- flip it open (or schedule a specific opens_at time) from the Dashboard.
-- Before that, the student link shows a "hasn't started yet" screen instead
-- of the quiz/exam, and the questions / exam paper are not readable even via
-- a direct API call -- not just hidden in the UI -- except to the owning
-- teacher, who can always see their own quiz/exam regardless of its status.
-- ============================================================================

alter table public.quizzes add column if not exists is_open boolean not null default true;
alter table public.quizzes add column if not exists opens_at timestamptz;

alter table public.theory_exams add column if not exists is_open boolean not null default true;
alter table public.theory_exams add column if not exists opens_at timestamptz;

-- ---------------------------------------------------------------- questions --
-- Was `using (true)` (anyone, any time). Now: the owning teacher always,
-- everyone else only once the quiz is actually open.
drop policy if exists "questions_public_read" on public.questions;
create policy "questions_public_read"
  on public.questions for select
  using (
    exists (
      select 1 from public.quizzes q
      where q.id = quiz_id
        and (
          q.teacher_id = auth.uid()
          or (q.is_open and (q.opens_at is null or q.opens_at <= now()))
        )
    )
  );

-- ------------------------------------------------------------- exam-papers --
-- Same idea for the theory exam's downloadable question paper.
drop policy if exists "exam_papers_public_read" on storage.objects;
create policy "exam_papers_public_read"
  on storage.objects for select
  using (
    bucket_id = 'exam-papers'
    and exists (
      select 1 from public.theory_exams te
      where te.id::text = (storage.foldername(name))[1]
        and (
          te.teacher_id = auth.uid()
          or (te.is_open and (te.opens_at is null or te.opens_at <= now()))
        )
    )
  );

-- ============================================================================
-- RPCs — redefined (same signature, so this is a transparent upgrade) to
-- also refuse a submission for a quiz/exam that isn't open, in case someone
-- calls the RPC directly instead of going through the student page (which
-- already hides the register/upload form while closed).
-- ============================================================================

create or replace function public.submit_quiz(
  p_quiz_id     uuid,
  p_student_name text,
  p_roll_number  text,
  p_answers      jsonb
)
returns table (
  submission_id   uuid,
  score           int,
  total_questions int,
  submitted_at    timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total        int;
  v_score        int;
  v_submission_id uuid;
  v_submitted_at timestamptz;
begin
  if p_student_name is null or btrim(p_student_name) = '' then
    raise exception 'Student name is required';
  end if;

  if not exists (select 1 from public.quizzes where id = p_quiz_id) then
    raise exception 'Quiz not found';
  end if;

  if not exists (
    select 1 from public.quizzes
    where id = p_quiz_id
      and is_open
      and (opens_at is null or opens_at <= now())
  ) then
    raise exception 'This quiz is not open yet';
  end if;

  select count(*) into v_total
  from public.questions
  where quiz_id = p_quiz_id;

  select count(*) into v_score
  from public.questions q
  join public.quiz_answers a on a.question_id = q.id
  where q.quiz_id = p_quiz_id
    and upper(btrim(coalesce(p_answers ->> q.id::text, ''))) = upper(a.correct_option);

  insert into public.submissions (quiz_id, student_name, roll_number, answers, score, total_questions)
  values (
    p_quiz_id,
    btrim(p_student_name),
    nullif(btrim(coalesce(p_roll_number, '')), ''),
    coalesce(p_answers, '{}'::jsonb),
    v_score,
    v_total
  )
  returning id, submissions.submitted_at into v_submission_id, v_submitted_at;

  return query select v_submission_id, v_score, v_total, v_submitted_at;
end;
$$;

revoke all on function public.submit_quiz(uuid, text, text, jsonb) from public;
grant execute on function public.submit_quiz(uuid, text, text, jsonb) to anon, authenticated;

create or replace function public.create_theory_submission(
  p_exam_id      uuid,
  p_student_name text,
  p_roll_number  text
)
returns table (submission_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_student_name is null or btrim(p_student_name) = '' then
    raise exception 'Student name is required';
  end if;

  if not exists (select 1 from public.theory_exams where id = p_exam_id) then
    raise exception 'Exam not found';
  end if;

  if not exists (
    select 1 from public.theory_exams
    where id = p_exam_id
      and is_open
      and (opens_at is null or opens_at <= now())
  ) then
    raise exception 'This exam is not open yet';
  end if;

  insert into public.theory_submissions (exam_id, student_name, roll_number)
  values (p_exam_id, btrim(p_student_name), nullif(btrim(coalesce(p_roll_number, '')), ''))
  returning id into v_id;

  return query select v_id;
end;
$$;

revoke all on function public.create_theory_submission(uuid, text, text) from public;
grant execute on function public.create_theory_submission(uuid, text, text) to anon, authenticated;

-- ============================================================================
-- Done. Run this once in the Supabase SQL Editor after schema.sql and
-- theory_schema.sql. No Vercel env vars or redeploy needed for this one --
-- it's pure database; the frontend code that uses it ships alongside it.
-- ============================================================================
