import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { motion, AnimatePresence } from 'framer-motion'
import toast from 'react-hot-toast'
import api from '../../lib/api'
import useAuthStore from '../../store/authStore'
import { exportProfitAnalysisPdf } from '../../lib/profitAnalysisPdf'
import { formatMoney, chartMoneyTick, tooltipMoney } from '../../lib/currencies'
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis,
  CartesianGrid, Tooltip, ReferenceLine, Cell, Legend,
} from 'recharts'
import {
  FiZap, FiTrendingUp, FiTrendingDown, FiMinus, FiDownload,
  FiKey, FiCheckCircle, FiAlertTriangle, FiX, FiCalendar,
  FiEye, FiEyeOff, FiRefreshCw, FiShield, FiArrowRight,
} from 'react-icons/fi'

const GEMINI_MODELS = [
  { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Recommended)' },
  { value: 'gemini-1.5-pro', label: 'Gemini 1.5 Pro' },
  { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Fast)' },
  { value: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
]

function pctBadge(val) {
  const n = Number(val || 0)
  if (n > 0) return { cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: FiTrendingUp, text: `+${n}%` }
  if (n < 0) return { cls: 'bg-rose-50 text-rose-700 border-rose-200', icon: FiTrendingDown, text: `${n}%` }
  return { cls: 'bg-slate-100 text-slate-600 border-slate-200', icon: FiMinus, text: '0%' }
}

export default function ProfitAnalysisSection({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  branchFilter = '',
  branchName = 'All Branches',
}) {
  const { user } = useAuthStore()
  const isAdmin = user?.role === 'admin'
  const qc = useQueryClient()

  const [aiResponse, setAiResponse] = useState(null) // stores result from POST /profit-ai-analysis
  const [exportingPdf, setExportingPdf] = useState(false)
  const [showKeyModal, setShowKeyModal] = useState(false)
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [selectedModel, setSelectedModel] = useState('gemini-2.5-pro')
  const [showKeyText, setShowKeyText] = useState(false)

  const { data: analysisData, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['profit-analysis', startDate, endDate, branchFilter],
    queryFn: () => {
      const p = new URLSearchParams()
      if (startDate) p.set('startDate', startDate)
      if (endDate) p.set('endDate', endDate)
      if (branchFilter) p.set('branch', branchFilter)
      return api.get(`/system-metrics/profit-analysis?${p.toString()}`).then((r) => r.data)
    },
    staleTime: 30_000,
  })

  const geminiStatus = aiResponse?.geminiStatus || analysisData?.geminiStatus || { configured: false, model: 'gemini-2.5-pro', maskedKey: '', source: 'none' }

  // Prefer AI-merged forecast when analysis has been run for current range
  const effectiveData = useMemo(() => {
    if (!analysisData) return null
    if (
      aiResponse &&
      aiResponse.selectedRange?.startDate === analysisData.selectedRange?.startDate &&
      aiResponse.selectedRange?.endDate === analysisData.selectedRange?.endDate
    ) {
      return {
        ...analysisData,
        nextThreeMonthsForecast: aiResponse.nextThreeMonthsForecast || analysisData.nextThreeMonthsForecast,
        summary: aiResponse.summary || analysisData.summary,
      }
    }
    return analysisData
  }, [analysisData, aiResponse])

  const aiResult = useMemo(() => {
    if (!aiResponse?.ai) return null
    if (
      analysisData &&
      (aiResponse.selectedRange?.startDate !== analysisData.selectedRange?.startDate ||
        aiResponse.selectedRange?.endDate !== analysisData.selectedRange?.endDate)
    ) {
      return null
    }
    return aiResponse.ai
  }, [aiResponse, analysisData])

  const runAiMut = useMutation({
    mutationFn: () =>
      api
        .post('/system-metrics/profit-ai-analysis', {
          startDate,
          endDate,
          branch: branchFilter,
        })
        .then((r) => r.data),
    onSuccess: (res) => {
      setAiResponse(res)
      if (res.ai?.provider === 'gemini') {
        toast.success(`Gemini Pro analysis completed (${res.ai.modelUsed})!`)
      } else if (res.ai?.geminiConfigured) {
        toast.error(`Gemini failed, showing statistical forecast: ${res.ai.geminiError}`)
      } else {
        toast('Showing statistical forecast — connect Gemini Pro API for AI insights', { icon: 'ℹ️' })
      }
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Failed to run profit analysis')
    },
  })

  const saveGeminiMut = useMutation({
    mutationFn: (payload) => api.post('/system-metrics/gemini-config', payload).then((r) => r.data),
    onSuccess: (res) => {
      toast.success(res.message || 'Gemini Pro configuration saved!')
      setApiKeyInput('')
      setShowKeyModal(false)
      qc.invalidateQueries({ queryKey: ['profit-analysis'] })
    },
    onError: (err) => {
      toast.error(err.response?.data?.message || 'Failed to save Gemini API key')
    },
  })

  const handleOpenKeyModal = () => {
    setSelectedModel(geminiStatus.model || 'gemini-2.5-pro')
    setApiKeyInput('')
    setShowKeyText(false)
    setShowKeyModal(true)
  }

  const handleSaveKey = (e) => {
    e.preventDefault()
    if (!apiKeyInput.trim() && !geminiStatus.configured) {
      toast.error('Please enter your Gemini API key')
      return
    }
    saveGeminiMut.mutate({ apiKey: apiKeyInput.trim(), model: selectedModel })
  }

  const handleClearKey = () => {
    if (!window.confirm('Remove the stored Gemini API key from Settings?')) return
    saveGeminiMut.mutate({ clearKey: true, model: selectedModel })
  }

  const handleDownloadPdf = async () => {
    if (!effectiveData) {
      toast.error('Analysis data is still loading')
      return
    }
    try {
      setExportingPdf(true)
      await exportProfitAnalysisPdf({
        analysisData: effectiveData,
        aiResult,
        branchName,
      })
      toast.success('Profit Analysis PDF downloaded with Raxwo letterhead')
    } catch (err) {
      console.error(err)
      toast.error('Failed to generate PDF report')
    } finally {
      setExportingPdf(false)
    }
  }

  // Build combined chart data (Past 3M + Current + Next 3M)
  const chartData = useMemo(() => {
    if (!effectiveData) return []
    const past = (effectiveData.pastThreeMonths || []).map((m) => ({
      month: m.label,
      revenue: m.revenue,
      expenses: m.expenses,
      profit: m.profit,
      marginPct: m.marginPct,
      kind: 'actual',
    }))
    const curr = effectiveData.currentMonth
      ? [
          {
            month: `${effectiveData.currentMonth.label} *`,
            revenue: effectiveData.currentMonth.revenue,
            expenses: effectiveData.currentMonth.expenses,
            profit: effectiveData.currentMonth.profit,
            marginPct: effectiveData.currentMonth.marginPct,
            kind: 'current',
          },
        ]
      : []
    const next = (effectiveData.nextThreeMonthsForecast || []).map((m) => ({
      month: `${m.label} (Est.)`,
      revenue: m.projectedRevenue,
      expenses: m.projectedExpense,
      profit: m.projectedProfit,
      marginPct: m.marginPct,
      kind: 'forecast',
    }))
    return [...past, ...curr, ...next]
  }, [effectiveData])

  const summary = effectiveData?.summary || {}
  const rangeSum = effectiveData?.selectedRange?.summary || {}
  const growth = pctBadge(summary.growthVsPastPct)
  const GrowthIcon = growth.icon
  const tooltipStyle = { borderRadius: '10px', fontSize: '12px', border: 'none', boxShadow: '0 4px 16px rgba(0,0,0,0.08)' }

  return (
    <div className="space-y-5">
      {/* ── Main Card ── */}
      <div className="card card-body space-y-5 border border-slate-200/90 shadow-sm">
        {/* Header & Action Controls */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                <FiZap size={12} /> AI Profit Analysis
              </span>
              {geminiStatus.configured ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <FiCheckCircle size={11} /> {geminiStatus.model} Connected ({geminiStatus.maskedKey})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                  <FiAlertTriangle size={11} /> Gemini Pro API Not Connected
                </span>
              )}
            </div>
            <h3 className="text-lg font-bold text-primary font-heading">
              Profit Analysis: Past 3 Months vs Next 3 Months Forecast
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Compare realized profit for the past 3 months against Gemini Pro projected profit for the next 3 months, or export a custom date-range PDF report.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {isAdmin && (
              <button
                type="button"
                onClick={handleOpenKeyModal}
                className="btn-outline !py-2 !px-3 text-xs gap-1.5 border-slate-300 text-slate-700 hover:bg-slate-50"
              >
                <FiKey size={13} />
                {geminiStatus.configured ? 'Gemini Settings' : 'Connect Gemini API'}
              </button>
            )}
            <button
              type="button"
              onClick={() => refetch()}
              disabled={isFetching}
              className="btn-ghost !py-2 !px-2.5 text-xs border border-slate-200"
              title="Refresh Profit Data"
            >
              <FiRefreshCw size={14} className={isFetching ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={() => runAiMut.mutate()}
              disabled={runAiMut.isPending || isLoading}
              className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all disabled:opacity-60 cursor-pointer"
            >
              {runAiMut.isPending ? (
                <><span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Analyzing...</>
              ) : (
                <><FiZap size={13} /> Run AI Analysis</>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={exportingPdf || isLoading}
              className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm transition-colors disabled:opacity-60 cursor-pointer"
            >
              <FiDownload size={13} /> {exportingPdf ? 'Building PDF...' : 'Download PDF Report'}
            </button>
          </div>
        </div>

        {/* Custom Date Range Selector Bar for Report */}
        <div className="bg-slate-50/90 border border-slate-200/80 rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5 mr-1">
              <FiCalendar size={13} className="text-secondary" /> Select Month / Range:
            </span>
            <input
              type="month"
              value={endDate ? endDate.slice(0, 7) : ''}
              onChange={(e) => {
                const val = e.target.value
                if (!val) return
                const [y, m] = val.split('-').map(Number)
                const lastDay = new Date(y, m, 0).getDate()
                onStartDateChange?.(`${val}-01`)
                onEndDateChange?.(`${val}-${String(lastDay).padStart(2, '0')}`)
              }}
              className="form-input !py-1.5 !text-xs w-36 bg-white font-semibold"
              title="Pick a reference month (shows past 3 months + this month + next 3 months forecast)"
            />
            <span className="text-slate-300">|</span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => onStartDateChange?.(e.target.value)}
              className="form-input !py-1.5 !text-xs w-36 bg-white"
            />
            <FiArrowRight size={12} className="text-slate-400" />
            <input
              type="date"
              value={endDate}
              min={startDate || undefined}
              onChange={(e) => onEndDateChange?.(e.target.value)}
              className="form-input !py-1.5 !text-xs w-36 bg-white"
            />
            {/* Quick Range Buttons */}
            <div className="flex items-center gap-1.5 flex-wrap ml-1">
              {[
                {
                  label: 'Last 3M',
                  fn: () => {
                    const end = new Date()
                    const start = new Date(end.getFullYear(), end.getMonth() - 3, 1)
                    onStartDateChange?.(start.toISOString().split('T')[0])
                    onEndDateChange?.(end.toISOString().split('T')[0])
                  },
                },
                {
                  label: 'Last 6M',
                  fn: () => {
                    const end = new Date()
                    const start = new Date(end.getFullYear(), end.getMonth() - 6, 1)
                    onStartDateChange?.(start.toISOString().split('T')[0])
                    onEndDateChange?.(end.toISOString().split('T')[0])
                  },
                },
                {
                  label: 'This Year',
                  fn: () => {
                    const y = new Date().getFullYear()
                    onStartDateChange?.(`${y}-01-01`)
                    onEndDateChange?.(`${y}-12-31`)
                  },
                },
              ].map((q) => (
                <button
                  key={q.label}
                  type="button"
                  onClick={q.fn}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-semibold text-slate-600 transition-colors"
                >
                  {q.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs flex-wrap">
            <span className="text-slate-500">
              Range Rev: <strong className="text-slate-800">{formatMoney(rangeSum.revenue || 0)}</strong>
            </span>
            <span className="text-slate-300">|</span>
            <span className="text-slate-500">
              Exp: <strong className="text-rose-600">{formatMoney(rangeSum.expenses || 0)}</strong>
            </span>
            <span className="text-slate-300">|</span>
            <span className="text-slate-500">
              Profit:{' '}
              <strong className={(rangeSum.profit || 0) >= 0 ? 'text-emerald-600' : 'text-rose-600'}>
                {formatMoney(rangeSum.profit || 0)}
              </strong>{' '}
              ({rangeSum.marginPct ?? 0}%)
            </span>
          </div>
        </div>

        {/* Loading state */}
        {isLoading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-400">
            <div className="w-6 h-6 border-4 border-secondary/30 border-t-secondary rounded-full animate-spin" />
            Calculating profit analysis...
          </div>
        ) : (
          <>
            {/* 3-Column Comparison KPIs */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Past 3 Months */}
              <div className="rounded-2xl p-4 border border-emerald-200/80 bg-emerald-50/40 space-y-1">
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                  Past 3 Months Profit (Actual)
                </p>
                <p className={`text-2xl font-black font-heading ${(summary.pastTotalProfit || 0) >= 0 ? 'text-slate-900' : 'text-rose-700'}`}>
                  {formatMoney(summary.pastTotalProfit || 0)}
                </p>
                <p className="text-xs text-slate-600">
                  Avg/mo: <strong>{formatMoney(summary.pastAvgProfit || 0)}</strong> · Rev: {formatMoney(summary.pastTotalRevenue || 0)}
                </p>
              </div>

              {/* Selected / Current Month */}
              <div className="rounded-2xl p-4 border border-sky-200/80 bg-sky-50/40 space-y-1">
                <p className="text-[11px] font-bold uppercase tracking-wider text-sky-700">
                  Selected Month ({effectiveData?.referenceMonth})
                </p>
                <p className={`text-2xl font-black font-heading ${(effectiveData?.currentMonth?.profit || 0) >= 0 ? 'text-slate-900' : 'text-rose-700'}`}>
                  {formatMoney(effectiveData?.currentMonth?.profit || 0)}
                </p>
                <p className="text-xs text-slate-600">
                  Rev: {formatMoney(effectiveData?.currentMonth?.revenue || 0)} · Exp: {formatMoney(effectiveData?.currentMonth?.expenses || 0)}
                </p>
              </div>

              {/* Next 3 Months Forecast */}
              <div className="rounded-2xl p-4 border border-purple-200/80 bg-purple-50/40 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-purple-700">
                    Next 3 Months Forecast {aiResult?.provider === 'gemini' ? '(Gemini Pro)' : '(Est.)'}
                  </p>
                  <span className={`inline-flex items-center gap-0.5 text-[10px] font-bold px-2 py-0.5 rounded-full border ${growth.cls}`}>
                    <GrowthIcon size={10} /> {growth.text}
                  </span>
                </div>
                <p className={`text-2xl font-black font-heading ${(summary.forecastTotalProfit || 0) >= 0 ? 'text-purple-900' : 'text-rose-700'}`}>
                  {formatMoney(summary.forecastTotalProfit || 0)}
                </p>
                <p className="text-xs text-slate-600">
                  Avg/mo: <strong>{formatMoney(summary.forecastAvgProfit || 0)}</strong> · Rev: {formatMoney(summary.forecastTotalRevenue || 0)}
                </p>
              </div>
            </div>

            {/* Chart: Past 3M (Actual) + Current + Next 3M (Forecast) */}
            <div className="pt-2">
              <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
                <h4 className="text-sm font-bold text-slate-800">
                  7-Month Profit Trajectory (Past 3M → Current → Next 3M Forecast)
                </h4>
                <div className="flex items-center gap-3 text-[11px] font-medium text-slate-500">
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" /> Actual Profit</span>
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-sky-500" /> Current Month</span>
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-purple-500" /> Forecast Profit</span>
                  <span className="flex items-center gap-1"><span className="w-3 h-0.5 bg-blue-600" /> Revenue</span>
                </div>
              </div>

              <ResponsiveContainer width="100%" height={270}>
                <ComposedChart data={chartData} margin={{ top: 8, right: 10, left: 0, bottom: 5 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} tickFormatter={chartMoneyTick} />
                  <Tooltip formatter={(v, n) => tooltipMoney(v, n)} contentStyle={tooltipStyle} />
                  <ReferenceLine y={0} stroke="#cbd5e1" strokeWidth={1} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="profit" name="Net Profit" radius={[5, 5, 0, 0]} maxBarSize={44}>
                    {chartData.map((entry, idx) => (
                      <Cell
                        key={`cell-${idx}`}
                        fill={
                          entry.profit < 0
                            ? '#f43f5e'
                            : entry.kind === 'forecast'
                            ? '#8b5cf6'
                            : entry.kind === 'current'
                            ? '#0ea5e9'
                            : '#10b981'
                        }
                      />
                    ))}
                  </Bar>
                  <Line type="monotone" dataKey="revenue" name="Revenue" stroke="#2563eb" strokeWidth={2.2} dot={{ r: 3.5 }} />
                  <Line type="monotone" dataKey="expenses" name="Expenses" stroke="#ef4444" strokeWidth={1.8} strokeDasharray="4 4" dot={{ r: 3 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            {/* Breakdown Table */}
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-900 text-white uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-4 py-2.5">Month</th>
                    <th className="px-3 py-2.5 text-center">Type</th>
                    <th className="px-4 py-2.5 text-right">Revenue</th>
                    <th className="px-4 py-2.5 text-right">Expenses</th>
                    <th className="px-4 py-2.5 text-right">Net Profit</th>
                    <th className="px-3 py-2.5 text-center">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {chartData.map((row) => {
                    const isForecast = row.kind === 'forecast'
                    const isCurrent = row.kind === 'current'
                    return (
                      <tr key={row.month} className={isForecast ? 'bg-purple-50/30' : isCurrent ? 'bg-sky-50/30' : 'bg-white'}>
                        <td className="px-4 py-2.5 font-bold text-slate-800">{row.month.replace(' *', '').replace(' (Est.)', '')}</td>
                        <td className="px-3 py-2.5 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            isForecast
                              ? 'bg-purple-100 text-purple-700 border-purple-200'
                              : isCurrent
                              ? 'bg-sky-100 text-sky-700 border-sky-200'
                              : 'bg-emerald-100 text-emerald-700 border-emerald-200'
                          }`}>
                            {isForecast ? 'FORECAST' : isCurrent ? 'CURRENT' : 'ACTUAL'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-medium text-slate-700">{formatMoney(row.revenue)}</td>
                        <td className="px-4 py-2.5 text-right font-medium text-slate-600">{formatMoney(row.expenses)}</td>
                        <td className={`px-4 py-2.5 text-right font-bold ${row.profit >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                          {formatMoney(row.profit)}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono text-slate-600">{row.marginPct ?? 0}%</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* AI Analysis Result Panel */}
            <AnimatePresence>
              {aiResult?.analysis && (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  className="rounded-2xl border border-purple-200 bg-gradient-to-br from-purple-50/70 via-white to-indigo-50/50 p-5 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-purple-100">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-sm font-bold text-purple-950 flex items-center gap-1.5">
                          <FiZap className="text-purple-600" />
                          {aiResult.provider === 'gemini'
                            ? `Gemini Pro AI Profit Insights (${aiResult.modelUsed})`
                            : 'Statistical Profit Insights (Fallback)'}
                        </h4>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-purple-200 text-purple-700 uppercase">
                          Trend: {aiResult.analysis.trend}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Generated: {new Date(aiResult.generatedAt).toLocaleString('en-LK')}
                        {aiResult.geminiError && (
                          <span className="text-amber-700 font-medium ml-2">· Note: {aiResult.geminiError}</span>
                        )}
                      </p>
                    </div>

                    {/* Profit Health Score */}
                    <div className="flex items-center gap-3 bg-white px-3.5 py-2 rounded-xl border border-purple-200/80 shrink-0">
                      <div className="text-right">
                        <p className="text-[10px] font-bold uppercase text-slate-400">Health Score</p>
                        <p className="text-lg font-black text-purple-700 leading-none">
                          {aiResult.analysis.profitHealthScore}<span className="text-xs font-semibold text-slate-400">/100</span>
                        </p>
                      </div>
                      <div className="w-16 h-2.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            aiResult.analysis.profitHealthScore >= 70
                              ? 'bg-emerald-500'
                              : aiResult.analysis.profitHealthScore >= 45
                              ? 'bg-amber-500'
                              : 'bg-rose-500'
                          }`}
                          style={{ width: `${aiResult.analysis.profitHealthScore}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Narrative Insights */}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                    <div className="bg-white p-3.5 rounded-xl border border-purple-100 space-y-1">
                      <p className="text-[11px] font-bold uppercase text-purple-700">Executive Summary</p>
                      <p className="text-xs text-slate-700 leading-relaxed">{aiResult.analysis.executiveSummary}</p>
                    </div>
                    <div className="bg-white p-3.5 rounded-xl border border-emerald-100 space-y-1">
                      <p className="text-[11px] font-bold uppercase text-emerald-700">Past 3 Months Insight</p>
                      <p className="text-xs text-slate-700 leading-relaxed">{aiResult.analysis.pastThreeMonthsInsight}</p>
                    </div>
                    <div className="bg-white p-3.5 rounded-xl border border-sky-100 space-y-1">
                      <p className="text-[11px] font-bold uppercase text-sky-700">Current Month Status</p>
                      <p className="text-xs text-slate-700 leading-relaxed">{aiResult.analysis.currentMonthInsight}</p>
                    </div>
                  </div>

                  {/* Forecast Month-by-Month Rationale */}
                  {Array.isArray(aiResult.analysis.nextThreeMonthsForecast) && aiResult.analysis.nextThreeMonthsForecast.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {aiResult.analysis.nextThreeMonthsForecast.map((f) => (
                        <div key={f.month} className="bg-white p-3.5 rounded-xl border border-purple-200/70 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-slate-800">{f.month}</span>
                            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-purple-50 text-purple-700">
                              {f.confidence} conf.
                            </span>
                          </div>
                          <p className={`text-sm font-black ${f.projectedProfit >= 0 ? 'text-purple-700' : 'text-rose-600'}`}>
                            {formatMoney(f.projectedProfit)}
                          </p>
                          <p className="text-[11px] text-slate-500 leading-snug">{f.rationale}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Drivers, Risks & Recommendations */}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                    <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 space-y-1.5">
                      <p className="text-[11px] font-bold uppercase text-emerald-700">Key Profit Drivers</p>
                      <ul className="space-y-1 text-xs text-slate-600 list-disc pl-4">
                        {(aiResult.analysis.keyDrivers || []).map((item, i) => <li key={i}>{item}</li>)}
                      </ul>
                    </div>
                    <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 space-y-1.5">
                      <p className="text-[11px] font-bold uppercase text-rose-700">Risks & Watch Areas</p>
                      <ul className="space-y-1 text-xs text-slate-600 list-disc pl-4">
                        {(aiResult.analysis.risks || []).map((item, i) => <li key={i}>{item}</li>)}
                      </ul>
                    </div>
                    <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 space-y-1.5">
                      <p className="text-[11px] font-bold uppercase text-blue-700">Recommended Actions</p>
                      <ul className="space-y-1 text-xs text-slate-600 list-disc pl-4">
                        {(aiResult.analysis.recommendations || []).map((item, i) => <li key={i}>{item}</li>)}
                      </ul>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </>
        )}
      </div>

      {/* ── Gemini Pro API Settings Modal (Admin Only) ── */}
      {showKeyModal && createPortal(
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-[99999]">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden"
          >
            <div className="p-5 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <FiKey className="text-purple-600" /> Connect Gemini Pro API
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">Stored securely on the server (never exposed publicly)</p>
              </div>
              <button type="button" onClick={() => setShowKeyModal(false)} className="p-2 hover:bg-slate-100 rounded-lg text-slate-400">
                <FiX size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveKey} className="p-5 space-y-4">
              {geminiStatus.configured && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <FiShield size={14} /> Active Key: {geminiStatus.maskedKey} ({geminiStatus.source})
                  </span>
                  {geminiStatus.source === 'settings' && (
                    <button type="button" onClick={handleClearKey} className="text-rose-600 hover:underline font-bold">
                      Remove
                    </button>
                  )}
                </div>
              )}

              <div>
                <label className="form-label text-xs font-bold">Gemini API Key {geminiStatus.configured ? '(leave blank to keep current)' : '*'}</label>
                <div className="relative">
                  <input
                    type={showKeyText ? 'text' : 'password'}
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder="AIzaSy..."
                    className="form-input text-xs !pr-10 w-full font-mono"
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKeyText((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showKeyText ? <FiEyeOff size={14} /> : <FiEye size={14} />}
                  </button>
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Get a key from Google AI Studio (aistudio.google.com) → <em>Get API Key</em>. You can also set <code>GEMINI_API_KEY</code> in <code>server/.env</code>.
                </p>
              </div>

              <div>
                <label className="form-label text-xs font-bold">Model</label>
                <select
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  className="form-select text-xs w-full"
                >
                  {GEMINI_MODELS.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-400 mt-1">
                  If your key cannot access the selected model, the backend automatically falls back to a supported Gemini model.
                </p>
              </div>

              <div className="flex gap-2.5 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setShowKeyModal(false)} className="btn-ghost flex-1 justify-center">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saveGeminiMut.isPending}
                  className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold flex-1 flex items-center justify-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  {saveGeminiMut.isPending ? 'Testing & Saving...' : 'Test & Save Key'}
                </button>
              </div>
            </form>
          </motion.div>
        </div>,
        document.body,
      )}
    </div>
  )
}
