const crypto = require("node:crypto");
const AppError = require("../errors/AppError");
const { detectMimeType } = require("../utils/privateFileStore");

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_FILES = 5;
const TRANSFER_STATUSES = ["Under Review", "Approved", "Rejected", "Completed"];
const REPORTS = {
  registrations: ["status", "gradeId", "dateFrom", "dateTo"],
  students: ["status", "gradeId", "sectionId", "academicYearId"],
  enrollments: ["status", "gradeId", "sectionId", "academicYearId"],
  grades: ["gradeId", "sectionId", "academicYearId"],
  attendance: ["status", "gradeId", "sectionId", "academicYearId", "dateFrom", "dateTo"],
  results: ["status", "gradeId", "sectionId", "academicYearId", "termId"],
  transfers: ["studentId", "direction", "status", "dateFrom", "dateTo"],
  certificates: ["studentId", "certificateType", "status", "dateFrom", "dateTo"]
};

function positiveInteger(value, label) {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(number) || number < 1
    || (typeof value === "string" && !/^[1-9]\d*$/.test(value))) {
    throw new AppError(400, "INVALID_INPUT", `${label} must be a positive integer.`);
  }
  return number;
}

function requiredString(value, label, maxLength) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new AppError(400, "INVALID_INPUT", `${label} is required and must be no more than ${maxLength} characters.`);
  }
  return value.trim();
}

function optionalString(value, label, maxLength) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > maxLength) {
    throw new AppError(400, "INVALID_INPUT", `${label} must be no more than ${maxLength} characters.`);
  }
  return value.trim() || null;
}

function dateValue(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError(400, "INVALID_DATE", `${label} must use YYYY-MM-DD format.`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new AppError(400, "INVALID_DATE", `${label} must be a valid calendar date.`);
  }
  return value;
}

function validateFiles(files, documentTypes, { required = false, pdfOnly = false } = {}) {
  if (!Array.isArray(files) || (required && files.length !== 1) || files.length > MAX_FILES) {
    throw new AppError(400, "INVALID_DOCUMENTS", required
      ? "Upload one certificate document."
      : `Upload no more than ${MAX_FILES} documents.`);
  }
  const types = documentTypes === undefined
    ? files.map(() => "supporting_document")
    : Array.isArray(documentTypes) ? documentTypes : [documentTypes];
  if (types.length !== files.length) {
    throw new AppError(400, "DOCUMENT_TYPE_MISMATCH", "Provide one document type for each uploaded file.");
  }
  return files.map((file, index) => {
    if (!Buffer.isBuffer(file.buffer) || !file.buffer.length || file.size !== file.buffer.length) {
      throw new AppError(400, "INVALID_DOCUMENT", "The uploaded document is empty or has invalid metadata.");
    }
    if (file.size > MAX_FILE_SIZE) {
      throw new AppError(413, "DOCUMENT_TOO_LARGE", "Each document must be no larger than 5 MB.");
    }
    const mimeType = detectMimeType(file.buffer);
    if (!mimeType || file.mimetype !== mimeType || (pdfOnly && mimeType !== "application/pdf")) {
      throw new AppError(400, "UNSUPPORTED_DOCUMENT_TYPE", pdfOnly
        ? "Certificate files must be valid PDF documents."
        : "Documents must be valid PDF, JPEG, or PNG files.");
    }
    return {
      documentType: requiredString(types[index], "Document type", 80),
      originalName: requiredString(file.originalname, "File name", 255).replace(/[\\/\r\n"]/g, "_"),
      mimeType,
      size: file.size,
      sha256: crypto.createHash("sha256").update(file.buffer).digest("hex"),
      buffer: file.buffer
    };
  });
}

function mapDatabaseError(error, entity) {
  if (error.code === "ER_DUP_ENTRY" && entity === "certificate") {
    throw new AppError(409, "CERTIFICATE_NUMBER_ALREADY_EXISTS", "That certificate number has already been issued.");
  }
  if (error.code === "ER_NO_REFERENCED_ROW_2") {
    throw new AppError(400, "INVALID_REFERENCE", "One or more selected records do not exist.");
  }
  throw error;
}

function withoutPrivateFileMetadata(certificate) {
  if (!certificate) return certificate;
  const { storageKey, mimeType, originalName, ...publicCertificate } = certificate;
  return publicCertificate;
}

function createRecordsService(repository, fileStore) {
  async function saveFiles(prepared) {
    const savedKeys = [];
    try {
      const files = [];
      for (const file of prepared) {
        const storageKey = await fileStore.save(file.buffer, file.mimeType);
        savedKeys.push(storageKey);
        const { buffer, ...metadata } = file;
        files.push({ ...metadata, storageKey });
      }
      return { files, savedKeys };
    } catch (error) {
      const cleanup = await Promise.allSettled(savedKeys.map((key) => fileStore.remove(key)));
      const cleanupFailure = cleanup.find((result) => result.status === "rejected");
      if (cleanupFailure) {
        throw new AppError(500, "DOCUMENT_CLEANUP_FAILED", "Uploaded documents could not be fully removed.", { cause: cleanupFailure.reason });
      }
      throw error;
    }
  }

  async function removeFiles(keys, originalError) {
    const cleanup = await Promise.allSettled(keys.map((key) => fileStore.remove(key)));
    const cleanupFailure = cleanup.find((result) => result.status === "rejected");
    if (cleanupFailure) {
      throw new AppError(500, "DOCUMENT_CLEANUP_FAILED", "The record could not be saved and uploaded files could not be fully removed.", { cause: cleanupFailure.reason });
    }
    throw originalError;
  }

  function validatePagination(pagination) {
    const limit = Number(pagination.limit);
    const offset = Number(pagination.offset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) {
      throw new AppError(400, "INVALID_PAGINATION", "Limit must be 1-100 and offset must be a non-negative integer.");
    }
    return { limit, offset };
  }

  function validateFilters(type, filters) {
    if (!REPORTS[type]) throw new AppError(400, "INVALID_REPORT", "Select a supported report type.");
    const allowed = new Set(["search", ...REPORTS[type]]);
    for (const key of Object.keys(filters)) {
      if (!allowed.has(key)) throw new AppError(400, "INVALID_FILTER", `${key} is not a filter for this report.`);
    }
    const result = {};
    if (filters.search !== undefined && filters.search !== "") {
      result.search = requiredString(filters.search, "Search", 100);
    }
    for (const key of REPORTS[type]) {
      const value = filters[key];
      if (value === undefined || value === "") continue;
      if (["studentId", "gradeId", "sectionId", "academicYearId", "termId"].includes(key)) {
        result[key] = positiveInteger(value, key);
      } else if (key === "dateFrom" || key === "dateTo") {
        result[key] = dateValue(value, key === "dateFrom" ? "Start date" : "End date");
      } else if (typeof value !== "string" || value.length > 100) {
        throw new AppError(400, "INVALID_FILTER", `${key} must be a single value of no more than 100 characters.`);
      } else {
        result[key] = value.trim();
      }
    }
    if (result.dateFrom && result.dateTo && result.dateFrom > result.dateTo) {
      throw new AppError(400, "INVALID_DATE_RANGE", "The start date must be on or before the end date.");
    }
    return result;
  }

  return {
    async listTransfers(filters, pagination) {
      const parsed = validateFilters("transfers", filters);
      const page = validatePagination(pagination);
      return repository.listTransfers(parsed, page);
    },

    async getTransfer(id) {
      const transfer = await repository.getTransfer(positiveInteger(id, "Transfer ID"));
      if (!transfer) throw new AppError(404, "TRANSFER_NOT_FOUND", "The requested transfer was not found.");
      return transfer;
    },

    async getTransferDocument(id) {
      const document = await repository.getTransferDocument(positiveInteger(id, "Document ID"));
      if (!document) throw new AppError(404, "DOCUMENT_NOT_FOUND", "The requested transfer document was not found.");
      return { ...document, buffer: await fileStore.read(document.storageKey) };
    },

    async createTransfer(input, files, actor, request) {
      const direction = input.direction;
      if (!["Incoming", "Outgoing"].includes(direction)) {
        throw new AppError(400, "INVALID_TRANSFER_DIRECTION", "Transfer direction must be Incoming or Outgoing.");
      }
      const previousSchool = optionalString(input.previousSchool, "Previous school", 200);
      const destinationSchool = optionalString(input.destinationSchool, "Destination school", 200);
      if ((direction === "Incoming" && !previousSchool) || (direction === "Outgoing" && !destinationSchool)) {
        throw new AppError(400, "TRANSFER_SCHOOL_REQUIRED", direction === "Incoming"
          ? "Provide the student's previous school for an incoming transfer."
          : "Provide the destination school for an outgoing transfer.");
      }
      const prepared = validateFiles(files, input.documentTypes);
      const transfer = {
        studentId: positiveInteger(input.studentId, "Student ID"),
        direction,
        transferType: requiredString(input.transferType, "Transfer type", 80),
        transferDate: dateValue(input.transferDate, "Transfer date"),
        previousSchool,
        destinationSchool,
        reason: requiredString(input.reason, "Reason", 4000)
      };
      const { files: saved, savedKeys } = await saveFiles(prepared);
      try {
        return await repository.createTransfer(transfer, saved, actor, request);
      } catch (error) {
        return removeFiles(savedKeys, error);
      }
    },

    async decideTransfer(id, input, actor, request) {
      const status = input.status;
      if (!TRANSFER_STATUSES.includes(status)) {
        throw new AppError(400, "INVALID_TRANSFER_STATUS", "Select Under Review, Approved, Rejected, or Completed.");
      }
      const note = status === "Rejected"
        ? requiredString(input.note, "Decision reason", 1000)
        : optionalString(input.note, "Decision note", 1000);
      return repository.decideTransfer(positiveInteger(id, "Transfer ID"), { status, note }, actor, request);
    },

    async listCertificates(filters, pagination) {
      const parsed = validateFilters("certificates", filters);
      const page = validatePagination(pagination);
      return repository.listCertificates(parsed, page);
    },

    async issueCertificate(input, files, actor, request) {
      const prepared = validateFiles(files, undefined, { required: true, pdfOnly: true })[0];
      const certificate = {
        studentId: positiveInteger(input.studentId, "Student ID"),
        certificateType: requiredString(input.certificateType, "Certificate type", 80),
        certificateNumber: requiredString(input.certificateNumber, "Certificate number", 50),
        issuedAt: dateValue(input.issueDate || new Date().toISOString().slice(0, 10), "Issue date"),
        ...prepared
      };
      const { files: [saved], savedKeys } = await saveFiles([prepared]);
      try {
        return withoutPrivateFileMetadata(await repository.createCertificate({ ...certificate, ...saved }, actor, request));
      } catch (error) {
        try {
          await removeFiles(savedKeys, error);
        } catch (mappedError) {
          mapDatabaseError(mappedError, "certificate");
        }
      }
    },

    async getCertificateDocument(id) {
      const certificate = await repository.getCertificateDocument(positiveInteger(id, "Certificate ID"));
      if (!certificate || certificate.status !== "Issued") {
        throw new AppError(404, "CERTIFICATE_NOT_FOUND", "The issued certificate was not found.");
      }
      return { ...certificate, buffer: await fileStore.read(certificate.storageKey) };
    },

    async revokeCertificate(id, input, actor, request) {
      const reason = requiredString(input.reason, "Revocation reason", 1000);
      return withoutPrivateFileMetadata(await repository.revokeCertificate(
        positiveInteger(id, "Certificate ID"), reason, actor, request
      ));
    },

    async certificateHistory(id) {
      return repository.certificateHistory(positiveInteger(id, "Certificate ID"));
    },

    async runReport(type, filters, pagination, actor) {
      const parsed = validateFilters(type, filters);
      const page = validatePagination(pagination);
      return repository.runReport(type, parsed, page, actor);
    }
  };
}

module.exports = createRecordsService;
