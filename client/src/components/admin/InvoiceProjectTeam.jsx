import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import toast from 'react-hot-toast'
import { FiUsers, FiX, FiPlus, FiExternalLink } from 'react-icons/fi'
import api from '../../lib/api'
import { assignableEmployeesUrl } from '../../lib/employeeApi'

const idOf = (v) => String(v?._id || v || '')

/** Project / team status shown in the invoice list. */
export function ProjectTeamStatus({ invoice, onManage, compact = false }) {
  const project = invoice.project
  if (!project) {
    return (
      <div className="flex flex-col items-start gap-1">
        <span className="badge badge-gray text-[10px]">No project</span>
        <button type="button" onClick={onManage} className="text-xs text-secondary hover:underline inline-flex items-center gap-1">
          <FiPlus size={11} /> Create project
        </button>
      </div>
    )
  }
  const team = project.assignedEmployees || []
  const names = team.map((u) => u?.name).filter(Boolean)
  const assigned = team.length > 0
  return (
    <div className={`flex ${compact ? 'items-center gap-2 flex-wrap' : 'flex-col items-start gap-1'} min-w-0`}>
      <span
        className={`badge text-[10px] ${assigned ? 'badge-green' : 'badge-yellow'}`}
        title={assigned ? `Team: ${names.join(', ')}` : 'No team members assigned yet'}
      >
        {assigned ? `Assigned (${team.length})` : 'Not assigned'}
      </span>
      {!compact && <span className="text-xs text-gray-500 truncate max-w-[160px]" title={project.title}>{project.title}</span>}
      <button type="button" onClick={onManage} className="text-xs text-secondary hover:underline inline-flex items-center gap-1">
        <FiUsers size={11} /> {assigned ? 'Edit team' : 'Assign team'}
      </button>
    </div>
  )
}

/**
 * Create the invoice's project (if it has none) and assign its manager + team.
 * Saves through the normal project API, so team notifications and salary
 * allocations behave exactly like the Projects page.
 */
export function AssignProjectTeamModal({ invoice, onClose, onSaved }) {
  const projectId = invoice.project?._id || invoice.project || null
  const [title, setTitle] = useState('')
  const [managerId, setManagerId] = useState('')
  const [team, setTeam] = useState([])
  // Commission per team member, keyed by Employee _id (same key as project.salaryAllocations)
  const [commissions, setCommissions] = useState({})
  const [search, setSearch] = useState('')
  const [saving, setSaving] = useState(false)

  const { data: empData, isLoading: empLoading } = useQuery({
    queryKey: ['employees-list-all'],
    queryFn: () => api.get(assignableEmployeesUrl({ includeFormer: 'true' })).then((r) => r.data),
  })
  const { data: projData, isLoading: projLoading } = useQuery({
    queryKey: ['project-detail', projectId],
    queryFn: () => api.get(`/projects/${projectId}`).then((r) => r.data?.project),
    enabled: !!projectId,
  })

  const employees = empData?.employees || []
  const project = projData || null

  useEffect(() => {
    if (projectId && project) {
      setTitle(project.title || '')
      setManagerId(idOf(project.projectManager))
      setTeam((project.assignedEmployees || []).map(idOf))
      setCommissions(Object.fromEntries(
        (project.salaryAllocations || []).map((a) => [idOf(a.employee), String(a.commission ?? 0)]),
      ))
    } else if (!projectId) {
      setTitle(`${invoice.client?.name || 'Client'} – ${invoice.invoiceNo}`)
    }
  }, [projectId, project, invoice])

  const isFormer = (e) => ['resigned', 'former'].includes(e.status) || e.userId?.status === 'resigned'
  // Show active employees, plus former ones only if they are already on the team
  const visibleEmployees = useMemo(() => {
    const q = search.trim().toLowerCase()
    return employees
      .filter((e) => e.userId?._id)
      .filter((e) => !isFormer(e) || team.includes(idOf(e.userId)))
      .filter((e) => !q || `${e.userId?.name} ${e.designation} ${e.employeeNo}`.toLowerCase().includes(q))
  }, [employees, team, search])
  const managers = employees.filter((e) => ['manager', 'admin'].includes(e.userId?.role) && !isFormer(e))

  const toggle = (userId) => setTeam((t) => (t.includes(userId) ? t.filter((x) => x !== userId) : [...t, userId]))
  const setCommission = (empId, value) => setCommissions((c) => ({ ...c, [empId]: value }))

  const existingAllocFor = (empId) => (project?.salaryAllocations || []).find((a) => idOf(a.employee) === String(empId))
  // Basic salary shown like the Projects page: the saved allocation amount, else the employee record
  const basicSalaryFor = (emp) => {
    const prev = existingAllocFor(emp._id)
    return Number(prev ? prev.amount : emp.basicSalary) || 0
  }

  // Same allocation shape as the Projects page (employee, name, basic salary amount, commission)
  const buildAllocations = () => team.map((userId) => {
    const emp = employees.find((e) => idOf(e.userId) === userId)
    const empId = emp?._id || userId
    const prev = existingAllocFor(empId)
    return {
      employee: empId,
      employeeName: prev?.employeeName || emp?.userId?.name || 'Team Member',
      amount: emp ? basicSalaryFor(emp) : Number(prev?.amount || 0),
      commission: Number(commissions[empId] || 0),
    }
  })

  const budget = Number(projectId ? project?.budget : invoice.total) || 0
  const currency = (projectId ? project?.budgetCurrency : invoice.currency) || 'LKR'
  const selectedEmpIds = team.map((uid) => employees.find((e) => idOf(e.userId) === uid)?._id).filter(Boolean)
  const totalCommission = selectedEmpIds.reduce((s, id) => s + Number(commissions[id] || 0), 0)
  const commissionRemaining = budget - totalCommission

  const save = async () => {
    if (!projectId && !title.trim()) {
      toast.error('Enter a project title')
      return
    }
    if (selectedEmpIds.some((id) => Number(commissions[id] || 0) < 0)) {
      toast.error('Commission amount cannot be negative')
      return
    }
    setSaving(true)
    try {
      const teamPayload = {
        projectManager: managerId || undefined,
        assignedEmployees: team,
        salaryAllocations: buildAllocations(),
      }
      if (projectId) {
        await api.put(`/projects/${projectId}`, teamPayload)
        toast.success(team.length ? 'Project team updated' : 'Team cleared')
      } else {
        await api.post('/projects', {
          title: title.trim(),
          description: `Created from invoice ${invoice.invoiceNo}.`,
          serviceType: invoice.serviceType || 'Other',
          client: idOf(invoice.client),
          branch: idOf(invoice.branch) || undefined,
          invoice: invoice._id,
          linkedInvoices: [invoice._id],
          budget: Number(invoice.total) || 0,
          budgetCurrency: invoice.currency || 'LKR',
          ...teamPayload,
        })
        toast.success('Project created')
      }
      onSaved?.()
      onClose()
    } catch (e) {
      toast.error(e.response?.data?.message || 'Could not save project team')
    } finally {
      setSaving(false)
    }
  }

  const loading = empLoading || (projectId && projLoading)

  return createPortal(
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-0 sm:p-4 z-[999999]">
      <div className="bg-white sm:rounded-2xl shadow-2xl w-full sm:max-w-2xl h-full sm:h-auto sm:max-h-[90vh] flex flex-col border-0 sm:border border-slate-200">
        <div className="flex items-start justify-between gap-3 p-4 sm:p-5 border-b shrink-0">
          <div className="min-w-0">
            <h3 className="text-base sm:text-lg font-bold text-primary font-heading flex items-center gap-2">
              <FiUsers size={16} /> {projectId ? 'Project team' : 'Create project & assign team'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Invoice <span className="font-mono">{invoice.invoiceNo}</span> · {invoice.client?.name}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-2 hover:bg-slate-100 rounded-xl shrink-0" aria-label="Close"><FiX size={18} /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {loading ? (
            <div className="py-10"><div className="w-8 h-8 border-4 border-secondary/30 border-t-secondary rounded-full animate-spin mx-auto" /></div>
          ) : (
            <>
              <div>
                <label className="form-label">Project</label>
                {projectId ? (
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-sm font-semibold text-slate-800 truncate">{title}</span>
                    <Link to="/admin/projects" className="text-xs text-secondary hover:underline inline-flex items-center gap-1 shrink-0">
                      Open Projects <FiExternalLink size={11} />
                    </Link>
                  </div>
                ) : (
                  <>
                    <input value={title} onChange={(e) => setTitle(e.target.value)} className="form-input" placeholder="Project title" />
                    <p className="text-xs text-slate-500 mt-1">This invoice has no project yet. A project will be created and linked to it.</p>
                  </>
                )}
              </div>

              <div>
                <label className="form-label">Project manager</label>
                <select value={managerId} onChange={(e) => setManagerId(e.target.value)} className="form-select">
                  <option value="">Select manager</option>
                  {managers.map((e) => <option key={e._id} value={idOf(e.userId)}>{e.userId?.name}</option>)}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="form-label mb-0">Team members</label>
                  <span className="text-xs text-slate-500">{team.length} selected</span>
                </div>
                <input value={search} onChange={(e) => setSearch(e.target.value)} className="form-input mb-2" placeholder="Search by name, designation or employee no." />
                <div className="border border-slate-200 rounded-xl overflow-x-auto">
                  <div className="min-w-[480px]">
                    <div className="grid grid-cols-[1fr_120px_120px] gap-2 px-3 py-2 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                      <span>Employee</span>
                      <span>Basic salary ({currency})</span>
                      <span>Commission ({currency})</span>
                    </div>
                    <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                      {visibleEmployees.length === 0 ? (
                        <p className="text-sm text-slate-400 text-center py-6">No employees found</p>
                      ) : visibleEmployees.map((e) => {
                        const uid = idOf(e.userId)
                        const checked = team.includes(uid)
                        return (
                          <div key={e._id} className={`grid grid-cols-[1fr_120px_120px] gap-2 items-center px-3 py-2 ${checked ? 'bg-blue-50/60' : 'hover:bg-slate-50'}`}>
                            <label className="flex items-center gap-3 cursor-pointer min-w-0">
                              <input type="checkbox" checked={checked} onChange={() => toggle(uid)} className="w-4 h-4 accent-secondary shrink-0" />
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-slate-800 truncate">
                                  {e.userId?.name}
                                  {isFormer(e) && <span className="ml-1.5 badge badge-red text-[10px]">Resigned</span>}
                                </p>
                                <p className="text-xs text-slate-400 truncate">{[e.designation, e.employeeNo].filter(Boolean).join(' · ')}</p>
                              </div>
                            </label>
                            {checked ? (
                              <>
                                <input
                                  type="text"
                                  readOnly
                                  className="form-input bg-slate-50 text-slate-700 cursor-not-allowed"
                                  value={basicSalaryFor(e).toLocaleString()}
                                  title="Basic salary from employee record (read-only)"
                                />
                                <input
                                  type="number"
                                  min={0}
                                  className="form-input"
                                  placeholder="0"
                                  value={commissions[e._id] ?? ''}
                                  onChange={(ev) => setCommission(e._id, ev.target.value)}
                                  aria-label={`Commission for ${e.userId?.name}`}
                                />
                              </>
                            ) : (
                              <>
                                <span className="text-xs text-slate-300 text-center">—</span>
                                <span className="text-xs text-slate-300 text-center">—</span>
                              </>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>

                {team.length > 0 && (
                  <div className="mt-3 p-3 bg-purple-50 rounded-xl border border-purple-100 text-xs space-y-1.5">
                    <div className="flex justify-between text-slate-600">
                      <span>Project budget</span>
                      <span className="font-semibold">{currency} {budget.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Total commission allocated</span>
                      <span className="font-bold text-purple-700">{currency} {totalCommission.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between text-slate-500">
                      <span>Remaining from budget</span>
                      <span className={commissionRemaining < 0 ? 'text-red-600 font-semibold' : 'text-emerald-600 font-medium'}>
                        {currency} {commissionRemaining.toLocaleString()}
                      </span>
                    </div>
                    {commissionRemaining < 0 && (
                      <p className="text-red-600 text-[11px]">Commission total exceeds project budget.</p>
                    )}
                  </div>
                )}
                <p className="text-xs text-slate-500 mt-1.5">Newly added members are notified. Amounts are saved to the project, the same as on the Projects page.</p>
              </div>
            </>
          )}
        </div>

        <div className="flex gap-3 p-4 sm:p-5 border-t shrink-0">
          <button type="button" onClick={onClose} className="btn-outline flex-1 justify-center">Cancel</button>
          <button type="button" onClick={save} disabled={saving || loading} className="btn-primary flex-1 justify-center">
            {saving ? <span className="spinner" /> : projectId ? 'Save team' : 'Create project'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
