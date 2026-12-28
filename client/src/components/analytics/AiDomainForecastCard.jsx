import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import api from '../../lib/api'
import { FiZap, FiTrendingUp, FiCheckSquare, FiAlertTriangle } from 'react-icons/fi'

export default function AiDomainForecastCard({
  domainType,
  title,
  subtitle,
  contextData,
  buttonLabel = 'Predict Next Steps (Gemini Pro)',
}) {
  const [result, setResult] = useState(null)

  const runMut = useMutation({
    mutationFn: () =>
      api.post('/system-metrics/ai-domain-analysis', {
        domainType,
        contextData,
      }).then((r) => r.data),
    onSuccess: (res) => {
      setResult(res)
      if (res.ai?.provider === 'gemini') {
        toast.success(`Gemini Pro prediction ready (${res.ai.modelUsed})!`)
      } else if (res.ai?.geminiConfigured) {
        toast.error(`Gemini failed, showing baseline prediction: ${res.ai.geminiError}`)
      } else {
        toast('Showing baseline prediction — connect Gemini Pro API for live AI forecasts', { icon: 'ℹ️' })
      }
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Failed to run AI prediction')
    },
  })

  const ai = result?.ai
  const analysis = ai?.analysis

  return (
    <div className="card card-body border border-purple-200/80 bg-gradient-to-br from-purple-50/50 via-white to-indigo-50/40 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h4 className="font-bold text-primary text-base flex items-center gap-2">
              <FiZap className="text-purple-600" /> {title}
            </h4>
            {ai && (
              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                ai.provider === 'gemini'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-700 border-amber-200'
              }`}>
                {ai.provider === 'gemini' ? `Gemini Pro (${ai.modelUsed})` : 'Baseline Engine'}
              </span>
            )}
          </div>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
        </div>

        <button
          type="button"
          onClick={() => runMut.mutate()}
          disabled={runMut.isPending}
          className="px-4 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all disabled:opacity-60 shrink-0 cursor-pointer"
        >
          {runMut.isPending ? (
            <><span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Predicting...</>
          ) : (
            <><FiZap size={13} /> {analysis ? 'Refresh AI Prediction' : buttonLabel}</>
          )}
        </button>
      </div>

      {analysis && (
        <div className="space-y-4 pt-2 border-t border-purple-100">
          <p className="text-sm text-slate-700 leading-relaxed bg-white/80 p-3.5 rounded-xl border border-slate-200/70">
            {analysis.executiveSummary}
          </p>

          <div className="grid lg:grid-cols-2 gap-4">
            {/* What Will Happen Next */}
            <div className="space-y-2.5">
              <h5 className="text-xs font-bold uppercase tracking-wider text-indigo-700 flex items-center gap-1.5">
                <FiTrendingUp size={13} /> What Will Happen Next (Predictions)
              </h5>
              <div className="space-y-2">
                {(analysis.whatWillHappenNext || []).map((p, idx) => (
                  <div key={idx} className="bg-white rounded-xl p-3 border border-indigo-100 shadow-sm">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[11px] font-bold text-indigo-600">{p.timeframe}</span>
                      <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                        p.confidence === 'high' ? 'bg-emerald-50 text-emerald-700' : p.confidence === 'low' ? 'bg-slate-100 text-slate-600' : 'bg-amber-50 text-amber-700'
                      }`}>{p.confidence} confidence</span>
                    </div>
                    <p className="text-xs text-slate-700 leading-relaxed">{p.prediction}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* What You Should Do Next */}
            <div className="space-y-2.5">
              <h5 className="text-xs font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                <FiCheckSquare size={13} /> What You Should Do Next (Action Plan)
              </h5>
              <div className="space-y-2">
                {(analysis.whatYouShouldDoNext || []).map((a, idx) => (
                  <div key={idx} className="bg-white rounded-xl p-3 border border-emerald-100 shadow-sm">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[11px] font-bold text-emerald-700">{a.timeline}</span>
                      <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                        a.priority === 'high' ? 'bg-rose-50 text-rose-700' : a.priority === 'low' ? 'bg-slate-100 text-slate-600' : 'bg-amber-50 text-amber-700'
                      }`}>{a.priority} priority</span>
                    </div>
                    <p className="text-xs font-semibold text-slate-800">{a.action}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">Impact: {a.expectedImpact}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {Array.isArray(analysis.keyRisks) && analysis.keyRisks.length > 0 && (
            <div className="bg-amber-50/70 border border-amber-200/70 rounded-xl p-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800 flex items-center gap-1.5 mb-1.5">
                <FiAlertTriangle size={12} /> Key Risks to Watch
              </p>
              <ul className="space-y-1">
                {analysis.keyRisks.map((r, i) => (
                  <li key={i} className="text-xs text-amber-900">• {r}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
