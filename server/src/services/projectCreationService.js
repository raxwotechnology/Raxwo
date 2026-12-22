/**
 * Shared project creation logic, used by:
 *  - POST /api/projects (manual "New Project")
 *  - quotation → invoice conversion (automatic project)
 * so both create projects the same way (invoice links, payment status,
 * client + employee notifications).
 */
const Project = require('../models/Project');
const Invoice = require('../models/Invoice');
const { createNotification } = require('./notificationService');
const {
  validateInvoicesBelongToClient,
  normalizeInvoiceIds,
  loadInvoicesForProject,
  applyPaymentStatusToProject,
} = require('../utils/projectInvoiceSync');

async function applyInvoiceLinks(payload) {
  const invoiceIds = normalizeInvoiceIds(payload);
  if (!invoiceIds.length) {
    payload.linkedInvoices = [];
    delete payload.invoice;
    return { invoiceIds: [] };
  }
  await validateInvoicesBelongToClient(payload.client, invoiceIds);
  payload.linkedInvoices = invoiceIds;
  payload.invoice = invoiceIds[0];
  return { invoiceIds };
}

const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });

/**
 * Business rule: every project comes from a quotation → invoice.
 * The first invoice is required and is the source of truth for client,
 * service type, branch and budget; it must not already belong to a project.
 */
async function applyInvoiceSourceFields(payload) {
  const ids = normalizeInvoiceIds(payload);
  if (!ids.length) throw badRequest('A project must be created from an invoice. Select an invoice.');
  const primaryId = payload.invoice ? String(payload.invoice) : ids[0];
  const invoices = await Invoice.find({ _id: { $in: ids } }).select('client serviceType branch total currency project');
  if (invoices.length !== ids.length) throw badRequest('One or more invoices were not found');
  const taken = invoices.find((inv) => inv.project);
  if (taken) throw badRequest('This invoice is already linked to a project');
  const primary = invoices.find((inv) => String(inv._id) === primaryId) || invoices[0];

  payload.invoice = primary._id;
  payload.linkedInvoices = [primary._id, ...ids.filter((id) => id !== String(primary._id))];
  payload.client = primary.client;
  if (primary.serviceType) payload.serviceType = primary.serviceType;
  if (primary.branch) payload.branch = primary.branch; else delete payload.branch;
  payload.budget = Number(primary.total) || 0;
  payload.budgetCurrency = primary.currency || 'LKR';
}

/** Create a project, link its invoices and send the usual notifications. */
async function createProjectWithSideEffects(body) {
  const payload = { ...body };
  await applyInvoiceSourceFields(payload);
  if (!payload.client) delete payload.client;
  if (!payload.projectManager) delete payload.projectManager;
  if (!payload.branch) delete payload.branch;
  if (!Array.isArray(payload.assignedEmployees)) payload.assignedEmployees = [];
  payload.assignedEmployees = payload.assignedEmployees.filter(Boolean);

  const { invoiceIds } = await applyInvoiceLinks(payload);
  const invoices = await loadInvoicesForProject(invoiceIds);

  const project = await Project.create(payload);
  await applyPaymentStatusToProject(project, invoices);
  await project.save();

  if (invoiceIds.length && project.client) {
    await Invoice.updateMany(
      { _id: { $in: invoiceIds }, client: project.client },
      { $set: { project: project._id } },
    );
  }

  // Fire-and-forget: notifications + email/SMS should not block response or crash project creation
  if (project.client) {
    createNotification({
      recipient: project.client,
      title: 'New Project Created',
      message: `Your project "${project.title}" has been created and is in ${project.status} stage.`,
      type: 'project', link: '/my-projects',
    }).catch(e => console.error('[Project] Notification failed:', e.message));

    // Send client email/SMS in the background
    (async () => {
      try {
        const populatedProj = await Project.findById(project._id).populate('client');
        if (populatedProj?.client?.email) {
          const { sendProjectAssignedClientEmail } = require('./emailService');
          await sendProjectAssignedClientEmail(populatedProj.client.email, populatedProj.client.name, project);
          console.log(`[Project] ✅ Email sent to client: ${populatedProj.client.email}`);
        }
        if (populatedProj?.client?.phone) {
          const { sendProjectAssignedClientSms } = require('./smsService');
          await sendProjectAssignedClientSms(populatedProj.client.phone, populatedProj.client.name, project.title);
          console.log(`[Project] ✅ SMS sent to client: ${populatedProj.client.phone}`);
        }
      } catch (emailErr) {
        console.error('[Project] ❌ Client email/SMS failed:', emailErr.message);
      }
    })();
  }

  if (project.assignedEmployees?.length > 0) {
    // Send employee emails/SMS in the background
    (async () => {
      try {
        const { sendProjectAssignedEmployeeEmail } = require('./emailService');
        const { sendProjectAssignedEmployeeSms } = require('./smsService');
        const populatedProj = await Project.findById(project._id).populate('client');
        const User = require('../models/User');
        for (const empId of project.assignedEmployees) {
          createNotification({
            recipient: empId,
            title: 'New Project Assignment',
            message: `You have been assigned to project "${project.title}".`,
            type: 'project', link: '/developer/projects',
          }).catch(e => console.error('[Project] Employee notification failed:', e.message));
          const empUser = await User.findById(empId);
          const pDetails = { title: project.title, deadline: project.deadline, clientName: populatedProj?.client?.name };
          if (empUser?.email) {
            await sendProjectAssignedEmployeeEmail(empUser.email, empUser.name, pDetails);
            console.log(`[Project] ✅ Email sent to employee: ${empUser.email}`);
          }
          if (empUser?.phone) {
            await sendProjectAssignedEmployeeSms(empUser.phone, empUser.name, project.title);
            console.log(`[Project] ✅ SMS sent to employee: ${empUser.phone}`);
          }
        }
      } catch (empErr) {
        console.error('[Project] ❌ Employee email/SMS failed:', empErr.message);
      }
    })();
  }

  return project;
}

/** Attach an invoice to an existing project and refresh the project's payment status. */
async function linkInvoiceToProject(projectId, invoiceId) {
  const project = await Project.findById(projectId);
  if (!project) return null;
  const ids = [...new Set([
    ...(project.invoice ? [project.invoice] : []),
    ...(project.linkedInvoices || []),
    invoiceId,
  ].map(String))];
  await validateInvoicesBelongToClient(project.client, ids);
  project.linkedInvoices = ids;
  if (!project.invoice) project.invoice = invoiceId;
  const invoices = await loadInvoicesForProject(ids);
  await applyPaymentStatusToProject(project, invoices);
  await project.save();
  await Invoice.updateOne({ _id: invoiceId }, { $set: { project: project._id } });
  return project;
}

module.exports = { applyInvoiceLinks, createProjectWithSideEffects, linkInvoiceToProject };
