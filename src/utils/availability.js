// Shared "is this quiz/theory exam visible to students right now" check,
// used by the teacher Dashboard (status badge) and the student-facing pages
// (whether to show a "hasn't started yet" screen). This mirrors, but does
// not replace, the real gate enforced server-side by RLS/RPCs in
// supabase/scheduling.sql -- a closed/not-yet-open quiz's questions (or a
// theory exam's paper) are unreadable at the database level regardless of
// what this function says, so this is purely for display.
export function isAvailable(item) {
  if (!item || !item.is_open) return false
  if (!item.opens_at) return true
  return new Date(item.opens_at) <= new Date()
}

export function availabilityLabel(item) {
  if (!item.is_open) return 'Closed'
  if (item.opens_at && new Date(item.opens_at) > new Date()) {
    return `Opens ${new Date(item.opens_at).toLocaleString()}`
  }
  return 'Live'
}
