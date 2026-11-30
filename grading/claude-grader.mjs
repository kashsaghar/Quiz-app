#!/usr/bin/env node
// Helper used by the hourly Claude scheduled task to grade theory exams.
// Claude itself reads the PDFs and decides the marks; this script only moves
// data in and out of Supabase. No dependencies -- plain Node 18+ fetch.
//
// Required environment variables (set in the Claude cloud environment, never
// committed):
//   SUPABASE_URL               e.g. https://abcd1234.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY  Supabase -> Project Settings -> API -> service_role
//
// Commands:
//   node grading/claude-grader.mjs fetch [--limit 10]
//       Finds pending submissions, marks them 'grading', downloads the
//       exam paper / marking scheme / answer sheet into grading-work/<id>/
//       and writes grading-work/<id>/job.json. Prints a summary.
//   node grading/claude-grader.mjs save <submissionId> <result.json>
//       Validates Claude's result JSON and stores it (status -> graded).
//   node grading/claude-grader.mjs fail <submissionId> "<reason>"
//       Marks a submission as failed so the teacher sees why.
//   node grading/claude-grader.mjs release <submissionId>
//       Puts a claimed submission back to 'pending' (e.g. ran out of time).

import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'

// Tolerate values pasted with surrounding spaces or quotes.
const clean = (v) => (v || '').trim().replace(/^["']|["']$/g, '').trim()
const SUPABASE_URL = clean(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL).replace(/\/+$/, '')
const KEY = clean(process.env.SUPABASE_SERVICE_ROLE_KEY)

// Non-secret facts about the key (the JWT's role and project ref), printed
// on auth failures so a wrong key can be diagnosed without revealing it.
function describeKey() {
  try {
    const payload = JSON.parse(Buffer.from(KEY.split('.')[1], 'base64url').toString('utf8'))
    return `key role=${payload.role} ref=${payload.ref}, url host=${new URL(SUPABASE_URL).host}, key length=${KEY.length}`
  } catch {
    return `key is not a Supabase JWT (length=${KEY.length}, starts with "${KEY.slice(0, 3)}")`
  }
}
const WORK_DIR = 'grading-work'
// A submission left in 'grading' longer than this (a previous run crashed)
// is treated as pending again.
const STALE_MINUTES = 90

function die(msg) {
  console.error('ERROR: ' + msg)
  process.exit(1)
}

if (!SUPABASE_URL || !KEY) die('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set')

// New-style Supabase secret keys (sb_secret_...) go in the apikey header
// only; legacy service_role JWTs (eyJ...) also go in Authorization.
const headers = KEY.startsWith('sb_') ? { apikey: KEY } : { apikey: KEY, Authorization: `Bearer ${KEY}` }

async function rest(path, { method = 'GET', body } = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  if (!res.ok) {
    const hint = res.status === 401 ? ` [${describeKey()}]` : ''
    throw new Error(`${method} ${path} -> HTTP ${res.status}: ${text.slice(0, 300)}${hint}`)
  }
  return text ? JSON.parse(text) : null
}

async function download(url, useAuth) {
  const res = await fetch(url, { headers: useAuth ? headers : {} })
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status}) for ${url}`)
  return Buffer.from(await res.arrayBuffer())
}

const storageUrl = (bucket, path) =>
  `${SUPABASE_URL}/storage/v1/object/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`

async function updateSubmission(id, fields) {
  return rest(`theory_submissions?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: fields })
}

async function cmdFetch(args) {
  const limitIdx = args.indexOf('--limit')
  const limit = limitIdx >= 0 ? Math.max(1, parseInt(args[limitIdx + 1], 10) || 10) : 10

  // Recover submissions stuck in 'grading' from a crashed run. There's no
  // claimed-at column, so error_message carries the claim timestamp.
  const stuck = await rest(
    `theory_submissions?status=eq.grading&select=id,error_message`
  )
  for (const s of stuck) {
    const m = /^claimed:(.+)$/.exec(s.error_message || '')
    const claimedAt = m ? Date.parse(m[1]) : NaN
    if (!m || Number.isNaN(claimedAt) || Date.now() - claimedAt > STALE_MINUTES * 60_000) {
      await updateSubmission(s.id, { status: 'pending', error_message: null })
    }
  }

  const pending = await rest(
    `theory_submissions?status=eq.pending&answer_sheet_path=not.is.null` +
      `&select=id,exam_id,student_name,roll_number,answer_sheet_path,submitted_at` +
      `&order=submitted_at.asc&limit=${limit}`
  )

  if (pending.length === 0) {
    console.log('NO_PENDING: nothing to grade.')
    return
  }

  const examIds = [...new Set(pending.map((p) => p.exam_id))]
  const exams = await rest(
    `theory_exams?id=in.(${examIds.join(',')})&select=id,title,total_marks,exam_paper_url,marking_scheme_path`
  )
  const examById = Object.fromEntries(exams.map((e) => [e.id, e]))

  const jobs = []
  for (const sub of pending) {
    const exam = examById[sub.exam_id]
    const dir = join(WORK_DIR, sub.id)
    try {
      // Claim it so a concurrent/overlapping run doesn't grade it twice.
      const claimed = await rest(
        `theory_submissions?id=eq.${sub.id}&status=eq.pending`,
        { method: 'PATCH', body: { status: 'grading', error_message: `claimed:${new Date().toISOString()}` } }
      )
      if (!claimed || claimed.length === 0) continue // someone else took it

      if (!exam) throw new Error('Exam not found')
      if (!exam.exam_paper_url) throw new Error('This exam has no exam paper uploaded')

      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'paper.pdf'), await download(exam.exam_paper_url, false))
      if (exam.marking_scheme_path) {
        await writeFile(
          join(dir, 'scheme.pdf'),
          await download(storageUrl('marking-schemes', exam.marking_scheme_path), true)
        )
      }
      await writeFile(
        join(dir, 'answer.pdf'),
        await download(storageUrl('answer-sheets', sub.answer_sheet_path), true)
      )

      const job = {
        submissionId: sub.id,
        examTitle: exam.title,
        totalMarks: exam.total_marks,
        hasMarkingScheme: Boolean(exam.marking_scheme_path),
        studentName: sub.student_name,
        rollNumber: sub.roll_number,
        files: {
          examPaper: join(dir, 'paper.pdf'),
          markingScheme: exam.marking_scheme_path ? join(dir, 'scheme.pdf') : null,
          answerSheet: join(dir, 'answer.pdf'),
        },
        resultFile: join(dir, 'result.json'),
      }
      await writeFile(join(dir, 'job.json'), JSON.stringify(job, null, 2))
      jobs.push(job)
    } catch (err) {
      await updateSubmission(sub.id, { status: 'error', error_message: String(err.message || err).slice(0, 2000) })
      console.log(`SKIPPED ${sub.id} (${sub.student_name}): ${err.message}`)
    }
  }

  console.log(`CLAIMED ${jobs.length} submission(s). Job files:`)
  for (const j of jobs) {
    console.log(
      `- ${join(WORK_DIR, j.submissionId, 'job.json')}  | ${j.examTitle} | ${j.studentName}` +
        `${j.rollNumber ? ` (roll ${j.rollNumber})` : ''} | out of ${j.totalMarks}` +
        ` | marking scheme: ${j.hasMarkingScheme ? 'yes' : 'NO'}`
    )
  }
}

async function cmdSave([id, file]) {
  if (!id || !file) die('usage: save <submissionId> <result.json>')
  const job = JSON.parse(await readFile(join(WORK_DIR, id, 'job.json'), 'utf8').catch(() => 'null'))
  const [sub] = await rest(`theory_submissions?id=eq.${encodeURIComponent(id)}&select=id,exam_id`)
  if (!sub) die('Submission not found')
  const [exam] = await rest(`theory_exams?id=eq.${sub.exam_id}&select=total_marks`)
  const totalMarks = exam?.total_marks ?? job?.totalMarks

  let result
  try {
    result = JSON.parse(await readFile(file, 'utf8'))
  } catch (err) {
    die(`Could not parse ${file}: ${err.message}`)
  }

  // Validate the shape the teacher's results page expects.
  const problems = []
  if (!Array.isArray(result.questions) || result.questions.length === 0) problems.push('questions must be a non-empty array')
  for (const [i, q] of (result.questions || []).entries()) {
    if (typeof q.questionNumber !== 'string') problems.push(`questions[${i}].questionNumber must be a string`)
    for (const k of ['marksAwarded', 'marksPossible']) {
      if (typeof q[k] !== 'number' || !Number.isFinite(q[k]) || q[k] < 0) problems.push(`questions[${i}].${k} must be a number >= 0`)
    }
    if (typeof q.feedback !== 'string') problems.push(`questions[${i}].feedback must be a string`)
    if (q.marksAwarded > q.marksPossible) problems.push(`questions[${i}] awards more than possible`)
  }
  if (problems.length) die('Result JSON is invalid:\n  ' + problems.join('\n  '))

  // Recompute the total from the per-question marks rather than trusting it.
  const sum = result.questions.reduce((a, q) => a + q.marksAwarded, 0)
  const awarded = Math.round(Math.max(0, Math.min(sum, totalMarks)))
  result.totalAwarded = sum
  result.totalMarks = totalMarks
  result.gradedBy = 'claude'

  await updateSubmission(id, {
    status: 'graded',
    marks_awarded: awarded,
    grading_feedback: result,
    error_message: null,
    graded_at: new Date().toISOString(),
  })
  console.log(`SAVED ${id}: ${awarded} / ${totalMarks}`)
}

async function cmdFail([id, ...reason]) {
  if (!id) die('usage: fail <submissionId> "<reason>"')
  await updateSubmission(id, { status: 'error', error_message: (reason.join(' ') || 'Grading failed').slice(0, 2000) })
  console.log(`MARKED FAILED ${id}`)
}

async function cmdRelease([id]) {
  if (!id) die('usage: release <submissionId>')
  await updateSubmission(id, { status: 'pending', error_message: null })
  console.log(`RELEASED ${id}`)
}

const [cmd, ...rest_] = process.argv.slice(2)
const commands = { fetch: cmdFetch, save: cmdSave, fail: cmdFail, release: cmdRelease }
if (!commands[cmd]) die(`unknown command "${cmd ?? ''}". Use fetch | save | fail | release`)
commands[cmd](rest_).catch((err) => die(err.message || String(err)))
