const mongoose = require('mongoose');
const Employee = require('../../models/Employee');

const sum = (rows, key, where) => rows.reduce((s, r) => (where && !where(r) ? s : s + (Number(r[key]) || 0)), 0);
const count = (rows, where) => (where ? rows.filter(where).length : rows.length);
const avg = (rows, key, where) => {
  const list = where ? rows.filter(where) : rows;
  return list.length ? sum(list, key) / list.length : 0;
};
const pct = (part, whole) => (whole ? (part / whole) * 100 : 0);
const titleCase = (s) => String(s || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const oid = (v) => (v && mongoose.isValidObjectId(v) ? new mongoose.Types.ObjectId(String(v)) : null);
const branchQ = (branch) => (oid(branch) ? { branch: oid(branch) } : {});
const inRange = (d, range) => {
  if (!d) return false;
  const t = new Date(d);
  return t >= range.$gte && t <= range.$lte;
};

/** id -> { name, employeeNo, department, designation, branch } for every employee. */
async function employeeMap() {
  const emps = await Employee.find({}).select('userId employeeNo department designation branch status basicSalary')
    .populate('userId', 'name email').populate('branch', 'name').lean();
  const map = new Map();
  for (const e of emps) {
    map.set(String(e._id), {
      id: String(e._id), userId: e.userId?._id ? String(e.userId._id) : '',
      name: e.userId?.name || e.employeeNo || 'Employee', email: e.userId?.email || '',
      employeeNo: e.employeeNo || '', department: e.department || '', designation: e.designation || '',
      branchId: e.branch?._id ? String(e.branch._id) : '', branchName: e.branch?.name || '',
    });
  }
  return map;
}

/** Filter helper for employee-based reports with the branch filter. */
const empInBranch = (emp, branch) => !branch || (emp && emp.branchId === String(branch));

/** Call an existing Express handler (e.g. finance) and return its JSON. Keeps one source of truth. */
function callHandler(handler, query) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(c) { this.statusCode = c; return this; },
      json(body) { if (this.statusCode >= 400) reject(new Error(body?.message || 'Report source failed')); else resolve(body); },
    };
    Promise.resolve(handler({ query, user: { role: 'admin' } }, res, reject)).catch(reject);
  });
}

module.exports = { sum, count, avg, pct, titleCase, oid, branchQ, inRange, employeeMap, empInBranch, callHandler };
