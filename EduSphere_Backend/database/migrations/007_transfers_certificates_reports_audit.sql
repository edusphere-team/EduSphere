USE school_db;

ALTER TABLE student_transfers
  ADD COLUMN transfer_date DATE NULL AFTER transfer_type,
  ADD COLUMN previous_school VARCHAR(200) NULL AFTER transfer_date,
  ADD COLUMN destination_school VARCHAR(200) NULL AFTER previous_school,
  ADD COLUMN reason TEXT NULL AFTER destination_school;

UPDATE student_transfers
SET transfer_date = DATE(requested_at)
WHERE transfer_date IS NULL;

ALTER TABLE student_transfers
  MODIFY COLUMN transfer_date DATE NOT NULL;

ALTER TABLE transfer_documents
  ADD COLUMN file_size BIGINT UNSIGNED NULL AFTER mime_type,
  ADD COLUMN sha256 CHAR(64) NULL AFTER file_size;

ALTER TABLE certificates
  ADD COLUMN original_name VARCHAR(255) NULL AFTER file_path,
  ADD COLUMN mime_type VARCHAR(120) NULL AFTER original_name,
  ADD COLUMN file_size BIGINT UNSIGNED NULL AFTER mime_type,
  ADD COLUMN sha256 CHAR(64) NULL AFTER file_size,
  ADD COLUMN revoked_by BIGINT UNSIGNED NULL AFTER status,
  ADD COLUMN revoked_at TIMESTAMP NULL AFTER revoked_by,
  ADD COLUMN revocation_reason VARCHAR(1000) NULL AFTER revoked_at,
  ADD CONSTRAINT fk_certificates_revoker
    FOREIGN KEY (revoked_by) REFERENCES users (id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS student_transfer_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  transfer_id BIGINT UNSIGNED NOT NULL,
  previous_status VARCHAR(30) NULL,
  new_status VARCHAR(30) NOT NULL,
  actor_user_id BIGINT UNSIGNED NULL,
  action VARCHAR(40) NOT NULL,
  note VARCHAR(1000) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_student_transfer_history (transfer_id, created_at),
  CONSTRAINT fk_student_transfer_history_transfer
    FOREIGN KEY (transfer_id) REFERENCES student_transfers (id) ON DELETE RESTRICT,
  CONSTRAINT fk_student_transfer_history_actor
    FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB;

INSERT INTO student_transfer_history
  (transfer_id, previous_status, new_status, actor_user_id, action, note, created_at)
SELECT id, NULL, status, processed_by, 'legacy_record', decision_note, created_at
FROM student_transfers tr
WHERE NOT EXISTS (
  SELECT 1 FROM student_transfer_history h
  WHERE h.transfer_id = tr.id AND h.action = 'legacy_record'
);

CREATE TABLE IF NOT EXISTS certificate_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  certificate_id BIGINT UNSIGNED NOT NULL,
  event_type VARCHAR(30) NOT NULL,
  status VARCHAR(20) NOT NULL,
  actor_user_id BIGINT UNSIGNED NULL,
  summary JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_certificate_history (certificate_id, created_at),
  CONSTRAINT fk_certificate_history_certificate
    FOREIGN KEY (certificate_id) REFERENCES certificates (id) ON DELETE RESTRICT,
  CONSTRAINT fk_certificate_history_actor
    FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB;

INSERT INTO certificate_history
  (certificate_id, event_type, status, actor_user_id, summary, created_at)
SELECT id, 'issued', 'Issued', issued_by,
       JSON_OBJECT('certificateType', certificate_type),
       issued_at
FROM certificates c
WHERE NOT EXISTS (
  SELECT 1 FROM certificate_history h
  WHERE h.certificate_id = c.id
);

INSERT INTO certificate_history
  (certificate_id, event_type, status, actor_user_id, summary, created_at)
SELECT id, 'revoked', 'Revoked', revoked_by,
       JSON_OBJECT('legacyRecord', TRUE),
       COALESCE(revoked_at, issued_at)
FROM certificates c
WHERE c.status = 'Revoked'
  AND NOT EXISTS (
    SELECT 1 FROM certificate_history h
    WHERE h.certificate_id = c.id AND h.event_type = 'revoked'
  );

CREATE TABLE IF NOT EXISTS attendance_change_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  attendance_record_id BIGINT UNSIGNED NOT NULL,
  previous_status VARCHAR(20) NOT NULL,
  new_status VARCHAR(20) NOT NULL,
  changed_by BIGINT UNSIGNED NOT NULL,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_attendance_change_history_record (attendance_record_id, changed_at),
  CONSTRAINT fk_attendance_change_history_record
    FOREIGN KEY (attendance_record_id) REFERENCES attendance_records (id) ON DELETE RESTRICT,
  CONSTRAINT fk_attendance_change_history_actor
    FOREIGN KEY (changed_by) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB;

INSERT IGNORE INTO permissions (name, module, description) VALUES
  ('transfers.read', 'transfers', 'View incoming and outgoing student transfer records.'),
  ('transfers.manage', 'transfers', 'Create, review, and decide student transfers.'),
  ('certificates.read', 'certificates', 'View and retrieve issued student certificates.'),
  ('certificates.issue', 'certificates', 'Issue enrollment documents and certificates.'),
  ('certificates.revoke', 'certificates', 'Revoke an issued certificate with a recorded reason.'),
  ('reports.registrations.read', 'reports', 'Generate registration reports.'),
  ('reports.students.read', 'reports', 'Generate student-list reports.'),
  ('reports.enrollments.read', 'reports', 'Generate enrollment reports.'),
  ('reports.academics.read', 'reports', 'Generate grade and section reports.'),
  ('reports.attendance.read', 'reports', 'Generate attendance reports in authorized scope.'),
  ('reports.results.read', 'reports', 'Generate results reports in authorized scope.'),
  ('reports.transfers.read', 'reports', 'Generate transfer reports.'),
  ('reports.certificates.read', 'reports', 'Generate certificate reports.');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.name = 'Super Admin'
  AND p.name IN (
    'transfers.read', 'transfers.manage', 'certificates.read', 'certificates.issue',
    'certificates.revoke', 'reports.registrations.read', 'reports.students.read',
    'reports.enrollments.read', 'reports.academics.read', 'reports.attendance.read',
    'reports.results.read', 'reports.transfers.read', 'reports.certificates.read'
  );

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
CROSS JOIN permissions p
WHERE r.name = 'Registrar'
  AND p.name IN (
    'transfers.read', 'transfers.manage', 'certificates.read', 'certificates.issue',
    'certificates.revoke', 'reports.registrations.read', 'reports.students.read',
    'reports.enrollments.read', 'reports.academics.read', 'reports.attendance.read',
    'reports.results.read', 'reports.transfers.read', 'reports.certificates.read'
  );

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.name = 'reports.attendance.read'
WHERE r.name = 'Attendance Controller';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON p.name = 'reports.results.read'
WHERE r.name = 'Teacher';

DELIMITER $$

CREATE TRIGGER trg_attendance_record_status_audit
AFTER UPDATE ON attendance_records
FOR EACH ROW
BEGIN
  IF OLD.status <> NEW.status AND NEW.updated_by IS NOT NULL THEN
    INSERT INTO attendance_change_history
      (attendance_record_id, previous_status, new_status, changed_by)
    VALUES (NEW.id, OLD.status, NEW.status, NEW.updated_by);

    INSERT INTO audit_logs
      (actor_user_id, action, entity_type, entity_id, summary)
    VALUES (
      NEW.updated_by,
      'attendance.corrected',
      'attendance_record',
      NEW.id,
      JSON_OBJECT('previousStatus', OLD.status, 'newStatus', NEW.status)
    );
  END IF;
END$$

DELIMITER ;
