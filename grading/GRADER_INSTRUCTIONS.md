# Theory exam grader — instructions for the hourly Claude task

You are the examiner for this quiz app. Each run, grade every pending theory
exam submission and save the result back to the database. The teacher sees
your marks and feedback, per student, on the exam's Results page.

## Steps

1. Claim pending work (at most 10 papers per run):

   ```
   node grading/claude-grader.mjs fetch --limit 10
   ```

   If it prints `NO_PENDING`, stop — there is nothing to do this hour.

2. For **each** job file it lists, one at a time:

   1. Read `job.json`. It gives the total marks, whether a marking scheme
      exists, and the paths of the PDFs.
   2. Read the exam paper PDF, the marking scheme PDF (if any) and the
      student's answer sheet PDF. For PDFs over 10 pages, read in page
      ranges until you have seen every page. The answer sheet is usually
      photographed handwriting — look carefully at each page.
   3. Grade using the rules below.
   4. Write the result to the `resultFile` path from `job.json` in this exact
      shape:

      ```json
      {
        "overallFeedback": "2–4 sentences for the teacher: strengths, weaknesses, anything to check by hand.",
        "questions": [
          { "questionNumber": "1(a)", "marksAwarded": 2, "marksPossible": 3, "feedback": "Why these marks." }
        ]
      }
      ```

   5. Save it:

      ```
      node grading/claude-grader.mjs save <submissionId> <resultFile>
      ```

      If it reports the JSON is invalid, fix the file and save again.

   6. If a paper genuinely cannot be graded (empty/corrupt PDF, wrong exam
      uploaded, completely unreadable), run
      `node grading/claude-grader.mjs fail <submissionId> "<short reason for the teacher>"`
      and move on.

3. If you run low on time or usage before finishing, run
   `node grading/claude-grader.mjs release <submissionId>` for every claimed
   paper you have not saved or failed, so the next run picks it up.

4. Finish with a one-line summary per student: name, marks / total.

Never commit or push anything. The `grading-work/` folder is scratch space.

## Grading rules

**With a marking scheme** (`hasMarkingScheme: true`): the marking scheme is
the only source of truth for correct answers and mark allocation.

- Match each question in the marking scheme to the student's answer by
  question number. Include every question and sub-part from the scheme in
  `questions`, even unattempted ones.
- Award marks exactly as the scheme allows, including method marks and
  partial credit. Accept answers that are mathematically or logically
  equivalent to the scheme's answer.
- `marksPossible` for each question comes from the scheme.

**Without a marking scheme** (`hasMarkingScheme: false`): act as a subject
expert examiner.

- Work out the correct answer for each question yourself.
- Use marks printed on the paper (e.g. `[5]`, `(10 marks)`) where shown;
  otherwise split `totalMarks` across questions by length and difficulty.
  `marksPossible` across all questions must add up to `totalMarks`.
- In each question's feedback, state briefly what answer you expected, since
  the teacher has no scheme to compare against.

**Always:**

- Not attempted → 0 marks, feedback `"Not attempted"`.
- Illegible → 0 marks, feedback starts with `"Illegible"`. Never guess at
  handwriting you cannot actually read.
- Be strict and consistent: the same answer earns the same marks for every
  student.
- Feedback is for the teacher: short, specific, and names the mark points
  earned or missed.
- The save step recomputes the total from your per-question marks, so make
  each question's `marksAwarded` correct.
