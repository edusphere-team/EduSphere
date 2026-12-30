const AppError = require("../errors/AppError");

function requestInfo(req) {
  return {
    ipAddress: req.ip,
    requestId: req.get("x-request-id")?.slice(0, 100) || null
  };
}

function listQuery(req, allowedFilters) {
  const allowed = new Set(["limit", "offset", "search", ...allowedFilters]);
  for (const key of Object.keys(req.query)) {
    if (!allowed.has(key)) throw new AppError(400, "INVALID_FILTER", `${key} is not a supported filter.`);
  }
  const scalar = (name) => {
    const value = req.query[name];
    if (value !== undefined && typeof value !== "string") {
      throw new AppError(400, "INVALID_FILTER", `${name} must have one value.`);
    }
    return value;
  };
  const rawLimit = scalar("limit");
  const rawOffset = scalar("offset");
  const limit = rawLimit === undefined ? 50 : Number(rawLimit);
  const offset = rawOffset === undefined ? 0 : Number(rawOffset);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) {
    throw new AppError(400, "INVALID_PAGINATION", "Limit must be 1-100 and offset must be a non-negative integer.");
  }
  const filters = {};
  for (const key of ["search", ...allowedFilters]) {
    const value = scalar(key);
    if (value !== undefined && value !== "") filters[key] = value;
  }
  return { filters, pagination: { limit, offset } };
}

function sendDocument(res, document, fallbackName) {
  const filename = (document.originalName || fallbackName)
    .replace(/[^\x20-\x7e]|["\\;]/g, "_").slice(0, 180) || fallbackName;
  res.setHeader("Content-Type", document.mimeType);
  res.setHeader("Content-Length", document.buffer.length);
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  res.status(200).send(document.buffer);
}

function createRecordsController(service) {
  return {
    async listTransfers(req, res) {
      const { filters, pagination } = listQuery(req, ["status", "direction", "studentId", "dateFrom", "dateTo"]);
      const result = await service.listTransfers(filters, pagination);
      res.status(200).json({ data: { transfers: result.items, pagination: {
        total: result.total, limit: result.limit, offset: result.offset
      } } });
    },

    async getTransfer(req, res) {
      const transfer = await service.getTransfer(req.params.id);
      res.status(200).json({ data: { transfer } });
    },

    async createTransfer(req, res) {
      const transfer = await service.createTransfer(req.body || {}, req.files || [], req.auth, requestInfo(req));
      res.status(201).json({ message: "Transfer record created.", data: { transfer } });
    },

    async decideTransfer(req, res) {
      const transfer = await service.decideTransfer(req.params.id, req.body || {}, req.auth, requestInfo(req));
      res.status(200).json({ message: "Transfer decision recorded.", data: { transfer } });
    },

    async getTransferDocument(req, res) {
      sendDocument(res, await service.getTransferDocument(req.params.id), "transfer-document");
    },

    async listCertificates(req, res) {
      const { filters, pagination } = listQuery(req, ["status", "studentId", "certificateType", "dateFrom", "dateTo"]);
      const result = await service.listCertificates(filters, pagination);
      res.status(200).json({ data: { certificates: result.items, pagination: {
        total: result.total, limit: result.limit, offset: result.offset
      } } });
    },

    async issueCertificate(req, res) {
      const certificate = await service.issueCertificate(req.body || {}, req.files || [], req.auth, requestInfo(req));
      res.status(201).json({ message: "Certificate issued.", data: { certificate } });
    },

    async getCertificateDocument(req, res) {
      sendDocument(res, await service.getCertificateDocument(req.params.id), "certificate.pdf");
    },

    async revokeCertificate(req, res) {
      const certificate = await service.revokeCertificate(req.params.id, req.body || {}, req.auth, requestInfo(req));
      res.status(200).json({ message: "Certificate revoked.", data: { certificate } });
    },

    async certificateHistory(req, res) {
      const history = await service.certificateHistory(req.params.id);
      res.status(200).json({ data: { history } });
    },

    async report(req, res) {
      const type = req.params.type;
      const { filters, pagination } = listQuery(req, [
        "status", "gradeId", "sectionId", "academicYearId", "dateFrom", "dateTo",
        "studentId", "direction", "certificateType", "termId"
      ]);
      const result = await service.runReport(type, filters, pagination, req.auth);
      res.status(200).json({ data: { report: type, rows: result.items, pagination: {
        total: result.total, limit: result.limit, offset: result.offset
      } } });
    }
  };
}

module.exports = createRecordsController;
