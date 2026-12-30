const AppError = require("../errors/AppError");

const TRANSFER_SELECT = `tr.id, tr.student_id AS studentId, st.student_number AS studentNumber,
  st.legal_name AS studentName, tr.direction, tr.transfer_type AS transferType,
  DATE_FORMAT(tr.transfer_date, '%Y-%m-%d') AS transferDate,
  tr.previous_school AS previousSchool, tr.destination_school AS destinationSchool,
  tr.reason, tr.status, tr.processed_by AS processedBy, processor.full_name AS processorName,
  tr.processed_at AS processedAt, tr.decision_note AS decisionNote,
  tr.requested_at AS requestedAt`;

const CERTIFICATE_SELECT = `c.id, c.student_id AS studentId, st.student_number AS studentNumber,
  st.legal_name AS studentName, c.certificate_type AS certificateType,
  c.certificate_number AS certificateNumber,
  DATE_FORMAT(c.issued_at, '%Y-%m-%d') AS issueDate, c.issued_by AS issuedBy,
  issuer.full_name AS issuerName, c.status, c.revoked_by AS revokedBy,
  revoker.full_name AS revokerName, c.revoked_at AS revokedAt,
  c.revocation_reason AS revocationReason`;

function createRecordsRepository(database) {
  async function transaction(work) {
    const connection = await database.getConnection();
    try {
      await connection.beginTransaction();
      const result = await work(connection);
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async function audit(connection, actorId, action, entityType, entityId, request, summary = {}) {
    await connection.query(
      `INSERT INTO audit_logs
       (actor_user_id, action, entity_type, entity_id, request_id, summary, ip_address)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [actorId, action, entityType, entityId, request.requestId || null, JSON.stringify(summary), request.ipAddress || null]
    );
  }

  async function findTransfer(connection, id, lock = false) {
    const [rows] = await connection.query(
      `SELECT ${TRANSFER_SELECT}
       FROM student_transfers tr
       JOIN students st ON st.id = tr.student_id
       LEFT JOIN users processor ON processor.id = tr.processed_by
       WHERE tr.id = ?${lock ? " FOR UPDATE" : ""}`,
      [id]
    );
    return rows[0] || null;
  }

  async function loadTransferDetails(connection, id) {
    const transfer = await findTransfer(connection, id);
    if (!transfer) return null;
    const [documents] = await connection.query(
      `SELECT id, document_type AS documentType, original_name AS originalName,
              mime_type AS mimeType, file_size AS fileSize, created_at AS uploadedAt
       FROM transfer_documents WHERE transfer_id = ? ORDER BY id`,
      [id]
    );
    const [history] = await connection.query(
      `SELECT id, previous_status AS previousStatus, new_status AS newStatus,
              actor_user_id AS actorUserId, action, note, created_at AS createdAt
       FROM student_transfer_history WHERE transfer_id = ? ORDER BY id`,
      [id]
    );
    return { ...transfer, documents, history };
  }

  async function findCertificate(connection, id, lock = false) {
    const [rows] = await connection.query(
      `SELECT ${CERTIFICATE_SELECT}, c.file_path AS storageKey,
              c.mime_type AS mimeType, c.original_name AS originalName
       FROM certificates c
       JOIN students st ON st.id = c.student_id
       JOIN users issuer ON issuer.id = c.issued_by
       LEFT JOIN users revoker ON revoker.id = c.revoked_by
       WHERE c.id = ?${lock ? " FOR UPDATE" : ""}`,
      [id]
    );
    return rows[0] || null;
  }

  function reportConditions(type, filters, actor) {
    const definitions = {
      registrations: {
        from: `registration_applications a
          JOIN grades g ON g.id = a.requested_grade_id`,
        search: ["a.applicant_name", "a.application_number"],
        columns: {
          status: "a.status",
          gradeId: "a.requested_grade_id",
          dateFrom: "a.submitted_at",
          dateTo: "a.submitted_at"
        }
      },
      students: {
        from: `students st
          LEFT JOIN enrollments e ON e.id = (
            SELECT e2.id FROM enrollments e2
            JOIN academic_years ay2 ON ay2.id = e2.academic_year_id
            WHERE e2.student_id = st.id AND e2.status IN ('Active', 'Repeated')
            ORDER BY (ay2.status = 'Active') DESC, ay2.start_date DESC, e2.id DESC LIMIT 1
          )
          LEFT JOIN academic_years ay ON ay.id = e.academic_year_id
          LEFT JOIN grades g ON g.id = e.grade_id
          LEFT JOIN sections s ON s.id = e.section_id`,
        search: ["st.legal_name", "st.student_number"],
        columns: { status: "st.student_status", gradeId: "e.grade_id", sectionId: "e.section_id", academicYearId: "e.academic_year_id" }
      },
      enrollments: {
        from: `enrollments e JOIN students st ON st.id = e.student_id
          JOIN academic_years ay ON ay.id = e.academic_year_id
          JOIN grades g ON g.id = e.grade_id
          JOIN sections s ON s.id = e.section_id`,
        search: ["st.legal_name", "st.student_number"],
        columns: { status: "e.status", gradeId: "e.grade_id", sectionId: "e.section_id", academicYearId: "e.academic_year_id" }
      },
      grades: {
        from: `enrollments e JOIN students st ON st.id = e.student_id
          JOIN academic_years ay ON ay.id = e.academic_year_id
          JOIN grades g ON g.id = e.grade_id
          JOIN sections s ON s.id = e.section_id`,
        search: ["g.name", "ay.name", "s.section_name"],
        columns: { gradeId: "e.grade_id", sectionId: "e.section_id", academicYearId: "e.academic_year_id" }
      },
      attendance: {
        from: `attendance_records ar JOIN enrollments e ON e.id = ar.enrollment_id
          JOIN students st ON st.id = e.student_id
          JOIN academic_years ay ON ay.id = e.academic_year_id
          JOIN grades g ON g.id = e.grade_id
          JOIN sections s ON s.id = e.section_id`,
        search: ["st.legal_name", "st.student_number", "s.section_name"],
        columns: { status: "ar.status", gradeId: "e.grade_id", sectionId: "e.section_id", academicYearId: "e.academic_year_id", dateFrom: "ar.attendance_date", dateTo: "ar.attendance_date" }
      },
      results: {
        from: `subject_results sr JOIN enrollments e ON e.id = sr.enrollment_id
          JOIN students st ON st.id = e.student_id
          JOIN academic_years ay ON ay.id = e.academic_year_id
          JOIN grades g ON g.id = e.grade_id
          JOIN sections s ON s.id = e.section_id
          JOIN terms tm ON tm.id = sr.term_id
          JOIN teacher_assignments ta ON ta.id = sr.teacher_assignment_id
          JOIN subjects sub ON sub.id = ta.subject_id`,
        search: ["st.legal_name", "st.student_number", "sub.name_en", "tm.name"],
        columns: { status: "sr.status", gradeId: "e.grade_id", sectionId: "e.section_id", academicYearId: "e.academic_year_id", termId: "sr.term_id" }
      }
    };
    const definition = definitions[type];
    if (!definition) throw new AppError(400, "INVALID_REPORT", "Select a supported report type.");
    const clauses = [];
    const params = [];
    if (filters.search) {
      clauses.push(`(${definition.search.map((column) => `${column} LIKE ?`).join(" OR ")})`);
      params.push(...definition.search.map(() => `%${filters.search}%`));
    }
    for (const [key, column] of Object.entries(definition.columns)) {
      if (filters[key] === undefined || filters[key] === "") continue;
      if (key === "dateFrom") {
        clauses.push(`${column} >= ?`);
      } else if (key === "dateTo") {
        clauses.push(`${column} < DATE_ADD(?, INTERVAL 1 DAY)`);
      } else {
        clauses.push(`${column} = ?`);
      }
      params.push(filters[key]);
    }
    if (type === "attendance" && !actor.roles.includes("Super Admin")
      && !actor.permissions.includes("attendance.assign")
      && !actor.permissions.includes("attendance.manage")) {
      clauses.push(`EXISTS (
        SELECT 1 FROM attendance_controller_assignments aca
        JOIN teachers t ON t.id = aca.teacher_id
        WHERE aca.section_id = e.section_id AND aca.academic_year_id = e.academic_year_id
          AND aca.active = TRUE AND t.user_id = ?
      )`);
      params.push(actor.id);
    }
    if (type === "results") {
      if (actor.permissions.includes("assessments.read")
        && !actor.permissions.includes("results.review")
        && !actor.permissions.includes("results.publish")
        && !actor.roles.includes("Super Admin")) {
        clauses.push("ta.teacher_id IN (SELECT id FROM teachers WHERE user_id = ?)");
        params.push(actor.id);
      } else if (!actor.permissions.includes("results.review") && !actor.permissions.includes("results.publish")
        && !actor.roles.includes("Super Admin")) {
        clauses.push("sr.status = 'Published'");
      }
    }
    return { definition, where: clauses.length ? `WHERE ${clauses.join(" AND ")}` : "", params };
  }

  return {
    async listTransfers(filters, pagination) {
      const clauses = [];
      const params = [];
      if (filters.search) {
        clauses.push("(st.legal_name LIKE ? OR st.student_number LIKE ? OR tr.previous_school LIKE ? OR tr.destination_school LIKE ? OR tr.transfer_type LIKE ?)");
        params.push(...Array(5).fill(`%${filters.search}%`));
      }
      for (const [key, column] of Object.entries({
        studentId: "tr.student_id", direction: "tr.direction", status: "tr.status"
      })) {
        if (filters[key] !== undefined) {
          clauses.push(`${column} = ?`);
          params.push(filters[key]);
        }
      }
      if (filters.dateFrom) { clauses.push("tr.transfer_date >= ?"); params.push(filters.dateFrom); }
      if (filters.dateTo) { clauses.push("tr.transfer_date <= ?"); params.push(filters.dateTo); }
      const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      const from = `FROM student_transfers tr
        JOIN students st ON st.id = tr.student_id
        LEFT JOIN users processor ON processor.id = tr.processed_by`;
      const [rows] = await database.query(
        `SELECT ${TRANSFER_SELECT} ${from} ${where}
         ORDER BY tr.requested_at DESC, tr.id DESC LIMIT ? OFFSET ?`,
        [...params, pagination.limit, pagination.offset]
      );
      const [count] = await database.query(`SELECT COUNT(*) AS total ${from} ${where}`, params);
      return { items: rows, total: Number(count[0].total), ...pagination };
    },

    async getTransfer(id) {
      return loadTransferDetails(database, id);
    },

    async getTransferDocument(id) {
      const [rows] = await database.query(
        `SELECT td.file_path AS storageKey, td.original_name AS originalName,
                td.mime_type AS mimeType
         FROM transfer_documents td WHERE td.id = ?`,
        [id]
      );
      return rows[0] || null;
    },

    async createTransfer(input, documents, actor, request) {
      return transaction(async (connection) => {
        const [studentRows] = await connection.query("SELECT id FROM students WHERE id = ? FOR UPDATE", [input.studentId]);
        if (!studentRows[0]) throw new AppError(404, "STUDENT_NOT_FOUND", "The requested student was not found.");
        const [result] = await connection.query(
          `INSERT INTO student_transfers
           (student_id, direction, transfer_type, transfer_date, previous_school,
            destination_school, reason, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'Pending')`,
          [input.studentId, input.direction, input.transferType, input.transferDate,
            input.previousSchool, input.destinationSchool, input.reason]
        );
        const id = Number(result.insertId);
        for (const document of documents) {
          await connection.query(
            `INSERT INTO transfer_documents
             (transfer_id, document_type, file_path, original_name, mime_type, file_size, sha256, uploaded_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, document.documentType, document.storageKey, document.originalName,
              document.mimeType, document.size, document.sha256, actor.id]
          );
        }
        await connection.query(
          `INSERT INTO student_transfer_history
           (transfer_id, previous_status, new_status, actor_user_id, action)
           VALUES (?, NULL, 'Pending', ?, 'created')`,
          [id, actor.id]
        );
        await audit(connection, actor.id, "transfer.created", "student_transfer", id, request, {
          direction: input.direction,
          transferType: input.transferType,
          documentCount: documents.length
        });
        return findTransfer(connection, id);
      });
    },

    async decideTransfer(id, decision, actor, request) {
      return transaction(async (connection) => {
        const transfer = await findTransfer(connection, id, true);
        if (!transfer) throw new AppError(404, "TRANSFER_NOT_FOUND", "The requested transfer was not found.");
        if (transfer.status === decision.status) return loadTransferDetails(connection, id);
        const allowed = {
          Pending: ["Under Review", "Approved", "Rejected"],
          "Under Review": ["Approved", "Rejected"],
          Approved: ["Completed"],
          Rejected: [],
          Completed: []
        };
        if (!allowed[transfer.status]?.includes(decision.status)) {
          throw new AppError(409, "TRANSFER_NOT_REVIEWABLE", "The transfer cannot move to the requested status.");
        }
        await connection.query(
          `UPDATE student_transfers
           SET status = ?, processed_by = ?, processed_at = CURRENT_TIMESTAMP, decision_note = ?
           WHERE id = ?`,
          [decision.status, actor.id, decision.note, id]
        );
        await connection.query(
          `INSERT INTO student_transfer_history
           (transfer_id, previous_status, new_status, actor_user_id, action, note)
           VALUES (?, ?, ?, ?, 'decision', ?)`,
          [id, transfer.status, decision.status, actor.id, decision.note]
        );
        await audit(connection, actor.id, `transfer.${decision.status.toLowerCase().replaceAll(" ", "_")}`,
          "student_transfer", id, request, { previousStatus: transfer.status, status: decision.status });
        return loadTransferDetails(connection, id);
      });
    },

    async listCertificates(filters, pagination) {
      const clauses = [];
      const params = [];
      if (filters.search) {
        clauses.push("(st.legal_name LIKE ? OR st.student_number LIKE ? OR c.certificate_number LIKE ? OR c.certificate_type LIKE ?)");
        params.push(...Array(4).fill(`%${filters.search}%`));
      }
      for (const [key, column] of Object.entries({
        studentId: "c.student_id", status: "c.status", certificateType: "c.certificate_type"
      })) {
        if (filters[key] !== undefined) {
          clauses.push(`${column} = ?`);
          params.push(filters[key]);
        }
      }
      if (filters.dateFrom) { clauses.push("c.issued_at >= ?"); params.push(filters.dateFrom); }
      if (filters.dateTo) { clauses.push("c.issued_at < DATE_ADD(?, INTERVAL 1 DAY)"); params.push(filters.dateTo); }
      const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
      const from = `FROM certificates c JOIN students st ON st.id = c.student_id
        JOIN users issuer ON issuer.id = c.issued_by LEFT JOIN users revoker ON revoker.id = c.revoked_by`;
      const [rows] = await database.query(
        `SELECT ${CERTIFICATE_SELECT} ${from} ${where}
         ORDER BY c.issued_at DESC, c.id DESC LIMIT ? OFFSET ?`,
        [...params, pagination.limit, pagination.offset]
      );
      const [count] = await database.query(`SELECT COUNT(*) AS total ${from} ${where}`, params);
      return { items: rows, total: Number(count[0].total), ...pagination };
    },

    async createCertificate(input, actor, request) {
      return transaction(async (connection) => {
        const [studentRows] = await connection.query("SELECT id FROM students WHERE id = ? FOR UPDATE", [input.studentId]);
        if (!studentRows[0]) throw new AppError(404, "STUDENT_NOT_FOUND", "The requested student was not found.");
        const [result] = await connection.query(
          `INSERT INTO certificates
           (student_id, certificate_type, certificate_number, issued_at, issued_by,
            file_path, original_name, mime_type, file_size, sha256)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [input.studentId, input.certificateType, input.certificateNumber, input.issuedAt,
            actor.id, input.storageKey, input.originalName, input.mimeType, input.size, input.sha256]
        );
        const id = Number(result.insertId);
        await connection.query(
          `INSERT INTO certificate_history (certificate_id, event_type, status, actor_user_id, summary)
           VALUES (?, 'issued', 'Issued', ?, JSON_OBJECT('certificateType', ?))`,
          [id, actor.id, input.certificateType]
        );
        await audit(connection, actor.id, "certificate.issued", "certificate", id, request, {
          certificateType: input.certificateType,
          studentId: input.studentId
        });
        return findCertificate(connection, id);
      });
    },

    async getCertificateDocument(id) {
      const [rows] = await database.query(
        `SELECT c.file_path AS storageKey, c.original_name AS originalName,
                c.mime_type AS mimeType, c.status
         FROM certificates c WHERE c.id = ?`,
        [id]
      );
      return rows[0] || null;
    },

    async revokeCertificate(id, reason, actor, request) {
      return transaction(async (connection) => {
        const certificate = await findCertificate(connection, id, true);
        if (!certificate) throw new AppError(404, "CERTIFICATE_NOT_FOUND", "The requested certificate was not found.");
        if (certificate.status !== "Issued") {
          throw new AppError(409, "CERTIFICATE_ALREADY_REVOKED", "Only an issued certificate can be revoked.");
        }
        await connection.query(
          `UPDATE certificates SET status = 'Revoked', revoked_by = ?,
             revoked_at = CURRENT_TIMESTAMP, revocation_reason = ? WHERE id = ?`,
          [actor.id, reason, id]
        );
        await connection.query(
          `INSERT INTO certificate_history
           (certificate_id, event_type, status, actor_user_id, summary)
           VALUES (?, 'revoked', 'Revoked', ?, JSON_OBJECT('reason', ?))`,
          [id, actor.id, reason]
        );
        await audit(connection, actor.id, "certificate.revoked", "certificate", id, request, { status: "Revoked" });
        return findCertificate(connection, id);
      });
    },

    async certificateHistory(id) {
      const certificate = await findCertificate(database, id);
      if (!certificate) throw new AppError(404, "CERTIFICATE_NOT_FOUND", "The requested certificate was not found.");
      const [history] = await database.query(
        `SELECT h.id, h.event_type AS eventType, h.status, h.actor_user_id AS actorUserId,
                u.full_name AS actorName, h.summary, h.created_at AS createdAt
         FROM certificate_history h LEFT JOIN users u ON u.id = h.actor_user_id
         WHERE h.certificate_id = ? ORDER BY h.id`,
        [id]
      );
      return history.map((entry) => ({
        ...entry,
        summary: typeof entry.summary === "string" ? JSON.parse(entry.summary) : entry.summary
      }));
    },

    async runReport(type, filters, pagination, actor) {
      if (type === "transfers") return this.listTransfers(filters, pagination);
      if (type === "certificates") return this.listCertificates(filters, pagination);
      const { definition, where, params } = reportConditions(type, filters, actor);
      let select;
      let order;
      switch (type) {
        case "registrations":
          select = `a.id, a.application_number AS applicationNumber, a.applicant_name AS applicantName,
            g.grade_number AS requestedGrade, a.status, a.submitted_at AS submittedAt,
            a.reviewed_at AS reviewedAt`;
          order = "a.submitted_at DESC, a.id DESC";
          break;
        case "students":
          select = `st.id, st.student_number AS studentNumber, st.legal_name AS legalName,
            st.student_status AS status, e.id AS enrollmentId, ay.name AS academicYearName,
            g.grade_number AS gradeNumber, s.section_name AS sectionName`;
          order = "st.legal_name, st.id";
          break;
        case "enrollments":
          select = `e.id, st.student_number AS studentNumber, st.legal_name AS studentName,
            ay.name AS academicYearName, g.grade_number AS gradeNumber,
            s.section_name AS sectionName, e.enrollment_type AS enrollmentType,
            e.status, DATE_FORMAT(e.enrollment_date, '%Y-%m-%d') AS enrollmentDate`;
          order = "ay.start_date DESC, g.grade_number, s.section_name, st.legal_name";
          break;
        case "grades":
          select = `ay.name AS academicYearName, g.id AS gradeId, g.grade_number AS gradeNumber,
            g.name AS gradeName, s.id AS sectionId, s.section_name AS sectionName,
            s.status AS sectionStatus, s.capacity,
            COUNT(CASE WHEN e.status IN ('Active', 'Repeated') THEN e.id END) AS enrolledCount`;
          order = "ay.start_date DESC, g.grade_number, s.section_name";
          break;
        case "attendance":
          select = `ar.id, st.student_number AS studentNumber, st.legal_name AS studentName,
            ay.name AS academicYearName, g.grade_number AS gradeNumber,
            s.section_name AS sectionName,
            DATE_FORMAT(ar.attendance_date, '%Y-%m-%d') AS attendanceDate,
            ar.status, ar.updated_at AS updatedAt`;
          order = "ar.attendance_date DESC, st.legal_name";
          break;
        case "results":
          select = `sr.id, st.student_number AS studentNumber, st.legal_name AS studentName,
            ay.name AS academicYearName, g.grade_number AS gradeNumber,
            s.section_name AS sectionName, tm.name AS termName, sub.name_en AS subjectName,
            sr.weighted_score AS weightedScore, sr.status, sr.published_at AS publishedAt`;
          order = "ay.start_date DESC, tm.start_date DESC, st.legal_name, sub.name_en";
          break;
        default:
          throw new AppError(400, "INVALID_REPORT", "Select a supported report type.");
      }
      const group = type === "grades"
        ? "GROUP BY ay.id, g.id, s.id, ay.name, g.grade_number, g.name, s.section_name, s.status, s.capacity"
        : "";
      const [rows] = await database.query(
        `SELECT ${select} FROM ${definition.from} ${where} ${group}
         ORDER BY ${order} LIMIT ? OFFSET ?`,
        [...params, pagination.limit, pagination.offset]
      );
      const [countRows] = await database.query(
        `SELECT COUNT(*) AS total FROM (${`SELECT ${type === "grades" ? "g.id AS gradeId, s.id AS sectionId" : "1 AS record" }
         FROM ${definition.from} ${where} ${type === "grades" ? "GROUP BY g.id, s.id" : ""}`}) report_rows`,
        params
      );
      return { items: rows, total: Number(countRows[0].total), ...pagination };
    }
  };
}

module.exports = createRecordsRepository;
