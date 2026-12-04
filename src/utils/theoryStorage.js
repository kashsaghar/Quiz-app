import { supabase } from '../lib/supabaseClient'

// Uploads a newly created theory exam's paper (public bucket) and, if
// provided, its marking scheme (private bucket), then points the exam row
// at both. Called once, right after the theory_exams row itself is inserted
// (its id is needed for the storage path), mirroring
// uploadDiagramImages()'s quiz-id-first pattern.
//
// markingSchemeFile is optional -- without one, the grading function falls
// back to having the AI grader work out correct answers and mark allocation itself.
export async function uploadTheoryExamFiles(examId, examPaperFile, markingSchemeFile) {
  const examPaperPath = `${examId}/paper.pdf`
  const { error: paperError } = await supabase.storage
    .from('exam-papers')
    .upload(examPaperPath, examPaperFile, { contentType: 'application/pdf', upsert: true })
  if (paperError) throw paperError

  const { data: publicUrlData } = supabase.storage.from('exam-papers').getPublicUrl(examPaperPath)

  let markingSchemePath = null
  if (markingSchemeFile) {
    markingSchemePath = `${examId}/scheme.pdf`
    const { error: schemeError } = await supabase.storage
      .from('marking-schemes')
      .upload(markingSchemePath, markingSchemeFile, { contentType: 'application/pdf', upsert: true })
    if (schemeError) throw schemeError
  }

  const { error: updateError } = await supabase
    .from('theory_exams')
    .update({ exam_paper_url: publicUrlData.publicUrl, marking_scheme_path: markingSchemePath })
    .eq('id', examId)
  if (updateError) throw updateError
}

// Updates an existing theory exam's files. Unlike uploadTheoryExamFiles
// (used at creation, where the exam paper is always provided), every piece
// here is optional -- the teacher may only be changing the title/marks, or
// replacing just one file, or removing the marking scheme entirely.
export async function updateTheoryExamFiles(examId, { examPaperFile, markingSchemeFile, removeMarkingScheme } = {}) {
  const updates = {}

  if (examPaperFile) {
    const examPaperPath = `${examId}/paper.pdf`
    const { error: paperError } = await supabase.storage
      .from('exam-papers')
      .upload(examPaperPath, examPaperFile, { contentType: 'application/pdf', upsert: true })
    if (paperError) throw paperError
    const { data: publicUrlData } = supabase.storage.from('exam-papers').getPublicUrl(examPaperPath)
    updates.exam_paper_url = publicUrlData.publicUrl
  }

  if (markingSchemeFile) {
    const markingSchemePath = `${examId}/scheme.pdf`
    const { error: schemeError } = await supabase.storage
      .from('marking-schemes')
      .upload(markingSchemePath, markingSchemeFile, { contentType: 'application/pdf', upsert: true })
    if (schemeError) throw schemeError
    updates.marking_scheme_path = markingSchemePath
  } else if (removeMarkingScheme) {
    updates.marking_scheme_path = null
  }

  if (Object.keys(updates).length === 0) return

  const { error: updateError } = await supabase.from('theory_exams').update(updates).eq('id', examId)
  if (updateError) throw updateError
}

// Uploads a student's worked answer sheet and attaches it to their
// submission row via the attach_theory_answer_sheet() RPC (the only way the
// answer_sheet_path column can be written from the client).
export async function uploadStudentAnswerSheet(examId, submissionId, answerSheetFile) {
  const path = `${examId}/${submissionId}.pdf`
  const { error: uploadError } = await supabase.storage
    .from('answer-sheets')
    .upload(path, answerSheetFile, { contentType: 'application/pdf', upsert: false })
  if (uploadError) throw uploadError

  const { error: attachError } = await supabase.rpc('attach_theory_answer_sheet', {
    p_submission_id: submissionId,
    p_answer_sheet_path: path,
  })
  if (attachError) throw attachError
}

// Which grader handles theory submissions:
//   'claude' (default) -- submissions stay "pending" in the database and a
//     scheduled Claude task (see grading/GRADER_INSTRUCTIONS.md) picks them
//     up and grades them every hour. No AI API key needed in this app.
//   'gemini' -- the old behaviour: the browser calls /api/grade-theory right
//     after upload, which grades instantly using GEMINI_API_KEY.
export const GRADING_MODE = import.meta.env.VITE_GRADING_MODE === 'gemini' ? 'gemini' : 'claude'

// Fire-and-forget: in Gemini mode, asks the serverless grading function to
// grade a submission. In Claude mode this does nothing -- the submission is
// already "pending" and the hourly Claude task will grade it. Failures here
// are non-fatal for the student (their answer sheet is already saved).
export async function triggerGrading(submissionId) {
  if (GRADING_MODE !== 'gemini') return
  try {
    await fetch('/api/grade-theory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ submissionId }),
    })
  } catch {
    // Ignored on purpose -- see comment above.
  }
}

// Teacher's "Grade now"/"Regrade" button. In Gemini mode this grades
// immediately; in Claude mode it puts the submission back in the queue
// (status -> pending) so the next hourly Claude run grades it.
export async function requestRegrade(submissionId) {
  if (GRADING_MODE === 'gemini') {
    await fetch('/api/grade-theory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ submissionId }),
    })
    return
  }
  const { error } = await supabase.rpc('request_theory_regrade', { p_submission_id: submissionId })
  if (error) throw error
}
