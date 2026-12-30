const express = require("express");
const multer = require("multer");
const createAuthenticate = require("../../middleware/authenticate");
const requirePermission = require("../../middleware/authorize");
const createVerifyOrigin = require("../../middleware/verifyOrigin");

function createRecordsRoutes(controller, authService, config) {
  const router = express.Router();
  const authenticate = createAuthenticate(authService, config.sessionCookieName);
  const verifyOrigin = createVerifyOrigin(config.frontendOrigin);
  const transferRead = requirePermission("transfers.read");
  const transferManage = requirePermission("transfers.manage");
  const certificateRead = requirePermission("certificates.read");
  const certificateIssue = requirePermission("certificates.issue");
  const certificateRevoke = requirePermission("certificates.revoke");
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 5, fields: 12, fieldSize: 6000 }
  });
  const transferUpload = upload.array("documents", 5);
  const certificateUpload = upload.array("documents", 1);
  const reportPermissions = {
    registrations: "reports.registrations.read",
    students: "reports.students.read",
    enrollments: "reports.enrollments.read",
    grades: "reports.academics.read",
    attendance: "reports.attendance.read",
    results: "reports.results.read",
    transfers: "reports.transfers.read",
    certificates: "reports.certificates.read"
  };

  router.get("/transfers", authenticate, transferRead, controller.listTransfers);
  router.post("/transfers", authenticate, verifyOrigin, transferManage, transferUpload, controller.createTransfer);
  router.get("/transfers/:id", authenticate, transferRead, controller.getTransfer);
  router.post("/transfers/:id/decision", authenticate, verifyOrigin, transferManage, controller.decideTransfer);
  router.get("/transfer-documents/:id", authenticate, transferRead, controller.getTransferDocument);

  router.get("/certificates", authenticate, certificateRead, controller.listCertificates);
  router.post("/certificates", authenticate, verifyOrigin, certificateIssue, certificateUpload, controller.issueCertificate);
  router.get("/certificates/:id/document", authenticate, certificateRead, controller.getCertificateDocument);
  router.post("/certificates/:id/revoke", authenticate, verifyOrigin, certificateRevoke, controller.revokeCertificate);
  router.get("/certificates/:id/history", authenticate, certificateRead, controller.certificateHistory);

  router.get("/reports/:type", authenticate, (req, res, next) => {
    const permission = reportPermissions[req.params.type];
    if (!permission) return next();
    return requirePermission(permission)(req, res, next);
  }, controller.report);

  return router;
}

module.exports = createRecordsRoutes;
