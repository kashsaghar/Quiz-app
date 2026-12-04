import { useState } from 'react'
import { Lock, Unlock, Clock } from 'lucide-react'
import { isAvailable, availabilityLabel } from '../utils/availability'

// Open/close + schedule control used by both the MCQ quiz cards and the
// theory exam cards on the Dashboard. `item` just needs { is_open, opens_at }
// -- the caller's onSave(patch) decides which table/row to update.
export default function AvailabilityControl({ item, onSave, saving }) {
  const [scheduling, setScheduling] = useState(false)
  const [scheduleValue, setScheduleValue] = useState('')

  const live = isAvailable(item)
  const label = availabilityLabel(item)
  const tone = !item.is_open
    ? 'border-red-200 bg-red-50 text-red-700'
    : live
      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
      : 'border-amber-200 bg-amber-50 text-amber-700'

  return (
    <div className="mt-3 border-t border-slate-100 pt-3">
      <div className="flex items-center justify-between gap-2">
        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${tone}`}>{label}</span>
        <div className="flex gap-1.5">
          {live ? (
            <button
              onClick={() => onSave({ is_open: false, opens_at: null })}
              disabled={saving}
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-60"
            >
              <Lock className="h-3.5 w-3.5" /> Close
            </button>
          ) : (
            <button
              onClick={() => onSave({ is_open: true, opens_at: null })}
              disabled={saving}
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-60"
            >
              <Unlock className="h-3.5 w-3.5" /> Open now
            </button>
          )}
          <button
            onClick={() => setScheduling((s) => !s)}
            className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50"
          >
            <Clock className="h-3.5 w-3.5" /> Schedule
          </button>
        </div>
      </div>

      {scheduling && (
        <div className="mt-2 flex items-center gap-2">
          <input
            type="datetime-local"
            value={scheduleValue}
            onChange={(e) => setScheduleValue(e.target.value)}
            className="flex-1 rounded-lg border border-slate-200 px-2 py-1 text-xs focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
          <button
            onClick={() => {
              if (!scheduleValue) return
              onSave({ is_open: true, opens_at: new Date(scheduleValue).toISOString() })
              setScheduling(false)
              setScheduleValue('')
            }}
            disabled={saving || !scheduleValue}
            className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            Set
          </button>
        </div>
      )}
    </div>
  )
}
