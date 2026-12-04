import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, FileText, ClipboardCheck, X } from 'lucide-react'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../context/AuthContext'
import { updateTheoryExamFiles } from '../utils/theoryStorage'
import Spinner from '../components/Spinner'

export default function EditTheoryExam() {
  const { examId } = useParams()
  const { user } = useAuth()
  const navigate = useNavigate()

  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)

  const [title, setTitle] = useState('')
  const [totalMarks, setTotalMarks] = useState(100)
  const [hasExamPaper, setHasExamPaper] = useState(false)
  const [hadMarkingScheme, setHadMarkingScheme] = useState(false)
  const [removeMarkingScheme, setRemoveMarkingScheme] = useState(false)

  const [examPaperFile, setExamPaperFile] = useState(null)
  const [markingSchemeFile, setMarkingSchemeFile] = useState(null)

  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')

  useEffect(() => {
    let active = true

    async function load() {
      const { data: exam, error } = await supabase
        .from('theory_exams')
        .select('id, title, total_marks, teacher_id, exam_paper_url, marking_scheme_path')
        .eq('id', examId)
        .single()

      if (error || !exam || exam.teacher_id !== user.id) {
        if (active) {
          setNotFound(true)
          setLoading(false)
        }
        return
      }

      if (!active) return
      setTitle(exam.title)
      setTotalMarks(exam.total_marks)
      setHasExamPaper(Boolean(exam.exam_paper_url))
      setHadMarkingScheme(Boolean(exam.marking_scheme_path))
      setLoading(false)
    }

    load()
    return () => {
      active = false
    }
  }, [examId, user.id])

  const markingSchemeWillExist = markingSchemeFile ? true : removeMarkingScheme ? false : hadMarkingScheme

  const canSave = title.trim().length > 0 && Number(totalMarks) > 0 && (hasExamPaper || examPaperFile)

  const handleSave = async () => {
    setSaveError('')
    setSaving(true)
    try {
      const { error: examError } = await supabase
        .from('theory_exams')
        .update({ title: title.trim(), total_marks: Number(totalMarks) })
        .eq('id', examId)
      if (examError) throw examError

      await updateTheoryExamFiles(examId, {
        examPaperFile,
        markingSchemeFile,
        removeMarkingScheme: removeMarkingScheme && !markingSchemeFile,
      })

      navigate('/dashboard')
    } catch (err) {
      setSaveError(err.message || 'Something went wrong while saving.')
      setSaving(false)
    }
  }

  if (loading) return <Spinner label="Loading theory exam…" />

  if (notFound) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-center">
        <p className="text-slate-600">Theory exam not found, or you don't have access to it.</p>
        <button onClick={() => navigate('/dashboard')} className="text-sm font-semibold text-indigo-600">
          ← Back to dashboard
        </button>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-4">
          <button onClick={() => navigate('/dashboard')} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="font-semibold text-slate-900">Edit Theory Exam</h1>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-8">
        <div className="space-y-6 rounded-2xl border border-slate-200 bg-white p-6">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Exam Title *</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Physics Mid-Term"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Total Marks *</label>
            <input
              type="number"
              min={1}
              value={totalMarks}
              onChange={(e) => setTotalMarks(e.target.value)}
              className="w-32 rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Exam Paper (PDF) *</label>
            <p className="mb-1.5 text-xs text-slate-400">
              {examPaperFile ? 'Replacing the current paper on save.' : 'Students download this to attempt the exam. Pick a new file to replace it.'}
            </p>
            <FilePicker file={examPaperFile} onPick={setExamPaperFile} icon={FileText} />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Marking Scheme (PDF) — optional</label>
            <p className="mb-1.5 text-xs text-slate-400">
              Kept private — only you can see this. {markingSchemeWillExist
                ? 'If you upload a new file it replaces the current one.'
                : `Leaving this out means the AI grader works out the correct answer and mark allocation for each question itself from the exam paper and ${totalMarks || 0} total marks.`}
            </p>
            {hadMarkingScheme && !removeMarkingScheme && !markingSchemeFile ? (
              <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                <ClipboardCheck className="h-5 w-5 shrink-0 text-slate-400" />
                <span className="flex-1">A marking scheme is already uploaded.</span>
                <button
                  type="button"
                  onClick={() => setRemoveMarkingScheme(true)}
                  className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                >
                  <X className="h-3.5 w-3.5" /> Remove
                </button>
              </div>
            ) : (
              <FilePicker file={markingSchemeFile} onPick={setMarkingSchemeFile} icon={ClipboardCheck} />
            )}
            {removeMarkingScheme && !markingSchemeFile && (
              <p className="mt-1.5 text-xs text-amber-600">
                Marking scheme will be removed on save.{' '}
                <button type="button" onClick={() => setRemoveMarkingScheme(false)} className="font-semibold underline">
                  Undo
                </button>
              </p>
            )}
          </div>

          {saveError && <p className="text-sm text-red-600">{saveError}</p>}

          <div className="flex gap-3 border-t border-slate-100 pt-5">
            <button
              onClick={() => navigate('/dashboard')}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={!canSave || saving}
              className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {saving ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </div>
      </main>
    </div>
  )
}

function FilePicker({ file, onPick, icon: Icon }) {
  return (
    <label className="flex cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed border-slate-200 px-4 py-4 text-sm text-slate-500 hover:border-indigo-300 hover:bg-indigo-50/30">
      <Icon className="h-5 w-5 shrink-0 text-slate-400" />
      <span className="flex-1 truncate">{file ? file.name : 'Click to choose a PDF file'}</span>
      <input
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={(e) => e.target.files?.[0] && onPick(e.target.files[0])}
      />
    </label>
  )
}
