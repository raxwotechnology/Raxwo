const mongoose = require('mongoose');
const SignatureRequest = require('../models/SignatureRequest');
const User = require('../models/User');
const Employee = require('../models/Employee');
const ClientProfile = require('../models/ClientProfile');
const SiteSetting = require('../models/SiteSetting');
const SavedStamp = require('../models/SavedStamp');
const { verifyActionPassword } = require('../utils/actionPassword');
const { createNotification } = require('../services/notificationService');
const { sendMail } = require('../utils/mailer');
const { sendLoggedMail } = require('../services/emailService');
const { toRelativeUploadUrl, getUploadsRoot } = require('../utils/uploadsPath');
const { isTopManagerOrAdmin } = require('../utils/userPermissions');
const { getManagerScope } = require('../utils/managerScope');
const path = require('path');
const fs = require('fs');
const { containsRegex, startOfDay, endOfDay, escapeHtml } = require('../utils/safeQuery');

/** Only these roles can review, sign, reject and delete requests (matches the route guards). */
const MANAGEMENT_ROLES = ['admin', 'owner', 'manager'];
const isManagementUser = (user) => MANAGEMENT_ROLES.includes(String(user?.role || '').toLowerCase());

/**
 * Can this user see this request? Management sees everything in its scope; everyone else only
 * requests they made, or that were raised for them (as employee or client).
 */
async function canAccessRequest(user, sigReq) {
  if (!user || !sigReq) return false;
  const uid = String(user._id);
  if (String(sigReq.requester?._id || sigReq.requester) === uid) return true;
  if (isManagementUser(user)) {
    if (user.role !== 'manager' || isTopManagerOrAdmin(user)) return true;
    if (sigReq.recipientType === 'client') return false;
    const scope = await getManagerScope(user);
    const inScope = (ids, v) => (ids || []).some((x) => String(x) === String(v?._id || v));
    return inScope(scope.userIds, sigReq.requester) || inScope(scope.employeeIds, sigReq.employeeId);
  }
  if (user.role === 'client') {
    const prof = await ClientProfile.findOne({ userId: user._id }).select('_id').lean();
    return Boolean((prof && String(sigReq.clientId?._id || sigReq.clientId) === String(prof._id))
      || (sigReq.clientEmail && user.email && sigReq.clientEmail.toLowerCase() === user.email.toLowerCase()));
  }
  const emp = await Employee.findOne({ userId: user._id }).select('_id').lean();
  return Boolean(emp && String(sigReq.employeeId?._id || sigReq.employeeId) === String(emp._id));
}

// Helper to send email to user
async function sendNotificationEmail(toEmail, subject, textContent, htmlContent, category = 'system') {
  if (!toEmail) return;
  try {
    await sendLoggedMail({
      to: toEmail,
      subject,
      text: textContent,
      html: htmlContent,
      category,
    });
  } catch (err) {
    console.error('[SignatureRequest Email Error]:', err.message);
  }
}

/** When an admin raised the request for an employee, tell the employee too (not only the requester). */
async function notifyEmployeeIfDifferent(sigReq, title, message) {
  if (!sigReq.employeeId) return;
  const emp = await Employee.findById(sigReq.employeeId).select('userId').lean();
  if (!emp?.userId || String(emp.userId) === String(sigReq.requester)) return;
  await createNotification({ recipient: emp.userId, title, message, type: 'system', link: '/signature-requests' }).catch(() => {});
}

// 1. Create a new Signature Request (System / General, Client, or Employee)
exports.createRequest = async (req, res, next) => {
  try {
    const { title, documentType, reason, urgency, notes, recipientType, clientId, employeeId } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Document Title is required' });
    }
    if (!reason || !reason.trim()) {
      return res.status(400).json({ success: false, message: 'Reason/Purpose for request is required' });
    }
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please upload a document file' });
    }

    // Save Cloudinary / Data URI directly, or relative path if disk storage
    const rawPath = req.file.path || req.file.filename || '';
    const docPath = (rawPath.startsWith('data:') || rawPath.startsWith('http://') || rawPath.startsWith('https://')) ? rawPath : `/uploads/documents/${req.file.filename}`;

    // Resolve employee / requester details
    const loggedEmp = await Employee.findOne({ userId: req.user._id }).populate('userId', 'name email phone');
    let empName = req.user.name || (loggedEmp && loggedEmp.userId?.name) || 'User';
    let empEmail = req.user.email || (loggedEmp && loggedEmp.userId?.email) || '';
    let empPhone = loggedEmp?.mobile || loggedEmp?.phone || req.user.phone || '';
    let empType = loggedEmp?.employmentType || 'permanent';

    const reqType = recipientType || 'general';
    let targetClientId = null;
    let clientName = '';
    let clientEmail = '';
    let targetEmployeeId = loggedEmp?._id || null;

    if (reqType === 'client' && clientId) {
      const clientProf = await ClientProfile.findById(clientId).populate('userId', 'name email');
      if (clientProf) {
        targetClientId = clientProf._id;
        clientName = clientProf.companyName || clientProf.contactPerson || clientProf.userId?.name || 'Client';
        clientEmail = clientProf.userId?.email || '';
      }
    } else if (reqType === 'employee' && employeeId) {
      const targetEmp = await Employee.findById(employeeId).populate('userId', 'name email phone');
      if (targetEmp) {
        targetEmployeeId = targetEmp._id;
        empName = targetEmp.userId?.name || (targetEmp.firstName ? `${targetEmp.firstName} ${targetEmp.lastName || ''}`.trim() : 'Employee');
        empEmail = targetEmp.userId?.email || '';
        empPhone = targetEmp.mobile || targetEmp.phone || '';
        empType = targetEmp.employmentType || 'permanent';
      }
    }

    const sigReq = await SignatureRequest.create({
      requester: req.user._id,
      recipientType: reqType,
      clientId: targetClientId,
      clientName: clientName,
      clientEmail: clientEmail,
      employeeId: targetEmployeeId,
      employeeName: empName,
      employeeEmail: empEmail,
      employeePhone: empPhone,
      employeeType: empType,
      title: title.trim(),
      documentType: documentType || 'Other',
      reason: reason.trim(),
      urgency: urgency || 'normal',
      notes: notes ? notes.trim() : '',
      originalDocUrl: docPath,
      status: 'pending'
    });

    // Notify all Admins & Owners — fire in parallel (Promise.all) instead of sequential await
    const adminUsers = await User.find({ role: { $in: ['admin', 'owner', 'manager'] } }).select('_id email name');

    await Promise.all(adminUsers.map(async (admin) => {
      // In-app notification
      await createNotification({
        recipient: admin._id,
        title: `Signature Requested (${sigReq.requestRef})`,
        message: `${empName} requested signature/seal for "${sigReq.title}". Reason: ${sigReq.reason}`,
        type: 'system',
        link: '/admin/signature-requests',
        email: false, // detailed email is sent below
      });

      // Email notification — non-blocking (fire and forget)
      if (admin.email) {
        const html = `
          <div style="font-family: Arial, sans-serif; padding: 20px; color: #1e293b;">
            <h2 style="color: #2563eb;">New Document Signature Request</h2>
            <p><strong>Employee:</strong> ${escapeHtml(empName)} (${escapeHtml(empType)})</p>
            <p><strong>Document Ref:</strong> ${escapeHtml(sigReq.requestRef)}</p>
            <p><strong>Title:</strong> ${escapeHtml(sigReq.title)}</p>
            <p><strong>Category:</strong> ${escapeHtml(sigReq.documentType)}</p>
            <p><strong>Reason:</strong> ${escapeHtml(sigReq.reason)}</p>
            <p><strong>Urgency:</strong> <span style="color: ${sigReq.urgency === 'urgent' ? '#dc2626' : '#2563eb'}; font-weight: bold;">${sigReq.urgency.toUpperCase()}</span></p>
            <br/>
            <a href="${process.env.APP_URL || 'http://localhost:5173'}/admin/signature-requests" 
               style="background-color: #2563eb; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block;">
               Review &amp; Sign Document
            </a>
          </div>
        `;
        sendNotificationEmail(admin.email, `[Signature Request] ${sigReq.title} - ${empName}`, `New signature request from ${empName}`, html);
      }
    }));

    res.status(201).json({ success: true, message: 'Signature request submitted successfully', request: sigReq });
  } catch (err) {
    next(err);
  }
};

function repairUploadUrl(url) {
  if (!url || typeof url !== 'string') return url;

  // 1. If already a blob URI or remote HTTP(S) URI, return directly
  if (url.startsWith('blob:') || url.startsWith('http://') || url.startsWith('https://')) return url;

  // 2. Normalize and fix Data URIs
  if (url.startsWith('data:')) {
    const commaIdx = url.indexOf(',');
    if (commaIdx !== -1) {
      const header = url.substring(0, commaIdx);
      const content = url.substring(commaIdx + 1);
      if (header.includes('octet-stream') || header.includes('unknown') || !header.includes(';base64')) {
        if (content.includes('JVBERi')) return `data:application/pdf;base64,${content}`;
        if (content.startsWith('UEsDB')) return `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${content}`;
        if (content.startsWith('iVBORw0KGgo')) return `data:image/png;base64,${content}`;
        if (content.startsWith('/9j/')) return `data:image/jpeg;base64,${content}`;
      }
    }
    return url;
  }

  // 3. Fix broken/prefixed base64 strings while preserving proper MIME types
  if (url.includes('base64,')) {
    const idx = url.indexOf('base64,');
    const prefix = url.substring(0, idx);
    const content = url.substring(idx + 7);
    if (prefix.includes('pdf') || content.includes('JVBERi')) {
      return `data:application/pdf;base64,${content}`;
    }
    if (prefix.includes('word') || prefix.includes('officedocument') || prefix.includes('docx') || content.startsWith('UEsDB')) {
      return `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${content}`;
    }
    return `data:image/png;base64,${content}`;
  }

  // 4. Fix base64 strings incorrectly saved inside upload path
  if (url.includes('/uploads/') && (url.includes('==') || url.includes('iVBORw') || url.includes('JVBERi') || url.includes('UEsDB') || url.length > 200)) {
    const lastSlash = url.lastIndexOf('/');
    const base64Content = url.substring(lastSlash + 1);
    if (base64Content.includes('JVBERi')) {
      return `data:application/pdf;base64,${base64Content}`;
    }
    if (base64Content.startsWith('UEsDB')) {
      return `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${base64Content}`;
    }
    return `data:image/png;base64,${base64Content}`;
  }

  return url;
}

let lastSyncTime = 0;
async function syncExternalSignatureRequests() {
  const now = Date.now();
  if (now - lastSyncTime < 300000) return; // 5-minute cooldown
  lastSyncTime = now;
  try {
    const Request = require('../models/Request');
    const Agreement = require('../models/Agreement');
    const Letter = require('../models/Letter');

    // Single query to get all existing titles for ultra-fast in-memory check
    const existingReqs = await SignatureRequest.find({}).select('title status').lean();
    const existingTitleMap = new Map(existingReqs.map(s => [s.title, s.status]));

    // 1. Sync Request items
    const hrRequests = await Request.find({}).populate({ path: 'employee', populate: { path: 'userId' } }).lean();
    for (const r of hrRequests) {
      const empUser = r.employee?.userId;
      const empName = empUser?.name || (r.employee?.firstName ? `${r.employee.firstName} ${r.employee.lastName || ''}`.trim() : 'Employee');
      const empEmail = empUser?.email || '';
      const empPhone = r.employee?.mobile || r.employee?.phone || '';
      const docType = r.type === 'experience_letter' ? 'Experience Letter'
        : (r.type === 'salary_confirmation' ? 'Service Letter'
        : (r.type === 'hr_document' ? 'HR Document' : 'Other'));
      
      const sigStatus = (r.status === 'admin_approved' || r.status === 'approved') ? 'signed'
        : (r.status === 'rejected' ? 'rejected' : 'pending');

      const titleStr = r.subject || 'Signature Request';
      const existingStatus = existingTitleMap.get(titleStr);

      if (existingStatus === undefined) {
        await SignatureRequest.create({
          requester: empUser?._id || (r.employee?._id ? r.employee._id : new mongoose.Types.ObjectId()),
          recipientType: 'employee',
          employeeId: r.employee?._id || null,
          employeeName: empName,
          employeeEmail: empEmail,
          employeePhone: empPhone,
          employeeType: r.employee?.employmentType || 'permanent',
          title: titleStr,
          documentType: docType,
          reason: r.description || titleStr,
          urgency: 'normal',
          notes: r.rejectionReason || '',
          originalDocUrl: r.attachments?.[0] || r.generatedDocument || '/uploads/documents/sample.pdf',
          signedDocUrl: sigStatus === 'signed' ? (r.generatedDocument || r.attachments?.[0] || '') : '',
          status: sigStatus,
          signedAt: sigStatus === 'signed' ? (r.updatedAt || r.createdAt) : undefined,
          createdAt: r.createdAt
        });
        existingTitleMap.set(titleStr, sigStatus);
      } else if (existingStatus !== sigStatus) {
        await SignatureRequest.updateOne({ title: titleStr }, { status: sigStatus, ...(sigStatus === 'signed' ? { signedAt: r.updatedAt || new Date() } : {}) });
        existingTitleMap.set(titleStr, sigStatus);
      }
    }

    // 2. Sync Agreement items
    const agreements = await Agreement.find({ approvalStatus: 'approved' }).populate('client', 'name email').populate({ path: 'employee', populate: { path: 'userId' } }).lean();
    for (const a of agreements) {
      if (a.title && !existingTitleMap.has(a.title)) {
        const empUser = a.employee?.userId;
        await SignatureRequest.create({
          requester: a.createdBy || empUser?._id || new mongoose.Types.ObjectId(),
          recipientType: a.partyType === 'employee' ? 'employee' : 'client',
          clientId: a.client?._id || null,
          clientName: a.client?.name || '',
          clientEmail: a.client?.email || '',
          employeeId: a.employee?._id || null,
          employeeName: empUser?.name || 'Employee',
          title: a.title,
          documentType: 'Contract Agreement',
          reason: `Approved Agreement: ${a.title} (${a.agreementNo || ''})`,
          urgency: 'normal',
          originalDocUrl: a.fileUrl || '/uploads/documents/sample.pdf',
          signedDocUrl: a.fileUrl || '',
          status: 'signed',
          signedAt: a.approvedAt || a.signedAt || a.updatedAt,
          createdAt: a.createdAt
        });
        existingTitleMap.set(a.title, 'signed');
      }
    }

    // 3. Sync Letter items
    const letters = await Letter.find({ approvalStatus: 'approved' }).populate('client', 'name email').populate({ path: 'employee', populate: { path: 'userId' } }).lean();
    for (const l of letters) {
      if (l.title && !existingTitleMap.has(l.title)) {
        const empUser = l.employee?.userId;
        const docType = l.type === 'experience' ? 'Experience Letter'
          : (l.type === 'appointment' || l.type === 'internship' ? 'Internship Certificate'
          : (l.type === 'confirmation' ? 'NOC' : 'Service Letter'));
        
        await SignatureRequest.create({
          requester: l.issuedBy || empUser?._id || new mongoose.Types.ObjectId(),
          recipientType: l.recipientType || 'employee',
          clientId: l.client?._id || null,
          clientName: l.client?.name || '',
          employeeId: l.employee?._id || null,
          employeeName: empUser?.name || 'Employee',
          title: l.title,
          documentType: docType,
          reason: `Approved Letter: ${l.title} (${l.letterRef || ''})`,
          urgency: 'normal',
          originalDocUrl: l.pdfUrl || '/uploads/documents/sample.pdf',
          signedDocUrl: l.pdfUrl || '',
          status: 'signed',
          signedAt: l.updatedAt || l.createdAt,
          createdAt: l.createdAt
        });
        existingTitleMap.set(l.title, 'signed');
      }
    }
  } catch (err) {
    console.error('[syncExternalSignatureRequests] Error:', err.message);
  }
}

// 2. Get Requests (With filters for Admin/Owner and scoped for Employees/Clients)
exports.getRequests = async (req, res, next) => {
  try {
    const { status, documentType, urgency, employeeId, clientId, recipientType, signedBy, search, startDate, endDate } = req.query;
    const isManagement = isManagementUser(req.user);

    const query = {};

    if (!isManagement) {
      if (req.user.role === 'client') {
        const clientProf = await ClientProfile.findOne({ userId: req.user._id });
        query.$or = [
          { requester: req.user._id },
          ...(clientProf ? [{ clientId: clientProf._id }] : []),
          { clientEmail: req.user.email }
        ];
      } else {
        const emp = await Employee.findOne({ userId: req.user._id });
        query.$or = [
          { requester: req.user._id },
          ...(emp ? [{ employeeId: emp._id }] : [])
        ];
      }
    } else if (req.user.role === 'manager' && !isTopManagerOrAdmin(req.user)) {
      const scope = await getManagerScope(req.user);
      query.$or = [
        { requester: { $in: scope.userIds } },
        { employeeId: { $in: scope.employeeIds } },
        { requester: req.user._id }
      ];
      query.recipientType = { $ne: 'client' };
    } else {
      if (employeeId) query.employeeId = employeeId;
      if (clientId) query.clientId = clientId;
      if (recipientType) query.recipientType = recipientType;
      if (signedBy) query.signedBy = signedBy;
    }

    if (status) query.status = status;
    if (documentType) query.documentType = documentType;
    if (urgency) query.urgency = urgency;

    const from = startOfDay(startDate);
    const to = endOfDay(endDate);
    if (from || to) {
      query.createdAt = {};
      if (from) query.createdAt.$gte = from;
      if (to) query.createdAt.$lte = to;
    }

    const regex = containsRegex(search);
    if (regex) {
      const searchConditions = [
        { title: regex },
        { reason: regex },
        { requestRef: regex },
        { employeeName: regex },
        { clientName: regex }
      ];
      if (query.$or) {
        query.$and = [{ $or: query.$or }, { $or: searchConditions }];
        delete query.$or;
      } else {
        query.$or = searchConditions;
      }
    }

    const requests = await SignatureRequest.find(query)
      .allowDiskUse(true)
      .select('_id requestRef title documentType reason urgency status requester employeeId employeeName employeeEmail employeePhone employeeType clientId clientName clientEmail signedBy signedByName signedByRole signedAt rejectionReason createdAt updatedAt')
      .sort({ createdAt: -1 })
      .populate('requester', 'name email role')
      .populate('clientId', 'companyName contactPerson')
      .populate('signedBy', 'name email role')
      .limit(100)
      .lean();

    const formattedRequests = requests.map(r => ({
      ...r,
      hasOriginalDoc: true,
      hasSignedDoc: r.status === 'signed',
      originalDocUrl: '',
      signedDocUrl: ''
    }));

    res.json({ success: true, count: formattedRequests.length, requests: formattedRequests });
  } catch (err) {
    next(err);
  }
};


// 3. Get Request Details by ID
exports.getRequestById = async (req, res, next) => {
  try {
    const sigReq = await SignatureRequest.findById(req.params.id)
      .populate('requester', 'name email avatar role')
      .populate('signedBy', 'name email role');

    if (!sigReq) {
      return res.status(404).json({ success: false, message: 'Signature request not found' });
    }
    if (!(await canAccessRequest(req.user, sigReq))) {
      return res.status(403).json({ success: false, message: 'You do not have access to this request' });
    }

    const reqObj = sigReq.toObject ? sigReq.toObject() : sigReq;
    if (reqObj.originalDocUrl) reqObj.originalDocUrl = repairUploadUrl(reqObj.originalDocUrl);
    if (reqObj.signedDocUrl) reqObj.signedDocUrl = repairUploadUrl(reqObj.signedDocUrl);

    res.json({ success: true, request: reqObj });
  } catch (err) {
    next(err);
  }
};

// 4. Sign & Finalize Document (Admin / Owner)
exports.signAndFinalize = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { signedDocUrl, stampsMeta } = req.body;

    const sigReq = await SignatureRequest.findById(id);
    if (!sigReq) {
      return res.status(404).json({ success: false, message: 'Signature request not found' });
    }
    if (!(await canAccessRequest(req.user, sigReq))) {
      return res.status(403).json({ success: false, message: 'This request is outside your team' });
    }
    if (sigReq.status === 'rejected') {
      return res.status(400).json({ success: false, message: 'This request was declined. Ask the employee to submit a new one.' });
    }

    let finalSignedUrl = signedDocUrl;
    if (req.file) {
      const rawPath = req.file.path || req.file.filename || '';
      finalSignedUrl = (rawPath.startsWith('data:') || rawPath.startsWith('http://') || rawPath.startsWith('https://')) ? rawPath : `/uploads/documents/${req.file.filename}`;
    }

    if (!finalSignedUrl) {
      return res.status(400).json({ success: false, message: 'Signed document file or URL is required' });
    }

    sigReq.signedDocUrl = finalSignedUrl;
    sigReq.status = 'signed';
    sigReq.signedBy = req.user._id;
    sigReq.signedByName = req.user.name;
    sigReq.signedByRole = req.user.role;
    sigReq.signedAt = new Date();
    if (stampsMeta) {
      try {
        sigReq.stampsMeta = typeof stampsMeta === 'string' ? JSON.parse(stampsMeta) : stampsMeta;
      } catch (e) {
        sigReq.stampsMeta = stampsMeta;
      }
    }

    await sigReq.save();

    // Trigger In-App Notif & SMS to Employee via notificationService
    const notifMsg = `Your document "${sigReq.title}" (${sigReq.requestRef}) has been signed and sealed by ${req.user.name}.`;
    await createNotification({
      recipient: sigReq.requester,
      title: 'Document Signed & Sealed!',
      message: notifMsg,
      type: 'system',
      link: '/signature-requests',
      email: false, // detailed email is sent below
    });
    await notifyEmployeeIfDifferent(sigReq, 'Document Signed & Sealed!', notifMsg);

    // Send Email to Employee
    if (sigReq.employeeEmail) {
      const downloadLink = `${process.env.APP_URL || 'http://localhost:5173'}/signature-requests`;
      const html = `
        <div style="font-family: Arial, sans-serif; padding: 20px; color: #1e293b;">
          <h2 style="color: #16a34a;">Your Document has been Signed & Sealed!</h2>
          <p>Dear <strong>${escapeHtml(sigReq.employeeName)}</strong>,</p>
          <p>Your document request <strong>"${escapeHtml(sigReq.title)}"</strong> (${escapeHtml(sigReq.requestRef)}) has been processed and officially signed by <strong>${escapeHtml(req.user.name)}</strong> (${escapeHtml(req.user.role)}).</p>
          <br/>
          <a href="${downloadLink}" 
             style="background-color: #16a34a; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block;">
             Download Signed Document
          </a>
        </div>
      `;
      sendNotificationEmail(sigReq.employeeEmail, `[Signed Document] ${sigReq.title}`, notifMsg, html);
    }

    res.json({ success: true, message: 'Document signed and finalized successfully', request: sigReq });
  } catch (err) {
    next(err);
  }
};

// 5. Reject Request (Admin / Owner)
exports.rejectRequest = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { rejectionReason } = req.body;

    const sigReq = await SignatureRequest.findById(id);
    if (!sigReq) {
      return res.status(404).json({ success: false, message: 'Signature request not found' });
    }
    if (!(await canAccessRequest(req.user, sigReq))) {
      return res.status(403).json({ success: false, message: 'This request is outside your team' });
    }
    if (sigReq.status !== 'pending') {
      return res.status(400).json({ success: false, message: `This request is already ${sigReq.status}.` });
    }

    sigReq.status = 'rejected';
    sigReq.rejectionReason = rejectionReason || 'Request declined by administrator.';
    sigReq.signedBy = req.user._id;
    sigReq.signedByName = req.user.name;
    sigReq.signedByRole = req.user.role;
    sigReq.signedAt = new Date();

    await sigReq.save();

    // Notify Employee
    const notifMsg = `Your document request "${sigReq.title}" was declined. Reason: ${sigReq.rejectionReason}`;
    await createNotification({
      recipient: sigReq.requester,
      title: 'Signature Request Declined',
      message: notifMsg,
      type: 'system',
      link: '/signature-requests',
      email: false, // detailed email is sent below
    });
    await notifyEmployeeIfDifferent(sigReq, 'Signature Request Declined', notifMsg);

    if (sigReq.employeeEmail) {
      const html = `
        <div style="font-family: Arial, sans-serif; padding: 20px; color: #1e293b;">
          <h2 style="color: #dc2626;">Signature Request Declined</h2>
          <p>Dear <strong>${escapeHtml(sigReq.employeeName)}</strong>,</p>
          <p>Your document request <strong>"${escapeHtml(sigReq.title)}"</strong> (${escapeHtml(sigReq.requestRef)}) was reviewed and declined by <strong>${escapeHtml(req.user.name)}</strong>.</p>
          <p><strong>Reason:</strong> ${escapeHtml(sigReq.rejectionReason)}</p>
        </div>
      `;
      sendNotificationEmail(sigReq.employeeEmail, `[Signature Request Declined] ${sigReq.title}`, notifMsg, html);
    }

    res.json({ success: true, message: 'Request rejected', request: sigReq });
  } catch (err) {
    next(err);
  }
};

// 6. Get Saved Signature & Seal Stamps for Logged-in Admin / Owner
exports.getSavedStamps = async (req, res, next) => {
  try {
    if (!isManagementUser(req.user)) {
      return res.status(403).json({ success: false, message: 'Only admins and managers can use saved signatures and seals' });
    }
    const user = await User.findById(req.user._id).select('signatureUrl sealUrl');
    const settings = await SiteSetting.findOne().lean();

    res.json({
      success: true,
      signatureUrl: user?.signatureUrl || settings?.signatures?.adminSignatureUrl || '',
      sealUrl: user?.sealUrl || settings?.sealUrl || ''
    });
  } catch (err) {
    next(err);
  }
};

// 7. Save Admin/Owner Signature & Seal Images
exports.saveStamps = async (req, res, next) => {
  try {
    const { signatureUrl, sealUrl } = req.body;
    const user = await User.findById(req.user._id);

    if (signatureUrl !== undefined) user.signatureUrl = signatureUrl;
    if (sealUrl !== undefined) user.sealUrl = sealUrl;

    if (req.files) {
      if (req.files.signature) {
        user.signatureUrl = toRelativeUploadUrl(req.files.signature[0].path || req.files.signature[0].filename);
      }
      if (req.files.seal) {
        user.sealUrl = toRelativeUploadUrl(req.files.seal[0].path || req.files.seal[0].filename);
      }
    }

    await user.save();

    res.json({
      success: true,
      message: 'Signature and seal saved successfully',
      signatureUrl: user.signatureUrl,
      sealUrl: user.sealUrl
    });
  } catch (err) {
    next(err);
  }
};

// 8. Get all Saved Stamps List for Logged-in Admin / Owner
exports.getSavedStampsList = async (req, res, next) => {
  try {
    if (!isManagementUser(req.user)) {
      return res.status(403).json({ success: false, message: 'Only admins and managers can use saved signatures and seals' });
    }
    const query = {};

    const stamps = await SavedStamp.find(query)
      .sort({ isDefault: -1, createdAt: -1 })
      .lean();

    const cleanedStamps = stamps.map(st => {
      const sObj = { ...st };
      if (sObj.imageUrl && typeof sObj.imageUrl === 'string' && sObj.imageUrl.includes('data:image')) {
        const idx = sObj.imageUrl.indexOf('data:image');
        sObj.imageUrl = sObj.imageUrl.substring(idx);
      }
      return sObj;
    });

    // Also include site-wide stamps from SiteSetting if not already present in the library
    try {
      const settings = await SiteSetting.findOne().lean();
      if (settings) {
        if (settings.sealUrl && !cleanedStamps.some(s => s.imageUrl === settings.sealUrl)) {
          cleanedStamps.push({
            _id: 'site_company_seal',
            title: 'Official Company Seal',
            type: 'seal',
            imageUrl: settings.sealUrl,
            isDefault: true
          });
        }
        if (settings.signatures) {
          Object.entries(settings.signatures).forEach(([roleKey, sigData]) => {
            if (sigData?.url && !cleanedStamps.some(s => s.imageUrl === sigData.url)) {
              cleanedStamps.push({
                _id: `site_sig_${roleKey}`,
                title: `${sigData.label || roleKey.toUpperCase()} Signature`,
                type: 'signature',
                imageUrl: sigData.url,
                isDefault: false
              });
            }
          });
        }
      }
    } catch (e) {
      console.warn('SiteSetting stamp merge notice:', e.message);
    }

    res.json({ success: true, count: cleanedStamps.length, stamps: cleanedStamps });
  } catch (err) {
    next(err);
  }
};

// 9. Create a new Saved Stamp (Signature or Seal)
exports.createSavedStamp = async (req, res, next) => {
  try {
    const { title, type, isDefault } = req.body;
    let imageUrl = req.body.imageUrl || '';

    if (req.file) {
      imageUrl = toRelativeUploadUrl(req.file.path || req.file.filename);
    }

    if (!imageUrl) {
      return res.status(400).json({ success: false, message: 'Stamp image file or URL is required' });
    }

    const stampType = type || 'signature';

    if (isDefault === 'true' || isDefault === true) {
      await SavedStamp.updateMany({ user: req.user._id, type: stampType }, { isDefault: false });
    }

    const stamp = await SavedStamp.create({
      user: req.user._id,
      title: title || (stampType === 'seal' ? 'Company Seal' : 'Official Signature'),
      type: stampType,
      imageUrl,
      isDefault: isDefault === 'true' || isDefault === true
    });

    res.status(201).json({ success: true, message: 'Stamp saved to library', stamp });
  } catch (err) {
    next(err);
  }
};

// 10. Update Saved Stamp (Title, Image, Default status)
exports.updateSavedStamp = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { title, type, isDefault } = req.body;

    const stamp = await SavedStamp.findOne({ _id: id, user: req.user._id });
    if (!stamp) {
      return res.status(404).json({ success: false, message: 'Stamp not found' });
    }

    if (title) stamp.title = title;
    if (type) stamp.type = type;

    if (isDefault !== undefined) {
      const defBool = isDefault === 'true' || isDefault === true;
      stamp.isDefault = defBool;
      if (defBool) {
        await SavedStamp.updateMany({ user: req.user._id, type: stamp.type, _id: { $ne: stamp._id } }, { isDefault: false });
      }
    }

    if (req.file) {
      stamp.imageUrl = toRelativeUploadUrl(req.file.path || req.file.filename);
    } else if (req.body.imageUrl) {
      stamp.imageUrl = req.body.imageUrl;
    }

    await stamp.save();
    res.json({ success: true, message: 'Stamp updated successfully', stamp });
  } catch (err) {
    next(err);
  }
};

// 11. Delete Saved Stamp
exports.deleteSavedStamp = async (req, res, next) => {
  try {
    const { id } = req.params;
    const stamp = await SavedStamp.findOneAndDelete({ _id: id, user: req.user._id });
    if (!stamp) {
      return res.status(404).json({ success: false, message: 'Stamp not found' });
    }
    res.json({ success: true, message: 'Stamp deleted from library' });
  } catch (err) {
    next(err);
  }
};

// Helper: delete a file from disk if it's a /uploads/ path (not a data URI)
function tryDeleteFile(urlPath) {
  if (!urlPath || typeof urlPath !== 'string') return;
  if (urlPath.startsWith('data:') || urlPath.startsWith('blob:')) return; // base64, skip
  // Normalise: strip leading /uploads/ to get relative path
  const relative = urlPath.replace(/^\/uploads\//, '');
  const absPath = path.join(getUploadsRoot(), relative);
  try {
    if (fs.existsSync(absPath)) {
      fs.unlinkSync(absPath);
      console.log('[SignatureRequest] Deleted file:', absPath);
    }
  } catch (err) {
    console.warn('[SignatureRequest] Could not delete file:', absPath, err.message);
  }
}

// Hard Delete a Signature Request (Admin / Owner only — requires Admin Password)
exports.deleteRequest = async (req, res, next) => {
  try {
    const { id } = req.params;
    const password = req.body?.password || req.headers['x-admin-password'] || req.query?.password;

    const pwCheck = await verifyActionPassword(req.user._id, password);
    if (!pwCheck.ok) {
      return res.status(pwCheck.status).json({ success: false, message: pwCheck.message });
    }

    const sigReq = await SignatureRequest.findById(id);
    if (!sigReq) {
      return res.status(404).json({ success: false, message: 'Signature request not found' });
    }
    if (!(await canAccessRequest(req.user, sigReq))) {
      return res.status(403).json({ success: false, message: 'This request is outside your team' });
    }

    // Delete associated files from disk
    tryDeleteFile(sigReq.originalDocUrl);
    tryDeleteFile(sigReq.signedDocUrl);

    await SignatureRequest.findByIdAndDelete(id);

    res.json({ success: true, message: 'Signature request permanently deleted' });
  } catch (err) {
    next(err);
  }
};

// Update a Signature Request (Admin/Owner/Manager or Requester if pending)
exports.updateRequest = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { title, documentType, reason, urgency, notes, recipientType, clientId, employeeId } = req.body;

    const sigReq = await SignatureRequest.findById(id);
    if (!sigReq) {
      return res.status(404).json({ success: false, message: 'Signature request not found' });
    }

    const isManagement = isManagementUser(req.user) && (await canAccessRequest(req.user, sigReq));
    const isOwner = sigReq.requester.toString() === req.user._id.toString();

    if (!isManagement && !isOwner) {
      return res.status(403).json({ success: false, message: 'You do not have permission to edit this request' });
    }

    if (!isManagement && sigReq.status !== 'pending') {
      return res.status(400).json({ success: false, message: 'Cannot edit a request that is already processed' });
    }

    if (title && title.trim()) sigReq.title = title.trim();
    if (documentType) sigReq.documentType = documentType;
    if (reason && reason.trim()) sigReq.reason = reason.trim();
    if (urgency) sigReq.urgency = urgency;
    if (notes !== undefined) sigReq.notes = notes.trim();

    const reqType = recipientType || sigReq.recipientType || 'general';
    sigReq.recipientType = reqType;

    if (reqType === 'client' && clientId) {
      const clientProf = await ClientProfile.findById(clientId).populate('userId', 'name email');
      if (clientProf) {
        sigReq.clientId = clientProf._id;
        sigReq.clientName = clientProf.companyName || clientProf.contactPerson || clientProf.userId?.name || 'Client';
        sigReq.clientEmail = clientProf.userId?.email || '';
      }
    } else if (reqType === 'employee' && employeeId) {
      const targetEmp = await Employee.findById(employeeId).populate('userId', 'name email phone');
      if (targetEmp) {
        sigReq.employeeId = targetEmp._id;
        sigReq.employeeName = targetEmp.userId?.name || (targetEmp.firstName ? `${targetEmp.firstName} ${targetEmp.lastName || ''}`.trim() : 'Employee');
        sigReq.employeeEmail = targetEmp.userId?.email || '';
        sigReq.employeePhone = targetEmp.mobile || targetEmp.phone || '';
        sigReq.employeeType = targetEmp.employmentType || 'permanent';
      }
    }

    // Replace original document file if uploaded
    if (req.file) {
      const rawPath = req.file.path || req.file.filename || '';
      sigReq.originalDocUrl = (rawPath.startsWith('data:') || rawPath.startsWith('http://') || rawPath.startsWith('https://')) ? rawPath : `/uploads/documents/${req.file.filename}`;
    }

    await sigReq.save();

    res.json({ success: true, message: 'Signature request updated successfully', request: sigReq });
  } catch (err) {
    next(err);
  }
};
