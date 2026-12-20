const { sendSuccess } = require('../utils/response');
const { contactSchema } = require('../utils/validators');
const contactService = require('../services/contactService');

async function listContacts(req, res) {
  const search = req.query.search || '';
  const contacts = await contactService.listContacts({
    userId: req.user.uid,
    search,
  });
  return sendSuccess(res, { data: contacts });
}

async function createContact(req, res) {
  const payload = contactSchema.parse(req.body);
  const contact = await contactService.createContact({
    userId: req.user.uid,
    payload,
  });
  return sendSuccess(res, {
    status: 201,
    message: 'Emergency contact added.',
    data: contact,
  });
}

async function updateContact(req, res) {
  const payload = contactSchema.parse(req.body);
  const updated = await contactService.updateContact({
    userId: req.user.uid,
    contactId: req.params.id,
    payload,
  });
  return sendSuccess(res, {
    message: 'Emergency contact updated.',
    data: updated,
  });
}

async function deleteContact(req, res) {
  await contactService.deleteContact({
    userId: req.user.uid,
    contactId: req.params.id,
  });
  return sendSuccess(res, {
    message: 'Emergency contact removed.',
  });
}

module.exports = {
  listContacts,
  createContact,
  updateContact,
  deleteContact,
};
