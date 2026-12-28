/**
 * Groups HR records (attendance or leaves) under their respective Team Leaders.
 * - If an employee IS a Team Leader (referenced as `manager` by other employees, or role === 'manager'),
 *   their own record is placed inside their OWN team group at the top with `isLeaderRow: true`.
 * - Employees with a `manager` are grouped under that manager's team.
 * - Employees with no `manager` (and not leading any team) go into "Unassigned / No Team Leader".
 *
 * @param {Array} items - Attendance records or Leave requests (each having `.employee`)
 * @param {Array} allEmployees - Optional full employees list to improve manager/leader lookup
 * @returns {Array<{ key: string, leaderName: string, leaderRole: string, isUnassigned: boolean, items: Array }>}
 */
export function groupByTeamLeader(items = [], allEmployees = []) {
  const empLookup = new Map()
  const leaderMeta = new Map() // userId -> { name, role }

  const registerEmployee = (emp) => {
    if (!emp || !emp._id) return
    empLookup.set(String(emp._id), emp)
    const mgr = emp.manager
    if (mgr && typeof mgr === 'object' && mgr._id) {
      leaderMeta.set(String(mgr._id), {
        name: mgr.name || 'Team Leader',
        role: mgr.role || 'manager',
      })
    }
    const uid = emp.userId && typeof emp.userId === 'object' ? emp.userId : null
    if (uid && uid._id && uid.role === 'manager') {
      if (!leaderMeta.has(String(uid._id))) {
        leaderMeta.set(String(uid._id), {
          name: uid.name || 'Team Leader',
          role: uid.role,
        })
      }
    }
  }

  allEmployees.forEach(registerEmployee)
  items.forEach((item) => registerEmployee(item.employee))

  const groups = new Map()

  const getOrCreateGroup = (key, leaderName, leaderRole, isUnassigned = false) => {
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        leaderName,
        leaderRole,
        isUnassigned,
        items: [],
      })
    }
    return groups.get(key)
  }

  for (const item of items) {
    const rawEmp = item.employee || {}
    const emp = (rawEmp._id && empLookup.get(String(rawEmp._id)))
      ? { ...empLookup.get(String(rawEmp._id)), ...rawEmp, userId: rawEmp.userId || empLookup.get(String(rawEmp._id))?.userId, manager: rawEmp.manager || empLookup.get(String(rawEmp._id))?.manager }
      : rawEmp

    const userObj = emp.userId && typeof emp.userId === 'object' ? emp.userId : null
    const empUserId = userObj?._id ? String(userObj._id) : (typeof emp.userId === 'string' ? emp.userId : '')
    const empName = userObj?.name || (emp.firstName ? `${emp.firstName} ${emp.lastName || ''}`.trim() : 'Employee')
    const empRole = userObj?.role || ''

    const mgrObj = emp.manager && typeof emp.manager === 'object' ? emp.manager : null
    const mgrId = mgrObj?._id ? String(mgrObj._id) : (typeof emp.manager === 'string' ? emp.manager : '')

    // Is this person a Team Leader (either someone reports to them, or their role is manager)?
    const isSelfLeader = Boolean(empUserId && leaderMeta.has(empUserId)) || empRole === 'manager'

    if (isSelfLeader) {
      const meta = leaderMeta.get(empUserId) || { name: empName, role: empRole || 'manager' }
      const group = getOrCreateGroup(empUserId, meta.name || empName, meta.role || 'manager', false)
      group.items.push({ ...item, __isLeaderRow: true, __resolvedEmp: emp })
    } else if (mgrId) {
      const meta = leaderMeta.get(mgrId) || { name: mgrObj?.name || 'Team Leader', role: mgrObj?.role || 'manager' }
      const group = getOrCreateGroup(mgrId, meta.name, meta.role, false)
      group.items.push({ ...item, __isLeaderRow: false, __resolvedEmp: emp })
    } else {
      const group = getOrCreateGroup('__unassigned__', 'Unassigned / No Team Leader', 'none', true)
      group.items.push({ ...item, __isLeaderRow: false, __resolvedEmp: emp })
    }
  }

  // Sort groups: named Team Leaders alphabetically, Unassigned last
  const sortedGroups = Array.from(groups.values()).sort((a, b) => {
    if (a.isUnassigned !== b.isUnassigned) return a.isUnassigned ? 1 : -1
    return a.leaderName.localeCompare(b.leaderName)
  })

  // Inside each group: Team Leader row(s) first, then newest date, then name
  for (const g of sortedGroups) {
    g.items.sort((a, b) => {
      if (a.__isLeaderRow !== b.__isLeaderRow) return a.__isLeaderRow ? -1 : 1
      const dateA = new Date(a.date || a.startDate || a.createdAt || 0).getTime()
      const dateB = new Date(b.date || b.startDate || b.createdAt || 0).getTime()
      if (dateA !== dateB) return dateB - dateA
      const nameA = a.__resolvedEmp?.userId?.name || ''
      const nameB = b.__resolvedEmp?.userId?.name || ''
      return nameA.localeCompare(nameB)
    })
  }

  return sortedGroups
}
