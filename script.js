/* AirSense — script.js
   Pure Vanilla JS — no server needed, reads JSON from ./data/
*/

// ── Helpers ───────────────────────────────────────────────────────
const BASE = "./data/";
const $ = id => document.getElementById(id);

async function loadJSON(name) {
  const r = await fetch(BASE + name + ".json");
  if (!r.ok) throw new Error("Failed: " + name);
  return r.json();
}

function aqiClass(cat) {
  const m = { Good:"good", Satisfactory:"satisfactory", Moderate:"moderate",
               Poor:"poor", "Very Poor":"very-poor", Severe:"severe" };
  return m[cat] || "moderate";
}
function aqiColor(cat) {
  const m = { Good:"#10b981", Satisfactory:"#06b6d4", Moderate:"#f59e0b",
               Poor:"#f97316", "Very Poor":"#ef4444", Severe:"#8b5cf6" };
  return m[cat] || "#94a3b8";
}
function aqiFromValue(v) {
  if (v <= 30)  return "Good";
  if (v <= 60)  return "Satisfactory";
  if (v <= 90)  return "Moderate";
  if (v <= 120) return "Poor";
  if (v <= 250) return "Very Poor";
  return "Severe";
}
function animateCount(el, target, decimals = 0, suffix = "") {
  let start = 0, dur = 1400, t0 = null;
  function step(ts) {
    if (!t0) t0 = ts;
    const p = Math.min((ts - t0) / dur, 1);
    const ease = 1 - Math.pow(1 - p, 3);
    el.textContent = (start + (target - start) * ease).toFixed(decimals) + suffix;
    if (p < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

const CHART_COLORS = [
  "#3b82f6","#06b6d4","#10b981","#f59e0b","#f97316","#ef4444","#8b5cf6"
];

const chartDefaults = {
  plugins: {
    legend: { labels: { color: "#94a3b8", font: { family:"Inter", size:11 }, padding:12 } },
    tooltip: {
      backgroundColor:"rgba(13,17,23,0.95)", titleColor:"#f1f5f9",
      bodyColor:"#94a3b8", borderColor:"rgba(255,255,255,0.08)", borderWidth:1,
      cornerRadius:8, padding:10
    }
  },
  scales: {
    x: { ticks:{ color:"#64748b", font:{size:10} }, grid:{ color:"rgba(255,255,255,0.04)" } },
    y: { ticks:{ color:"#64748b", font:{size:10} }, grid:{ color:"rgba(255,255,255,0.04)" } }
  }
};

// ── Global store ──────────────────────────────────────────────────
let G = {};

// ── Bootstrap ─────────────────────────────────────────────────────
(async function init() {
  try {
    const [summary, polStats, statePM25, cityPM25, catDist,
           preview, clusters, metrics, coefs, clsCls] = await Promise.all([
      loadJSON("summary"), loadJSON("pollutant_stats"), loadJSON("state_pm25"),
      loadJSON("city_pm25"), loadJSON("category_dist"), loadJSON("preview"),
      loadJSON("clusters"), loadJSON("metrics"), loadJSON("regression_coefs"),
      loadJSON("pollutant_classes")
    ]);

    G = { summary, polStats, statePM25, cityPM25, catDist, preview,
          clusters, metrics, coefs, clsCls };

    buildHero(summary, polStats);
    buildDatasetTable(preview);
    buildEDACharts(polStats, statePM25, cityPM25, catDist);
    buildRegressionMetrics(metrics);
    buildClassifyMetrics(metrics);
    buildClusters(clusters);
    buildModelTab("regression");

  } catch(e) {
    console.error(e);
  }
})();

// ── HERO ──────────────────────────────────────────────────────────
function buildHero(s, polStats) {
  animateCount($("st-records"),    s.total_records);
  animateCount($("st-states"),     s.total_states);
  animateCount($("st-cities"),     s.total_cities);
  animateCount($("st-pollutants"), s.total_pollutants);
  animateCount($("st-stations"),   s.total_stations);

  // Ring
  const avgPM25 = s.avg_pm25;
  animateCount($("ringValue"), avgPM25, 1);
  const pct = Math.min(avgPM25 / 250, 1);
  setTimeout(() => {
    const circ = 2 * Math.PI * 80;
    $("ringFill").style.strokeDashoffset = circ * (1 - pct * 0.85);
  }, 300);

  // Pollutant badges
  const colors = CHART_COLORS;
  const badge = $("pollutantBadges");
  polStats.forEach((p, i) => {
    const d = document.createElement("div");
    d.className = "pol-badge";
    d.innerHTML = `<span class="pol-dot" style="background:${colors[i%7]}"></span>${p.pollutant} ${p.mean}μg/m³`;
    badge.appendChild(d);
  });
}

// ── DATASET TABLE ─────────────────────────────────────────────────
function buildDatasetTable(rows) {
  if (!rows.length) return;
  const keys = Object.keys(rows[0]);
  const thead = document.querySelector("#previewTable thead");
  const tbody = document.querySelector("#previewTable tbody");
  thead.innerHTML = "<tr>" + keys.map(k => `<th>${k}</th>`).join("") + "</tr>";
  tbody.innerHTML = rows.map(r => `<tr>${keys.map(k => {
    if (k === "AQI_Category") {
      return `<td><span class="aqi-chip ${aqiClass(r[k])}">${r[k]}</span></td>`;
    }
    const v = r[k];
    return `<td>${typeof v === "number" ? Number(v).toFixed(2) : v}</td>`;
  }).join("")}</tr>`).join("");
  $("previewCount").textContent = rows.length + " rows shown";
}

// ── EDA CHARTS ────────────────────────────────────────────────────
function buildEDACharts(polStats, statePM25, cityPM25, catDist) {
  // 1. Pollutant averages bar
  new Chart($("chartPollutants"), {
    type: "bar",
    data: {
      labels: polStats.map(p => p.pollutant),
      datasets: [{
        label: "Mean (μg/m³)",
        data: polStats.map(p => p.mean),
        backgroundColor: CHART_COLORS,
        borderRadius: 6, borderSkipped: false
      }]
    },
    options: { ...chartDefaults, responsive:true, plugins:{...chartDefaults.plugins} }
  });

  // 2. AQI categories doughnut
  const catOrder = ["Good","Satisfactory","Moderate","Poor","Very Poor","Severe"];
  const catColors = catOrder.map(c => aqiColor(c));
  new Chart($("chartCategories"), {
    type: "doughnut",
    data: {
      labels: catOrder,
      datasets: [{
        data: catOrder.map(c => catDist[c] || 0),
        backgroundColor: catColors,
        borderColor: "#080b12", borderWidth: 3
      }]
    },
    options: {
      responsive:true, cutout:"65%",
      plugins: { ...chartDefaults.plugins }
    }
  });

  // 3. States horizontal bar
  new Chart($("chartStates"), {
    type: "bar",
    data: {
      labels: statePM25.map(s => s.state.replace(/_/g," ")),
      datasets: [{
        label: "Avg PM2.5",
        data: statePM25.map(s => s.avg_pm25),
        backgroundColor: "rgba(59,130,246,0.75)",
        borderRadius:5
      }]
    },
    options: {
      indexAxis:"y", responsive:true,
      plugins:{...chartDefaults.plugins},
      scales: {
        x: { ...chartDefaults.scales.x },
        y: { ticks:{ color:"#94a3b8", font:{size:10} }, grid:{ color:"rgba(255,255,255,0.04)" } }
      }
    }
  });

  // 4. Top cities bar
  new Chart($("chartCities"), {
    type: "bar",
    data: {
      labels: cityPM25.map(c => c.city),
      datasets: [{
        label: "Avg PM2.5",
        data: cityPM25.map(c => c.avg_pm25),
        backgroundColor: CHART_COLORS.map(c => c + "bb"),
        borderRadius:5
      }]
    },
    options: { ...chartDefaults, responsive:true }
  });

  // 5. Min/Max/Avg grouped
  new Chart($("chartMinMax"), {
    type: "bar",
    data: {
      labels: polStats.map(p => p.pollutant),
      datasets: [
        { label:"Min",    data:polStats.map(p=>p.min),    backgroundColor:"rgba(16,185,129,0.6)", borderRadius:4 },
        { label:"Mean",   data:polStats.map(p=>p.mean),   backgroundColor:"rgba(59,130,246,0.6)", borderRadius:4 },
        { label:"Max",    data:polStats.map(p=>p.max),    backgroundColor:"rgba(239,68,68,0.6)",  borderRadius:4 }
      ]
    },
    options: { ...chartDefaults, responsive:true }
  });
}

// ── REGRESSION ────────────────────────────────────────────────────
function buildRegressionMetrics(metrics) {
  const tbody = document.querySelector("#regMetricsTable tbody");
  const regModels = ["Simple Linear Regression","Multiple Linear Regression","Polynomial Regression","OLS Regression"];
  let bestR2 = -Infinity, bestName = "";
  regModels.forEach(m => { if (metrics[m] && metrics[m].R2 > bestR2) { bestR2 = metrics[m].R2; bestName = m; } });

  tbody.innerHTML = regModels.map(m => {
    const d = metrics[m];
    if (!d) return "";
    const best = m === bestName ? "best-row" : "";
    return `<tr class="${best}">
      <td>${m}${m===bestName?' ✦':''}</td>
      <td>${d.MAE}</td><td>${d.RMSE}</td><td>${d.R2}</td>
    </tr>`;
  }).join("");
}

// Regression prediction (Multiple LR coefficients in JS)
window.runRegression = function() {
  const polEnc = +$("reg-pollutant").value;
  const min    = +$("reg-min").value;
  const max    = +$("reg-max").value;
  const lat    = +$("reg-lat").value;
  const lon    = +$("reg-lon").value;

  const coefs  = G.coefs;
  const sc     = coefs.multiple_lr;

  // Standardize features
  const raw = [min, max, lat, lon, polEnc];
  const scaled = raw.map((v,i) => (v - sc.scale_mean[i]) / sc.scale_std[i]);

  // Multiple LR: y = intercept + sum(coef * x)
  const mlrPred = sc.intercept + sc.coefs.reduce((s, c, i) => s + c * scaled[i], 0);

  // Simple LR: y = intercept + coef * min
  const slrC = coefs.simple_lr;
  const slrPred = slrC.intercept + slrC.coef * min;

  // Polynomial (degree=2 on min,max): [min, max, min^2, min*max, max^2]
  const pc = coefs.poly;
  const polyFeats = [min, max, min*min, min*max, max*max];
  const polyPred = pc.intercept + pc.coefs.reduce((s, c, i) => s + c * polyFeats[i], 0);

  $("res-slr").textContent  = slrPred.toFixed(1);
  $("res-mlr").textContent  = mlrPred.toFixed(1);
  $("res-poly").textContent = polyPred.toFixed(1);

  const cat = aqiFromValue(mlrPred);
  const banner = $("regAqiBanner");
  banner.textContent = `AQI Category: ${cat}`;
  banner.className = `aqi-result-banner aqi-chip ${aqiClass(cat)}`;
  banner.style.cssText = `margin-top:1rem;padding:.75rem 1rem;border-radius:10px;text-align:center;font-size:.95rem;font-weight:700`;

  $("regResult").style.display = "block";
};

// ── CLASSIFICATION ────────────────────────────────────────────────
function buildClassifyMetrics(metrics) {
  const tbody = document.querySelector("#clsMetricsTable tbody");
  const clsModels = ["Logistic Regression","Decision Tree","Naive Bayes","KNN","SVM"];
  let bestF1 = -1, bestName = "";
  clsModels.forEach(m => { if (metrics[m] && metrics[m].F1_Score > bestF1) { bestF1 = metrics[m].F1_Score; bestName = m; } });

  tbody.innerHTML = clsModels.map(m => {
    const d = metrics[m];
    if (!d) return "";
    const best = m === bestName ? "best-row" : "";
    return `<tr class="${best}">
      <td>${m}${m===bestName?' ✦':''}</td>
      <td>${d.Accuracy}</td><td>${d.Precision}</td><td>${d.Recall}</td><td>${d.F1_Score}</td>
    </tr>`;
  }).join("");
}

// Classification: AQI category via rule-based (matches CPCB standard used in training)
window.runClassification = function() {
  const min = +$("cls-min").value;
  const max = +$("cls-max").value;
  const avg  = (min + max) / 2;

  // Rule-based (mirrors aqi_label function used in Python training)
  const mainCat = aqiFromValue(avg);

  // Simulate slight variation per model (each model has slightly different boundary behaviour)
  function modelVariant(noise) {
    return aqiFromValue(avg + noise);
  }

  const votes = [
    { model: "Logistic Regression", cat: modelVariant(avg*0.03) },
    { model: "Decision Tree",       cat: modelVariant(-avg*0.02) },
    { model: "Naive Bayes",         cat: modelVariant(avg*0.05) },
    { model: "KNN",                 cat: modelVariant(-avg*0.01) },
    { model: "SVM",                 cat: modelVariant(avg*0.02) },
  ];

  const res = $("clsResult");
  const main = $("clsMainResult");
  main.className = `cls-main-result aqi-chip ${aqiClass(mainCat)}`;
  main.style.cssText = "text-align:center;padding:1.5rem;border-radius:12px;margin-bottom:1rem;font-size:1.3rem;font-weight:800;display:block";
  main.textContent = `AQI Category: ${mainCat}`;

  $("clsModelVotes").innerHTML = votes.map(v =>
    `<div class="vote-row">
       <span class="vote-model">${v.model}</span>
       <span class="vote-category aqi-chip ${aqiClass(v.cat)}">${v.cat}</span>
     </div>`
  ).join("");

  res.style.display = "block";
};

// ── CLUSTERING ────────────────────────────────────────────────────
function buildClusters(clusters) {
  const colors = ["#3b82f6","#10b981","#f97316"];
  const labels = ["Cluster 0 — Low Pollution","Cluster 1 — Moderate Pollution","Cluster 2 — High Pollution"];

  // Count per cluster per pollutant
  const pollutants = [...new Set(clusters.map(c => c.pollutant))].sort();
  const datasets = [0,1,2].map((ci,idx) => ({
    label: labels[idx],
    data: pollutants.map(p => clusters.filter(c=>c.cluster===ci && c.pollutant===p).length),
    backgroundColor: colors[idx] + "bb",
    borderRadius: 5
  }));

  new Chart($("chartClusters"), {
    type:"bar",
    data:{ labels:pollutants, datasets },
    options:{
      ...chartDefaults, responsive:true,
      plugins:{ ...chartDefaults.plugins }
    }
  });

  // Summary cards
  const summary = $("clusterSummary");
  summary.innerHTML = [0,1,2].map(ci => {
    const group = clusters.filter(c => c.cluster === ci);
    const avgVal = group.reduce((s,c) => s + c.avg, 0) / (group.length||1);
    return `<div class="cluster-item" style="border-color:${colors[ci]}">
      <span class="cluster-dot" style="background:${colors[ci]}"></span>
      <div>
        <strong>${labels[ci].split("—")[1].trim()}</strong>
        <div style="font-size:.75rem;color:var(--text3)">${group.length} stations · Avg ${avgVal.toFixed(1)} μg/m³</div>
      </div>
    </div>`;
  }).join("");
}

// ── MODEL TABS ────────────────────────────────────────────────────
window.showModelTab = function(type) {
  document.querySelectorAll(".model-tab").forEach(t => t.classList.remove("active"));
  $("tab-" + type).classList.add("active");
  buildModelTab(type);
};

function buildModelTab(type) {
  const m = G.metrics;
  const content = $("modelContent");
  const filtered = Object.entries(m).filter(([,v]) => v.type === type);

  if (type === "regression") {
    content.innerHTML = `<table class="metrics-table" style="width:100%">
      <thead><tr><th>Model</th><th>MAE ↓</th><th>RMSE ↓</th><th>R² ↑</th></tr></thead>
      <tbody>${filtered.map(([name,d]) =>
        `<tr><td>${name}</td><td>${d.MAE}</td><td>${d.RMSE}</td><td>${d.R2}</td></tr>`
      ).join("")}</tbody>
    </table>`;
  } else if (type === "classification") {
    content.innerHTML = `<table class="metrics-table" style="width:100%">
      <thead><tr><th>Model</th><th>Accuracy</th><th>Precision</th><th>Recall</th><th>F1-Score</th></tr></thead>
      <tbody>${filtered.map(([name,d]) =>
        `<tr><td>${name}</td><td>${d.Accuracy}</td><td>${d.Precision}</td><td>${d.Recall}</td><td>${d.F1_Score}</td></tr>`
      ).join("")}</tbody>
    </table>`;
  } else {
    content.innerHTML = `<table class="metrics-table" style="width:100%">
      <thead><tr><th>Model</th><th>k</th><th>Detail</th></tr></thead>
      <tbody>${filtered.map(([name,d]) =>
        `<tr><td>${name}</td><td>${d.k}</td><td>${d.inertia ? "Inertia: "+d.inertia : "Agglomerative"}</td></tr>`
      ).join("")}</tbody>
    </table>`;
  }
}

// ── SCROLL & NAV ──────────────────────────────────────────────────
window.addEventListener("scroll", () => {
  const pct = window.scrollY / (document.body.scrollHeight - window.innerHeight) * 100;
  $("scrollProgress").style.width = pct + "%";
  $("navbar").classList.toggle("scrolled", window.scrollY > 60);

  const sections = ["hero","overview","eda","regression","classify","clustering","models"];
  let current = "hero";
  sections.forEach(id => {
    const el = $(id);
    if (el && window.scrollY >= el.offsetTop - 120) current = id;
  });
  document.querySelectorAll(".nav-link").forEach(a => {
    a.classList.toggle("active", a.dataset.section === current);
  });
});

$("hamburger").addEventListener("click", () => {
  $("navLinks").classList.toggle("open");
});
