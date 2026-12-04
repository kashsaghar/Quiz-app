import { jsPDF } from 'jspdf'

const PAGE_WIDTH = 595
const PAGE_HEIGHT = 842
const MARGIN = 40
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2

const COLORS = {
  text: [30, 41, 59],
  muted: [100, 116, 139],
  full: [5, 122, 85],
  zero: [185, 28, 28],
  partial: [180, 83, 9],
  fullBg: [209, 250, 229],
  zeroBg: [254, 226, 226],
  partialBg: [254, 243, 199],
}

// Mirrors downloadStudentResultPdf (MCQ side) but for a theory exam's
// AI-graded submission: header (exam/student/marks) + overall feedback +
// one color-coded block per question with its awarded/possible marks and
// feedback, instead of a question-by-question answer comparison.
export function downloadTheoryResultPdf(examTitle, submission) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const feedback = submission.grading_feedback || {}
  const questions = feedback.questions || []
  let y = MARGIN

  const ensureSpace = (needed) => {
    if (y + needed > PAGE_HEIGHT - MARGIN) {
      doc.addPage()
      y = MARGIN
    }
  }

  // --- Header -----------------------------------------------------------
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(16)
  doc.setTextColor(...COLORS.text)
  doc.text(examTitle, MARGIN, y)
  y += 22

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(11)
  doc.setTextColor(...COLORS.muted)
  const pct = submission.total_marks > 0 ? Math.round((submission.marks_awarded / submission.total_marks) * 100) : 0
  const headerLines = [
    `Student: ${submission.student_name}${submission.roll_number ? `  ·  Roll Number: ${submission.roll_number}` : ''}`,
    `Marks: ${submission.marks_awarded} / ${submission.total_marks}  (${pct}%)`,
    `Submitted: ${new Date(submission.submitted_at).toLocaleString()}`,
  ]
  headerLines.forEach((line) => {
    doc.text(line, MARGIN, y)
    y += 15
  })

  y += 6
  doc.setDrawColor(226, 232, 240)
  doc.line(MARGIN, y, PAGE_WIDTH - MARGIN, y)
  y += 20

  // --- Overall feedback ---------------------------------------------------
  if (feedback.overallFeedback) {
    doc.setFont('helvetica', 'italic')
    doc.setFontSize(10)
    doc.setTextColor(...COLORS.text)
    const lines = doc.splitTextToSize(feedback.overallFeedback, CONTENT_WIDTH)
    lines.forEach((line) => {
      ensureSpace(14)
      doc.text(line, MARGIN, y)
      y += 14
    })
    y += 12
  }

  // --- Per-question breakdown ---------------------------------------------
  questions.forEach((q, i) => {
    const isFull = q.marksAwarded >= q.marksPossible
    const isZero = q.marksAwarded <= 0
    const tone = isZero ? 'zero' : isFull ? 'full' : 'partial'

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11)
    const headingHeight = 16
    const feedbackLines = doc.splitTextToSize(q.feedback || '', CONTENT_WIDTH - 24)
    const blockHeight = headingHeight + feedbackLines.length * 13 + 16

    ensureSpace(blockHeight)

    doc.setFillColor(...COLORS[`${tone}Bg`])
    doc.roundedRect(MARGIN, y - 12, CONTENT_WIDTH, blockHeight, 4, 4, 'F')

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11)
    doc.setTextColor(...COLORS.text)
    doc.text(`Question ${q.questionNumber ?? i + 1}`, MARGIN + 10, y)
    doc.setTextColor(...COLORS[tone])
    doc.text(`${q.marksAwarded} / ${q.marksPossible}`, PAGE_WIDTH - MARGIN - 10, y, { align: 'right' })
    y += headingHeight

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9.5)
    doc.setTextColor(...COLORS.muted)
    feedbackLines.forEach((line) => {
      doc.text(line, MARGIN + 10, y)
      y += 13
    })

    y += 16
  })

  if (questions.length === 0) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(10)
    doc.setTextColor(...COLORS.muted)
    doc.text('No per-question breakdown is available for this submission.', MARGIN, y)
  }

  const safeName = `${submission.student_name}_${examTitle}`.replace(/[^a-z0-9]+/gi, '_').toLowerCase()
  doc.save(`${safeName || 'student'}_result.pdf`)
}
