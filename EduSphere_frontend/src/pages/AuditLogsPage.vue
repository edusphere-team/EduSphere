<script setup>
import { onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { requestApi } from "../services/api/client";

const router = useRouter();
const logs = ref([]);
const filters = ref({ search: "", action: "", entityType: "", dateFrom: "", dateTo: "" });
const pagination = ref({ total: 0, limit: 50, offset: 0 });
const loading = ref(false);
const errorMessage = ref("");

function url() {
  const query = new URLSearchParams({ limit: String(pagination.value.limit), offset: String(pagination.value.offset) });
  for (const [key, value] of Object.entries(filters.value)) {
    if (value) query.set(key, value);
  }
  return `/audit-logs?${query}`;
}

async function loadLogs() {
  loading.value = true;
  errorMessage.value = "";
  try {
    const { data } = await requestApi(url());
    logs.value = data.logs;
    pagination.value = data.pagination;
  } catch (error) {
    errorMessage.value = error.message || "Unable to load audit records.";
  } finally {
    loading.value = false;
  }
}

function applyFilters() {
  pagination.value.offset = 0;
  loadLogs();
}

function changePage(amount) {
  const next = pagination.value.offset + amount * pagination.value.limit;
  if (next < 0 || (amount > 0 && next >= pagination.value.total)) return;
  pagination.value.offset = next;
  loadLogs();
}

function formatSummary(summary) {
  if (!summary) return "—";
  if (typeof summary === "string") return summary;
  return Object.entries(summary).map(([key, value]) => `${key}: ${value ?? "—"}`).join(" · ");
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

onMounted(loadLogs);
</script>

<template>
  <main class="audit-page">
    <header class="audit-header"><RouterLink class="brand" to="/dashboard"><span>E</span>EduSphere</RouterLink><RouterLink to="/dashboard">Back to dashboard</RouterLink></header>
    <section class="content">
      <button class="back-link" type="button" @click="router.push({ name: 'dashboard' })">← Dashboard</button>
      <p class="eyebrow">GOVERNANCE</p>
      <h1>Audit log</h1>
      <p class="intro">Search the protected history of administrative and academic changes.</p>
      <p v-if="errorMessage" class="error" role="alert">{{ errorMessage }}</p>
      <section class="panel">
        <form class="filters" @submit.prevent="applyFilters">
          <label>Search<input v-model="filters.search" placeholder="Action, record type or ID"></label>
          <label>Action<input v-model="filters.action" maxlength="100" placeholder="e.g. transfer.approved"></label>
          <label>Entity type<input v-model="filters.entityType" maxlength="100" placeholder="e.g. student_transfer"></label>
          <label>From<input v-model="filters.dateFrom" type="date"></label>
          <label>To<input v-model="filters.dateTo" type="date"></label>
          <button class="primary">Apply filters</button>
        </form>
        <div class="table-wrap">
          <p v-if="loading" class="empty">Loading audit history…</p>
          <p v-else-if="!logs.length" class="empty">No audit records match the selected filters.</p>
          <table v-else><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Record</th><th>Summary</th></tr></thead><tbody>
            <tr v-for="log in logs" :key="log.id">
              <td>{{ formatDate(log.createdAt) }}</td>
              <td>{{ log.actorUserId ?? "System" }}</td>
              <td><strong>{{ log.action }}</strong></td>
              <td>{{ log.entityType }}<small v-if="log.entityId">#{{ log.entityId }}</small></td>
              <td class="summary">{{ formatSummary(log.summary) }}</td>
            </tr>
          </tbody></table>
        </div>
        <footer class="pagination"><span>{{ pagination.total }} records</span><div><button class="secondary" :disabled="loading || pagination.offset === 0" @click="changePage(-1)">Previous</button><button class="secondary" :disabled="loading || pagination.offset + pagination.limit >= pagination.total" @click="changePage(1)">Next</button></div></footer>
      </section>
    </section>
  </main>
</template>

<style scoped>
.audit-page{min-height:100vh;background:#f5f7fb;color:#26344c;font-family:'DM Sans','Segoe UI',sans-serif}.audit-header{height:68px;display:flex;align-items:center;justify-content:space-between;padding:0 max(20px,calc((100% - 1160px)/2));background:#fff;border-bottom:1px solid #e8ebf1}.audit-header a,.back-link{color:#536bd5;text-decoration:none;font-size:12px;font-weight:700}.brand{display:flex;align-items:center;gap:9px;color:#263a63!important;font-family:Manrope,sans-serif;font-size:16px!important}.brand span{display:grid;width:31px;height:31px;place-items:center;border-radius:9px;color:#fff;background:#526bd5}.content{width:min(1160px,calc(100% - 36px));margin:auto;padding:30px 0 70px}.back-link{border:0;background:transparent;padding:0;cursor:pointer}.eyebrow{margin:27px 0 8px;color:#6579cf;font-size:9px;font-weight:800;letter-spacing:1.4px}h1{margin:0;color:#202c42;font-family:Manrope,sans-serif;font-size:clamp(28px,4vw,36px)}.intro{margin:8px 0 23px;color:#7d899b;font-size:13px}.panel{border:1px solid #e7ebf2;border-radius:12px;padding:20px;background:#fff;box-shadow:0 12px 34px #23314908}.filters{display:flex;flex-wrap:wrap;align-items:end;gap:10px;padding-bottom:17px;border-bottom:1px solid #edf0f4}.filters label{display:grid;min-width:145px;gap:6px;color:#68758a;font-size:10px;font-weight:700}.filters input{min-width:0;border:1px solid #e0e5ed;border-radius:7px;padding:9px 10px;color:#344158;background:#fff;font:inherit;font-size:11px}.primary,.secondary{border:1px solid #e0e5ed;border-radius:7px;padding:9px 12px;color:#526bd5;background:#fff;font-size:11px;font-weight:700;cursor:pointer}.primary{border-color:#526bd5;color:#fff;background:#526bd5}.secondary:disabled{opacity:.5;cursor:not-allowed}.table-wrap{overflow-x:auto;margin-top:13px}table{width:100%;border-collapse:collapse;text-align:left}th{padding:10px;color:#8993a2;background:#fafbfd;font-size:9px;text-transform:uppercase;white-space:nowrap}td{padding:11px;border-top:1px solid #f0f2f6;color:#4f5c70;font-size:10px;vertical-align:top}td small{display:block;margin-top:4px;color:#8993a2}.summary{min-width:220px;max-width:390px;overflow-wrap:anywhere;line-height:1.5}.empty{padding:26px;color:#8993a2;text-align:center;font-size:12px}.pagination{display:flex;align-items:center;justify-content:space-between;margin-top:14px;color:#8993a2;font-size:11px}.pagination div{display:flex;gap:7px}.error{border-radius:8px;padding:11px 13px;color:#a83e48;background:#fff0f1;font-size:12px}@media(max-width:650px){.content{width:calc(100% - 26px);padding-top:22px}.audit-header{padding:0 14px}.panel{padding:14px}.filters label{flex:1 1 130px}}
</style>
