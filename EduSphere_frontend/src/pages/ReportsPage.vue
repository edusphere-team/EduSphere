<script setup>
import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { requestApi } from "../services/api/client";
import { authState } from "../services/auth";

const router = useRouter();
const reportDefinitions = [
  { id: "registrations", label: "Registration report", permission: "reports.registrations.read", filters: ["status", "gradeId", "dateFrom", "dateTo"] },
  { id: "students", label: "Student list", permission: "reports.students.read", filters: ["status", "gradeId", "sectionId", "academicYearId"] },
  { id: "enrollments", label: "Enrollment report", permission: "reports.enrollments.read", filters: ["status", "gradeId", "sectionId", "academicYearId"] },
  { id: "grades", label: "Grades and sections", permission: "reports.academics.read", filters: ["gradeId", "sectionId", "academicYearId"] },
  { id: "attendance", label: "Attendance report", permission: "reports.attendance.read", filters: ["status", "gradeId", "sectionId", "academicYearId", "dateFrom", "dateTo"] },
  { id: "results", label: "Results report", permission: "reports.results.read", filters: ["status", "gradeId", "sectionId", "academicYearId", "termId"] },
  { id: "transfers", label: "Transfer report", permission: "reports.transfers.read", filters: ["studentId", "direction", "status", "dateFrom", "dateTo"] },
  { id: "certificates", label: "Certificate report", permission: "reports.certificates.read", filters: ["studentId", "certificateType", "status", "dateFrom", "dateTo"] },
];
const canViewAll = computed(() => authState.user?.roles.includes("Super Admin"));
const reports = computed(() => reportDefinitions.filter((report) =>
  canViewAll.value || authState.user?.permissions.includes(report.permission)));
const reportType = ref("");
const filters = ref({ search: "", status: "", gradeId: "", sectionId: "", academicYearId: "", termId: "", studentId: "", direction: "", certificateType: "", dateFrom: "", dateTo: "" });
const rows = ref([]);
const pagination = ref({ total: 0, limit: 50, offset: 0 });
const loading = ref(false);
const errorMessage = ref("");

const currentReport = computed(() => reports.value.find((report) => report.id === reportType.value));

watch(reports, (allowed) => {
  if (!allowed.some((report) => report.id === reportType.value)) reportType.value = allowed[0]?.id || "";
}, { immediate: true });

function buildUrl() {
  const query = new URLSearchParams({ limit: String(pagination.value.limit), offset: String(pagination.value.offset) });
  for (const [key, value] of Object.entries(filters.value)) {
    if (value !== "") query.set(key, value);
  }
  return `/reports/${reportType.value}?${query}`;
}

async function loadReport() {
  if (!currentReport.value) return;
  loading.value = true;
  errorMessage.value = "";
  try {
    const { data } = await requestApi(buildUrl());
    rows.value = data.rows;
    pagination.value = data.pagination;
  } catch (error) {
    errorMessage.value = error.message || "Unable to load this report.";
  } finally {
    loading.value = false;
  }
}

function applyFilters() {
  pagination.value.offset = 0;
  loadReport();
}

function formatValue(value) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function changePage(amount) {
  const next = pagination.value.offset + amount * pagination.value.limit;
  if (next < 0 || next >= pagination.value.total && amount > 0) return;
  pagination.value.offset = next;
  loadReport();
}

watch(reportType, () => {
  filters.value = { search: "", status: "", gradeId: "", sectionId: "", academicYearId: "", termId: "", studentId: "", direction: "", certificateType: "", dateFrom: "", dateTo: "" };
  pagination.value.offset = 0;
  rows.value = [];
  loadReport();
});

</script>

<template>
  <main class="report-page">
    <header class="report-header"><RouterLink class="brand" to="/dashboard"><span>E</span>EduSphere</RouterLink><RouterLink to="/dashboard">Back to dashboard</RouterLink></header>
    <section class="content">
      <button class="back-link" type="button" @click="router.push({ name: 'dashboard' })">← Dashboard</button>
      <p class="eyebrow">SCHOOL INSIGHTS</p>
      <h1>Reports</h1>
      <p class="intro">Search and filter the records available to your role.</p>
      <p v-if="errorMessage" class="error" role="alert">{{ errorMessage }}</p>
      <section v-if="currentReport" class="panel">
        <form class="filters" @submit.prevent="applyFilters">
          <label>Report<select v-model="reportType"><option v-for="item in reports" :key="item.id" :value="item.id">{{ item.label }}</option></select></label>
          <label>Search<input v-model="filters.search" placeholder="Search report records"></label>
          <label v-for="key in currentReport.filters" :key="key">{{ key.replace(/([A-Z])/g, " $1").replace(/^./, (letter) => letter.toUpperCase()) }}
            <select v-if="key === 'status'" v-model="filters[key]"><option value="">All statuses</option><option>Pending</option><option>Approved</option><option>Rejected</option><option>Active</option><option>Completed</option><option>Issued</option><option>Revoked</option><option>Present</option><option>Absent</option><option>Late</option><option>Published</option></select>
            <select v-else-if="key === 'direction'" v-model="filters[key]"><option value="">All directions</option><option>Incoming</option><option>Outgoing</option></select>
            <input v-else :type="key.startsWith('date') ? 'date' : key === 'certificateType' ? 'text' : 'number'" :min="key.startsWith('date') || key === 'certificateType' ? undefined : 1" v-model="filters[key]" :placeholder="key === 'certificateType' ? 'Certificate type' : undefined">
          </label>
          <button class="primary">Apply filters</button>
        </form>
        <div class="table-wrap">
          <p v-if="loading" class="empty">Loading report…</p>
          <p v-else-if="!rows.length" class="empty">No records match the selected filters.</p>
          <table v-else><thead><tr><th v-for="key in Object.keys(rows[0])" :key="key">{{ key.replace(/([A-Z])/g, " $1") }}</th></tr></thead><tbody><tr v-for="(row, index) in rows" :key="row.id || `${reportType}-${index}`"><td v-for="key in Object.keys(rows[0])" :key="key">{{ formatValue(row[key]) }}</td></tr></tbody></table>
        </div>
        <footer class="pagination"><span>{{ pagination.total }} records</span><div><button class="secondary" :disabled="loading || pagination.offset === 0" @click="changePage(-1)">Previous</button><button class="secondary" :disabled="loading || pagination.offset + pagination.limit >= pagination.total" @click="changePage(1)">Next</button></div></footer>
      </section>
      <section v-else class="panel empty">No reports are available for your account.</section>
    </section>
  </main>
</template>

<style scoped>
.report-page{min-height:100vh;background:#f5f7fb;color:#26344c;font-family:'DM Sans','Segoe UI',sans-serif}.report-header{height:68px;display:flex;align-items:center;justify-content:space-between;padding:0 max(20px,calc((100% - 1160px)/2));background:#fff;border-bottom:1px solid #e8ebf1}.report-header a,.back-link{color:#536bd5;text-decoration:none;font-size:12px;font-weight:700}.brand{display:flex;align-items:center;gap:9px;color:#263a63!important;font-family:Manrope,sans-serif;font-size:16px!important}.brand span{display:grid;width:31px;height:31px;place-items:center;border-radius:9px;color:#fff;background:#526bd5}.content{width:min(1160px,calc(100% - 36px));margin:auto;padding:30px 0 70px}.back-link{border:0;background:transparent;padding:0;cursor:pointer}.eyebrow{margin:27px 0 8px;color:#6579cf;font-size:9px;font-weight:800;letter-spacing:1.4px}h1{margin:0;color:#202c42;font-family:Manrope,sans-serif;font-size:clamp(28px,4vw,36px)}.intro{margin:8px 0 23px;color:#7d899b;font-size:13px}.panel{border:1px solid #e7ebf2;border-radius:12px;padding:20px;background:#fff;box-shadow:0 12px 34px #23314908}.filters{display:flex;flex-wrap:wrap;align-items:end;gap:10px;padding-bottom:17px;border-bottom:1px solid #edf0f4}.filters label{display:grid;min-width:145px;gap:6px;color:#68758a;font-size:10px;font-weight:700}.filters input,.filters select{min-width:0;border:1px solid #e0e5ed;border-radius:7px;padding:9px 10px;color:#344158;background:#fff;font:inherit;font-size:11px}.primary,.secondary{border:1px solid #e0e5ed;border-radius:7px;padding:9px 12px;color:#526bd5;background:#fff;font-size:11px;font-weight:700;cursor:pointer}.primary{border-color:#526bd5;color:#fff;background:#526bd5}.secondary:disabled{opacity:.5;cursor:not-allowed}.table-wrap{overflow-x:auto;margin-top:13px}table{width:100%;border-collapse:collapse;text-align:left}th{padding:10px;color:#8993a2;background:#fafbfd;font-size:9px;text-transform:uppercase;white-space:nowrap}td{max-width:260px;padding:11px;border-top:1px solid #f0f2f6;color:#4f5c70;font-size:10px;overflow-wrap:anywhere}.empty{padding:26px;color:#8993a2;text-align:center;font-size:12px}.pagination{display:flex;align-items:center;justify-content:space-between;margin-top:14px;color:#8993a2;font-size:11px}.pagination div{display:flex;gap:7px}.error{border-radius:8px;padding:11px 13px;color:#a83e48;background:#fff0f1;font-size:12px}@media(max-width:650px){.content{width:calc(100% - 26px);padding-top:22px}.report-header{padding:0 14px}.panel{padding:14px}.filters label{flex:1 1 130px}}
</style>
