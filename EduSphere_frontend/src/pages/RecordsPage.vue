<script setup>
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { requestApi, requestApiBlob } from "../services/api/client";
import { authState } from "../services/auth";

const router = useRouter();
const permissions = computed(() => authState.user?.permissions || []);
const canReadTransfers = computed(() => permissions.value.includes("transfers.read"));
const canManageTransfers = computed(() => permissions.value.includes("transfers.manage"));
const canReadCertificates = computed(() => permissions.value.includes("certificates.read"));
const canIssueCertificates = computed(() => permissions.value.includes("certificates.issue"));
const canRevokeCertificates = computed(() => permissions.value.includes("certificates.revoke"));
const activeTab = ref(canReadTransfers.value || canManageTransfers.value ? "transfers" : "certificates");
const transfers = ref([]);
const certificates = ref([]);
const transferSearch = ref("");
const transferStatus = ref("");
const certificateSearch = ref("");
const certificateStatus = ref("");
const transferForm = ref({ studentId: "", direction: "Incoming", transferType: "", transferDate: "", previousSchool: "", destinationSchool: "", reason: "" });
const certificateForm = ref({ studentId: "", certificateType: "", certificateNumber: "", issueDate: "" });
const transferFiles = ref([]);
const certificateFile = ref(null);
const busy = ref(false);
const loading = ref(false);
const errorMessage = ref("");
const notice = ref("");

function queryString(values) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== "" && value !== null && value !== undefined) query.set(key, value);
  }
  return query.toString();
}

async function loadTransfers() {
  if (!canReadTransfers.value) return;
  const query = queryString({ search: transferSearch.value.trim(), status: transferStatus.value, limit: 50, offset: 0 });
  const { data } = await requestApi(`/transfers?${query}`);
  transfers.value = data.transfers;
}

async function loadCertificates() {
  if (!canReadCertificates.value) return;
  const query = queryString({ search: certificateSearch.value.trim(), status: certificateStatus.value, limit: 50, offset: 0 });
  const { data } = await requestApi(`/certificates?${query}`);
  certificates.value = data.certificates;
}

async function reload() {
  loading.value = true;
  errorMessage.value = "";
  try {
    await Promise.all([loadTransfers(), loadCertificates()]);
  } catch (error) {
    errorMessage.value = error.message || "Unable to load records.";
  } finally {
    loading.value = false;
  }
}

async function submitTransfer() {
  busy.value = true;
  errorMessage.value = "";
  notice.value = "";
  try {
    const body = new FormData();
    for (const [key, value] of Object.entries(transferForm.value)) body.set(key, value);
    transferFiles.value.forEach((file) => body.append("documents", file));
    await requestApi("/transfers", { method: "POST", body });
    transferForm.value = { studentId: "", direction: "Incoming", transferType: "", transferDate: "", previousSchool: "", destinationSchool: "", reason: "" };
    transferFiles.value = [];
    notice.value = "Transfer record created and added to the review queue.";
    await reload();
  } catch (error) {
    errorMessage.value = error.message || "Unable to save the transfer.";
  } finally {
    busy.value = false;
  }
}

async function decideTransfer(transfer, status) {
  const note = status === "Rejected" ? window.prompt("Enter the reason for rejecting this transfer:") : "";
  if (status === "Rejected" && !note?.trim()) return;
  busy.value = true;
  errorMessage.value = "";
  notice.value = "";
  try {
    await requestApi(`/transfers/${transfer.id}/decision`, {
      method: "POST",
      body: { status, ...(note ? { note } : {}) },
    });
    notice.value = `Transfer ${transfer.id} updated to ${status}.`;
    await reload();
  } catch (error) {
    errorMessage.value = error.message || "Unable to process the transfer.";
  } finally {
    busy.value = false;
  }
}

async function issueCertificate() {
  if (!certificateFile.value) {
    errorMessage.value = "Choose a PDF document to issue.";
    return;
  }
  busy.value = true;
  errorMessage.value = "";
  notice.value = "";
  try {
    const body = new FormData();
    for (const [key, value] of Object.entries(certificateForm.value)) {
      if (value) body.set(key, value);
    }
    body.set("documents", certificateFile.value);
    await requestApi("/certificates", { method: "POST", body });
    certificateForm.value = { studentId: "", certificateType: "", certificateNumber: "", issueDate: "" };
    certificateFile.value = null;
    notice.value = "Certificate issued successfully.";
    await reload();
  } catch (error) {
    errorMessage.value = error.message || "Unable to issue the certificate.";
  } finally {
    busy.value = false;
  }
}

async function revokeCertificate(certificate) {
  const reason = window.prompt(`Why are you revoking certificate ${certificate.certificateNumber}?`);
  if (!reason?.trim()) return;
  busy.value = true;
  errorMessage.value = "";
  try {
    await requestApi(`/certificates/${certificate.id}/revoke`, { method: "POST", body: { reason } });
    notice.value = `Certificate ${certificate.certificateNumber} revoked.`;
    await loadCertificates();
  } catch (error) {
    errorMessage.value = error.message || "Unable to revoke the certificate.";
  } finally {
    busy.value = false;
  }
}

async function download(path, filename) {
  errorMessage.value = "";
  try {
    const blob = await requestApiBlob(path);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    errorMessage.value = error.message || "Unable to retrieve the document.";
  }
}

function canReview(transfer) {
  return canManageTransfers.value && ["Pending", "Under Review", "Approved"].includes(transfer.status);
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

onMounted(reload);
</script>

<template>
  <main class="records-page">
    <header class="records-header">
      <RouterLink class="records-brand" to="/dashboard"><span aria-hidden="true">E</span>EduSphere</RouterLink>
      <RouterLink to="/dashboard">Back to dashboard</RouterLink>
    </header>
    <section class="records-content">
      <button class="back-link" type="button" @click="router.push({ name: 'dashboard' })">← Dashboard</button>
      <p class="eyebrow">STUDENT RECORDS</p>
      <h1>Transfers & certificates</h1>
      <p class="intro">Manage student movements and protect the official documents issued by your school.</p>
      <p v-if="notice" class="notice" role="status">{{ notice }}</p>
      <p v-if="errorMessage" class="error" role="alert">{{ errorMessage }}</p>
      <div class="tabs" role="tablist" aria-label="Student record types">
        <button v-if="canReadTransfers || canManageTransfers" type="button" role="tab" :aria-selected="activeTab === 'transfers'" @click="activeTab = 'transfers'">Transfers</button>
        <button v-if="canReadCertificates || canIssueCertificates" type="button" role="tab" :aria-selected="activeTab === 'certificates'" @click="activeTab = 'certificates'">Certificates</button>
      </div>

      <section v-if="activeTab === 'transfers'" class="workspace">
        <form v-if="canManageTransfers" class="entry-form" @submit.prevent="submitTransfer">
          <h2>Record a transfer</h2>
          <div class="form-grid">
            <label>Student ID<input v-model="transferForm.studentId" required inputmode="numeric" type="number" min="1"></label>
            <label>Direction<select v-model="transferForm.direction"><option>Incoming</option><option>Outgoing</option></select></label>
            <label>Transfer type<input v-model="transferForm.transferType" required maxlength="80"></label>
            <label>Transfer date<input v-model="transferForm.transferDate" required type="date"></label>
            <label>Previous school<input v-model="transferForm.previousSchool" maxlength="200" :required="transferForm.direction === 'Incoming'"></label>
            <label>Destination school<input v-model="transferForm.destinationSchool" maxlength="200" :required="transferForm.direction === 'Outgoing'"></label>
            <label class="wide">Reason<textarea v-model="transferForm.reason" required maxlength="4000" rows="2"></textarea></label>
            <label class="wide">Supporting documents (PDF, JPEG or PNG; up to 5 files)<input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" multiple @change="transferFiles = [...$event.target.files]"></label>
          </div>
          <button class="primary" :disabled="busy">{{ busy ? "Saving…" : "Create transfer" }}</button>
        </form>

        <div v-if="canReadTransfers" class="records-panel">
          <div class="panel-top"><div><h2>Transfer queue</h2><p>Review incoming and outgoing student records.</p></div><button class="secondary" type="button" :disabled="loading" @click="reload">Refresh</button></div>
          <form class="filters" @submit.prevent="loadTransfers"><input v-model="transferSearch" aria-label="Search transfers" placeholder="Search student, school or type"><select v-model="transferStatus" aria-label="Transfer status"><option value="">All statuses</option><option>Pending</option><option>Under Review</option><option>Approved</option><option>Rejected</option><option>Completed</option></select><button class="secondary">Search</button></form>
          <p v-if="loading" class="empty">Loading transfers…</p>
          <p v-else-if="!transfers.length" class="empty">No transfers match your filters.</p>
          <div v-else class="table-wrap"><table><thead><tr><th>Student</th><th>Direction</th><th>Schools</th><th>Date / status</th><th>Documents</th><th>Decision</th></tr></thead><tbody>
            <tr v-for="transfer in transfers" :key="transfer.id">
              <td><strong>{{ transfer.studentName }}</strong><small>{{ transfer.studentNumber }}</small></td>
              <td>{{ transfer.direction }} · {{ transfer.transferType }}</td>
              <td>{{ transfer.previousSchool || "—" }} <span v-if="transfer.destinationSchool">→ {{ transfer.destinationSchool }}</span></td>
              <td>{{ formatDate(transfer.transferDate) }}<small>{{ transfer.status }}</small></td>
              <td><button v-for="doc in transfer.documents || []" :key="doc.id" class="text-button" type="button" @click="download(`/transfer-documents/${doc.id}`, doc.originalName)">{{ doc.originalName }}</button><span v-if="!transfer.documents?.length">—</span></td>
              <td class="actions"><template v-if="canReview(transfer)"><button v-if="transfer.status === 'Pending'" class="secondary" :disabled="busy" @click="decideTransfer(transfer, 'Under Review')">Review</button><button v-if="['Pending', 'Under Review'].includes(transfer.status)" class="secondary" :disabled="busy" @click="decideTransfer(transfer, 'Approved')">Approve</button><button v-if="['Pending', 'Under Review'].includes(transfer.status)" class="danger" :disabled="busy" @click="decideTransfer(transfer, 'Rejected')">Reject</button><button v-if="transfer.status === 'Approved'" class="secondary" :disabled="busy" @click="decideTransfer(transfer, 'Completed')">Complete</button></template><span v-else>—</span></td>
            </tr>
          </tbody></table></div>
        </div>
      </section>

      <section v-if="activeTab === 'certificates'" class="workspace">
        <form v-if="canIssueCertificates" class="entry-form" @submit.prevent="issueCertificate">
          <h2>Issue a certificate or enrollment document</h2>
          <div class="form-grid">
            <label>Student ID<input v-model="certificateForm.studentId" required inputmode="numeric" type="number" min="1"></label>
            <label>Document type<input v-model="certificateForm.certificateType" required maxlength="80"></label>
            <label>Certificate number<input v-model="certificateForm.certificateNumber" required maxlength="50"></label>
            <label>Issue date<input v-model="certificateForm.issueDate" type="date"></label>
            <label class="wide">PDF document<input required type="file" accept=".pdf,application/pdf" @change="certificateFile = $event.target.files[0] || null"></label>
          </div>
          <button class="primary" :disabled="busy">{{ busy ? "Saving…" : "Issue certificate" }}</button>
        </form>
        <div v-if="canReadCertificates" class="records-panel">
          <div class="panel-top"><div><h2>Issued documents</h2><p>Certificate numbers are unique and issued files remain protected.</p></div><button class="secondary" type="button" :disabled="loading" @click="loadCertificates">Refresh</button></div>
          <form class="filters" @submit.prevent="loadCertificates"><input v-model="certificateSearch" aria-label="Search certificates" placeholder="Search student or certificate number"><select v-model="certificateStatus" aria-label="Certificate status"><option value="">All statuses</option><option>Issued</option><option>Revoked</option></select><button class="secondary">Search</button></form>
          <p v-if="!certificates.length" class="empty">No certificates match your filters.</p>
          <div v-else class="table-wrap"><table><thead><tr><th>Student</th><th>Type / number</th><th>Issued</th><th>Status</th><th>Actions</th></tr></thead><tbody>
            <tr v-for="certificate in certificates" :key="certificate.id">
              <td><strong>{{ certificate.studentName }}</strong><small>{{ certificate.studentNumber }}</small></td>
              <td>{{ certificate.certificateType }}<small>{{ certificate.certificateNumber }}</small></td>
              <td>{{ formatDate(certificate.issueDate) }}</td><td>{{ certificate.status }}</td>
              <td class="actions"><button v-if="certificate.status === 'Issued'" class="secondary" @click="download(`/certificates/${certificate.id}/document`, `${certificate.certificateNumber}.pdf`)">Download</button><button v-if="canRevokeCertificates && certificate.status === 'Issued'" class="danger" :disabled="busy" @click="revokeCertificate(certificate)">Revoke</button><span v-if="certificate.status === 'Revoked'">Revoked</span></td>
            </tr>
          </tbody></table></div>
        </div>
      </section>
    </section>
  </main>
</template>

<style scoped>
.records-page{min-height:100vh;background:#f5f7fb;color:#26344c;font-family:'DM Sans','Segoe UI',sans-serif}.records-header{height:68px;display:flex;align-items:center;justify-content:space-between;padding:0 max(20px,calc((100% - 1160px)/2));background:#fff;border-bottom:1px solid #e8ebf1}.records-header a,.back-link{color:#536bd5;text-decoration:none;font-size:12px;font-weight:700}.records-brand{display:flex;align-items:center;gap:9px;color:#263a63!important;font-family:Manrope,sans-serif;font-size:16px!important}.records-brand span{display:grid;width:31px;height:31px;place-items:center;border-radius:9px;color:#fff;background:#526bd5}.records-content{width:min(1160px,calc(100% - 36px));margin:auto;padding:30px 0 70px}.back-link{border:0;background:transparent;padding:0;cursor:pointer}.eyebrow{margin:27px 0 8px;color:#6579cf;font-size:9px;font-weight:800;letter-spacing:1.4px}.records-content h1{margin:0;color:#202c42;font-family:Manrope,sans-serif;font-size:clamp(28px,4vw,36px)}.intro{margin:8px 0 23px;color:#7d899b;font-size:13px}.tabs{display:flex;gap:7px;margin-bottom:16px}.tabs button{border:1px solid #e0e5ed;border-radius:7px;padding:9px 14px;color:#536176;background:#fff;cursor:pointer}.tabs button[aria-selected=true]{border-color:#526bd5;color:#fff;background:#526bd5}.workspace{display:grid;gap:16px}.entry-form,.records-panel{border:1px solid #e7ebf2;border-radius:12px;background:#fff;box-shadow:0 12px 34px #23314908;padding:20px}.entry-form h2,.panel-top h2{margin:0 0 5px;color:#29364d;font-size:15px}.panel-top{display:flex;align-items:center;justify-content:space-between;gap:14px}.panel-top p{margin:0;color:#8a95a5;font-size:11px}.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px;margin:17px 0}.form-grid label{display:grid;gap:6px;color:#68758a;font-size:11px;font-weight:650}.form-grid input,.form-grid select,.form-grid textarea,.filters input,.filters select{width:100%;border:1px solid #e0e5ed;border-radius:7px;padding:9px 10px;color:#344158;background:#fff;font:inherit;font-size:12px}.form-grid .wide{grid-column:1/-1}.primary,.secondary,.danger{border:1px solid #e0e5ed;border-radius:7px;padding:8px 11px;color:#526bd5;background:#fff;font-size:11px;font-weight:700;cursor:pointer}.primary{border-color:#526bd5;color:#fff;background:#526bd5}.danger{color:#a34852;background:#fff7f7}.primary:disabled,.secondary:disabled,.danger:disabled{opacity:.5;cursor:not-allowed}.filters{display:flex;gap:8px;margin:17px 0}.filters input{max-width:380px}.filters select{max-width:180px}.table-wrap{overflow-x:auto;margin-top:12px}table{width:100%;border-collapse:collapse;text-align:left}th{padding:10px 12px;color:#8993a2;background:#fafbfd;font-size:9px;text-transform:uppercase;white-space:nowrap}td{padding:12px;border-top:1px solid #f0f2f6;color:#4f5c70;font-size:11px;vertical-align:middle}td strong,td small{display:block}td small{margin-top:4px;color:#8993a2;font-size:10px}.actions{display:flex;flex-wrap:wrap;gap:5px;min-width:145px}.text-button{display:block;border:0;padding:2px;color:#526bd5;background:transparent;text-align:left;font-size:10px;cursor:pointer}.empty{padding:24px;color:#8993a2;text-align:center;font-size:12px}.notice,.error{margin:0 0 13px;border-radius:8px;padding:11px 13px;font-size:12px}.notice{color:#267753;background:#eaf7f0}.error{color:#a83e48;background:#fff0f1}@media(max-width:660px){.records-content{width:calc(100% - 26px);padding-top:22px}.records-header{padding:0 14px}.entry-form,.records-panel{padding:15px}.form-grid{grid-template-columns:1fr}.form-grid .wide{grid-column:auto}.filters{flex-wrap:wrap}.filters input,.filters select{max-width:none;flex:1 1 160px}.actions{min-width:135px}}
</style>
