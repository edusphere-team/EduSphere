const test = require("node:test");
const assert = require("node:assert/strict");
const createApp = require("../src/app");
const createRecordsRepository = require("../src/repositories/recordsRepository");
const createRecordsService = require("../src/services/recordsService");
const { hashSessionToken } = require("../src/utils/session");

const appConfig = {
  frontendOrigin: "http://localhost:5173",
  sessionCookieName: "edusphere_session",
  secureSessionCookie: false
};

function createAuthRepository(permissions = []) {
  const identity = {
    id: 17,
    fullName: "Records Registrar",
    email: "registrar@example.test",
    isActive: true,
    roles: ["Registrar"],
    permissions
  };
  return {
    findSession: async (hash) => hash === hashSessionToken("records-test-token") ? identity : null,
    listAuditLogs: async (limit, offset) => ({ items: [], total: 0, limit, offset })
  };
}

async function setup(t, { permissions = [], recordsService } = {}) {
  const calls = [];
  const service = recordsService || {
    listTransfers: async (filters, pagination) => {
      calls.push(["listTransfers", filters, pagination]);
      return { items: [], total: 0, ...pagination };
    },
    getTransfer: async (id) => ({ id }),
    createTransfer: async (...args) => { calls.push(["createTransfer", ...args]); return { id: 5 }; },
    decideTransfer: async (...args) => { calls.push(["decideTransfer", ...args]); return { id: 5, status: args[1].status }; },
    getTransferDocument: async () => ({ originalName: "proof.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7") }),
    listCertificates: async (filters, pagination) => ({ items: [], total: 0, ...pagination }),
    issueCertificate: async (...args) => { calls.push(["issueCertificate", ...args]); return { id: 8 }; },
    getCertificateDocument: async () => ({ originalName: "certificate.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7") }),
    revokeCertificate: async (...args) => ({ id: Number(args[0]), status: "Revoked" }),
    certificateHistory: async () => [],
    runReport: async (...args) => {
      calls.push(["runReport", ...args]);
      return { items: [], total: 0, ...args[2] };
    }
  };
  const app = createApp({
    database: { query: async () => [[{ ready: 1 }], []] },
    authRepository: createAuthRepository(permissions),
    recordsService: service,
    appConfig,
    logger: { error() {} }
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    cookie: "edusphere_session=records-test-token",
    calls
  };
}

function validPdf() {
  return new Blob([Buffer.from("%PDF-1.7\ncontent")], { type: "application/pdf" });
}

test("records APIs authenticate and enforce independent transfer permissions", async (t) => {
  const { url, cookie, calls } = await setup(t, { permissions: ["transfers.read"] });
  const anonymous = await fetch(`${url}/api/v1/transfers`);
  assert.equal(anonymous.status, 401);

  const read = await fetch(`${url}/api/v1/transfers?status=Pending&limit=10`, { headers: { cookie } });
  assert.equal(read.status, 200);
  assert.deepEqual(calls[0], ["listTransfers", { status: "Pending" }, { limit: 10, offset: 0 }]);

  const denied = await fetch(`${url}/api/v1/transfers`, {
    method: "POST",
    headers: { cookie, origin: appConfig.frontendOrigin, "content-type": "application/json" },
    body: JSON.stringify({ studentId: 3 })
  });
  assert.equal(denied.status, 403);
});

test("transfer decisions and certificate issue APIs pass actor context and protect file responses", async (t) => {
  const permissions = ["transfers.manage", "certificates.issue", "certificates.read", "certificates.revoke"];
  const { url, cookie, calls } = await setup(t, { permissions });
  const decision = await fetch(`${url}/api/v1/transfers/5/decision`, {
    method: "POST",
    headers: { cookie, origin: appConfig.frontendOrigin, "content-type": "application/json" },
    body: JSON.stringify({ status: "Approved", note: "Verified" })
  });
  assert.equal(decision.status, 200);
  assert.equal(calls[0][0], "decideTransfer");

  const form = new FormData();
  form.set("studentId", "12");
  form.set("certificateType", "Enrollment confirmation");
  form.set("certificateNumber", "EDU-2026-0012");
  form.set("documents", validPdf(), "enrollment.pdf");
  const issued = await fetch(`${url}/api/v1/certificates`, {
    method: "POST",
    headers: { cookie, origin: appConfig.frontendOrigin },
    body: form
  });
  assert.equal(issued.status, 201);
  assert.equal(calls[1][0], "issueCertificate");

  const document = await fetch(`${url}/api/v1/certificates/8/document`, { headers: { cookie } });
  assert.equal(document.status, 200);
  assert.equal(document.headers.get("cache-control"), "no-store");
  assert.equal(document.headers.get("x-content-type-options"), "nosniff");
  assert.match(document.headers.get("content-disposition"), /attachment/);
});

test("report endpoints require their report-specific permission and constrain filters", async (t) => {
  const { url, cookie, calls } = await setup(t, { permissions: ["reports.attendance.read"] });
  const denied = await fetch(`${url}/api/v1/reports/results`, { headers: { cookie } });
  assert.equal(denied.status, 403);

  const response = await fetch(`${url}/api/v1/reports/attendance?dateFrom=2026-04-01&dateTo=2026-04-30`, {
    headers: { cookie }
  });
  assert.equal(response.status, 200);
  assert.equal(calls[0][0], "runReport");
  assert.equal(calls[0][1], "attendance");
  assert.equal(calls[0][4].id, 17);

  const invalid = await fetch(`${url}/api/v1/reports/attendance?unexpected=value`, { headers: { cookie } });
  assert.equal(invalid.status, 400);
});

test("audit-log API requires audit permission and validates search filters", async (t) => {
  const { url, cookie } = await setup(t, { permissions: ["audit.read"] });
  const response = await fetch(`${url}/api/v1/audit-logs?action=transfer.approved&dateFrom=2026-01-01`, {
    headers: { cookie }
  });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data.pagination, { total: 0, limit: 50, offset: 0 });

  const invalidDate = await fetch(`${url}/api/v1/audit-logs?dateFrom=2026-02-31`, { headers: { cookie } });
  assert.equal(invalidDate.status, 400);
});

test("record service rejects spoofed uploads, cleans failed writes, and maps duplicate certificate numbers", async () => {
  const removed = [];
  const fileStore = {
    save: async () => "123e4567-e89b-12d3-a456-426614174000.pdf",
    read: async () => Buffer.from("%PDF-1.7"),
    remove: async (key) => { removed.push(key); }
  };
  const repository = {
    createCertificate: async () => { const error = new Error("duplicate"); error.code = "ER_DUP_ENTRY"; throw error; },
    createTransfer: async () => { throw new Error("transaction failed"); }
  };
  const service = createRecordsService(repository, fileStore);
  const actor = { id: 17, roles: ["Registrar"], permissions: [] };
  const request = { ipAddress: "127.0.0.1", requestId: "test-request" };

  await assert.rejects(
    service.issueCertificate(
      { studentId: 2, certificateType: "Enrollment", certificateNumber: "EDU-2" },
      [{ buffer: Buffer.from("not pdf"), size: 7, mimetype: "application/pdf", originalname: "fake.pdf" }],
      actor,
      request
    ),
    { code: "UNSUPPORTED_DOCUMENT_TYPE" }
  );
  assert.equal(removed.length, 0);

  await assert.rejects(
    service.issueCertificate(
      { studentId: 2, certificateType: "Enrollment", certificateNumber: "EDU-2" },
      [{ buffer: Buffer.from("%PDF-1.7\nvalid"), size: 14, mimetype: "application/pdf", originalname: "certificate.pdf" }],
      actor,
      request
    ),
    { code: "CERTIFICATE_NUMBER_ALREADY_EXISTS", statusCode: 409 }
  );
  assert.deepEqual(removed, ["123e4567-e89b-12d3-a456-426614174000.pdf"]);

  const safeService = createRecordsService({
    createCertificate: async () => ({
      id: 21,
      certificateNumber: "EDU-21",
      storageKey: "123e4567-e89b-12d3-a456-426614174000.pdf",
      mimeType: "application/pdf",
      originalName: "private.pdf"
    })
  }, fileStore);
  const issued = await safeService.issueCertificate(
    { studentId: 2, certificateType: "Enrollment", certificateNumber: "EDU-21" },
    [{ buffer: Buffer.from("%PDF-1.7\nvalid"), size: 14, mimetype: "application/pdf", originalname: "private.pdf" }],
    actor,
    request
  );
  assert.equal(issued.id, 21);
  assert.equal("storageKey" in issued, false);
  assert.equal("originalName" in issued, false);
});

test("transfer repository persists a pending record and transactionally records registrar decisions", async () => {
  let transferStatus = null;
  const history = [];
  const audit = [];
  let commits = 0;
  let rollbacks = 0;
  const connection = {
    beginTransaction: async () => {},
    commit: async () => { commits += 1; },
    rollback: async () => { rollbacks += 1; },
    release: () => {},
    query: async (sql, params = []) => {
      if (sql.includes("FROM students WHERE id = ?")) return [[{ id: params[0] }], []];
      if (sql.includes("INSERT INTO student_transfers")) {
        transferStatus = "Pending";
        return [{ insertId: 31 }, []];
      }
      if (sql.includes("INSERT INTO student_transfer_history")) {
        if (sql.includes("'created'")) {
          history.push({ previousStatus: null, newStatus: "Pending", action: "created" });
        } else {
          history.push({ previousStatus: params[1], newStatus: params[2], action: "decision" });
        }
        return [{ insertId: history.length }, []];
      }
      if (sql.includes("INSERT INTO audit_logs")) {
        audit.push({ action: params[1], entityType: params[2], entityId: params[3] });
        return [{ insertId: audit.length }, []];
      }
      if (sql.includes("UPDATE student_transfers")) {
        transferStatus = params[0];
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes("FROM student_transfers tr")) {
        return [[{
          id: 31,
          studentId: 4,
          studentNumber: "ST-4",
          studentName: "Student Four",
          direction: "Incoming",
          transferType: "School transfer",
          transferDate: "2026-09-01",
          previousSchool: "Previous School",
          destinationSchool: null,
          reason: "Relocation",
          status: transferStatus,
          processedBy: transferStatus === "Pending" ? null : 17,
          processorName: transferStatus === "Pending" ? null : "Registrar",
          processedAt: null,
          decisionNote: null,
          requestedAt: "2026-08-01T10:00:00.000Z"
        }], []];
      }
      if (sql.includes("FROM transfer_documents")) return [[], []];
      if (sql.includes("FROM student_transfer_history")) return [history, []];
      throw new Error(`Unexpected records query: ${sql}`);
    }
  };
  const repository = createRecordsRepository({ getConnection: async () => connection });
  const actor = { id: 17 };
  const request = { ipAddress: "127.0.0.1", requestId: "transfer-test" };

  const created = await repository.createTransfer({
    studentId: 4,
    direction: "Incoming",
    transferType: "School transfer",
    transferDate: "2026-09-01",
    previousSchool: "Previous School",
    destinationSchool: null,
    reason: "Relocation"
  }, [], actor, request);
  assert.equal(created.status, "Pending");
  assert.equal(history[0].newStatus, "Pending");

  const approved = await repository.decideTransfer(31, { status: "Approved", note: "Verified" }, actor, request);
  assert.equal(approved.status, "Approved");
  assert.deepEqual(history.map((entry) => entry.newStatus), ["Pending", "Approved"]);
  assert.equal(audit.some((entry) => entry.action === "transfer.approved"), true);
  assert.equal(commits, 2);

  await assert.rejects(
    repository.decideTransfer(31, { status: "Rejected", note: "Not allowed after approval" }, actor, request),
    { code: "TRANSFER_NOT_REVIEWABLE", statusCode: 409 }
  );
  assert.equal(rollbacks, 1);
});
