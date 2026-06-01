const VWORLD_KEY = "D38B5B37-F6D1-3BDC-8225-578F7570FB90";
const DATA_VERSION = "20260529-metrics-v2";
const SONGPA_CENTER = [37.5145, 127.1059];
const KOREA_BOUNDS = [[33.0, 124.5], [38.9, 131.9]];
const idle = window.requestIdleCallback
  ? (callback) => window.requestIdleCallback(callback, { timeout: 500 })
  : (callback) => window.setTimeout(callback, 0);

const usePalette = {
  공동주택: "#ff9f43",
  단독주택: "#ffd166",
  제2종근린생활시설: "#4e79ff",
  제1종근린생활시설: "#7be0a5",
  업무시설: "#6dc7ff",
  교육연구시설: "#bf83f4",
  노유자시설: "#f28482",
  자동차관련시설: "#84a59d",
  종교시설: "#f6bd60",
  판매시설: "#cdb4db",
  기타: "#7a879c",
  미상: "#7a879c",
};

const metricConfig = {
  dominantUse: {
    label: "건물 용도",
    description: "건물별 대표 용도를 색상으로 구분합니다.",
    type: "categorical",
    format: (value) => value || "-",
  },
  avgFloors: {
    label: "평균 층수",
    description: "건물별 평균 지상층수를 비교합니다.",
    type: "numeric",
    colors: ["#24172b", "#45245c", "#6a3290", "#9356bc", "#bf83f4"],
    format: (value) => `${Number(value || 0).toFixed(1)}층`,
  },
  households: {
    label: "세대수",
    description: "건물별 세대수 규모를 비교합니다.",
    type: "numeric",
    colors: ["#17211d", "#254233", "#317757", "#4ea176", "#7be0a5"],
    format: (value) => `${new Intl.NumberFormat("ko-KR").format(Math.round(value || 0))}세대`,
  },
  floorArea: {
    label: "연면적",
    description: "건물별 연면적 규모를 비교합니다.",
    type: "numeric",
    colors: ["#10212d", "#17384f", "#1f5c82", "#2a86be", "#6dc7ff"],
    format: (value) => `${new Intl.NumberFormat("ko-KR").format(Math.round(value || 0))}㎡`,
  },
};

const state = {
  metric: "dominantUse",
  selectedKey: null,
  baseMap: "Base",
  showBuildings: true,
  showDong: true,
  summary: null,
  buildingGeoJson: null,
  buildingMetrics: null,
  buildingRows: [],
  byKey: new Map(),
  dongGeoJson: null,
  map: null,
  tileLayer: null,
  buildingLayer: null,
  dongLayer: null,
  chart: null,
  metricStops: [],
};

const baseMapUrls = {
  Base: `https://api.vworld.kr/req/wmts/1.0.0/${VWORLD_KEY}/Base/{z}/{y}/{x}.png`,
  gray: `https://api.vworld.kr/req/wmts/1.0.0/${VWORLD_KEY}/gray/{z}/{y}/{x}.png`,
  midnight: `https://api.vworld.kr/req/wmts/1.0.0/${VWORLD_KEY}/midnight/{z}/{y}/{x}.png`,
};

function numberFormat(value) {
  return new Intl.NumberFormat("ko-KR").format(value || 0);
}

function compactNumber(value) {
  return new Intl.NumberFormat("ko-KR", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value || 0);
}

function setLoading(text) {
  document.getElementById("loadingCard").textContent = text;
}

function hideLoading() {
  document.getElementById("loadingCard").style.display = "none";
}

function loadJson(path) {
  const separator = path.includes("?") ? "&" : "?";
  return fetch(`${path}${separator}v=${DATA_VERSION}`).then((response) => {
    if (!response.ok) {
      throw new Error(`${path} 파일을 불러오지 못했습니다.`);
    }
    return response.text().then((text) => JSON.parse(text.replace(/^\uFEFF/, "")));
  });
}

function getTopUses() {
  if (state.buildingMetrics?.topUses?.length) {
    return state.buildingMetrics.topUses;
  }
  if (state.summary?.useCounts?.length) {
    return state.summary.useCounts;
  }
  const counts = new Map();
  state.buildingRows.forEach((row) => {
    const name = row.groupedUse || row.dominantUse || row.footprintUse || "미상";
    counts.set(name, (counts.get(name) || 0) + 1);
  });
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}

function initMap() {
  state.map = L.map("map", {
    zoomControl: false,
    minZoom: 7,
    maxZoom: 19,
    preferCanvas: true,
  }).setView(SONGPA_CENTER, 15);

  L.control.zoom({ position: "bottomright" }).addTo(state.map);
  state.tileLayer = L.tileLayer(baseMapUrls[state.baseMap], {
    attribution: "VWorld",
  }).addTo(state.map);
}

function buildStops(values, count = 5) {
  if (!values.length) {
    return Array.from({ length: count }, (_, index) => index + 1);
  }
  const sorted = [...values].sort((a, b) => a - b);
  return Array.from({ length: count }, (_, index) => {
    const position = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * ((index + 1) / count)));
    return sorted[position];
  });
}

function normalizeDongCode(code) {
  const text = String(code || "").trim();
  if (text.length === 10 && text.endsWith("00")) {
    return text.slice(0, 8);
  }
  return text;
}

function detectCode(props) {
  const keys = Object.keys(props);
  const exact = ["EMD_CD", "A1", "CODE", "ADM_CD", "SIG_CD", "BJCD"];
  for (const key of exact) {
    if (props[key]) {
      return String(props[key]);
    }
  }
  const fuzzy = keys.find((key) => /(_CD|CODE|BJCD)/i.test(key));
  return fuzzy ? String(props[fuzzy]) : "";
}

function detectName(props) {
  const keys = Object.keys(props);
  const exact = ["EMD_KOR_NM", "EMD_NM", "A2", "KOR_NM", "ADM_NM"];
  for (const key of exact) {
    if (props[key]) {
      return String(props[key]);
    }
  }
  const fuzzy = keys.find((key) => /(KOR|_NM|NAME)/i.test(key));
  return fuzzy ? String(props[fuzzy]) : "이름 미상";
}

function filterSongpaDong(geoJson) {
  const summaryCodes = new Set(state.summary.byDong.map((item) => normalizeDongCode(item.code)));
  return {
    ...geoJson,
    features: geoJson.features
      .map((feature) => {
        feature.properties.__dongCode = normalizeDongCode(detectCode(feature.properties));
        feature.properties.__dongName = detectName(feature.properties);
        return feature;
      })
      .filter((feature) => summaryCodes.has(feature.properties.__dongCode)),
  };
}

function prepareBuildings() {
  state.byKey.clear();
  state.buildingRows = state.buildingGeoJson.features.map((feature, index) => {
    const pnu = String(feature.properties.PNU || "");
    const metric = state.buildingMetrics?.buildings?.[pnu] || feature.properties || {};
    const key = `${pnu}-${index}`;
    const row = {
      key,
      pnu,
      dongName: String(feature.properties.addressName || "").replace("서울특별시 송파구 ", ""),
      jibun: feature.properties.jibun || "",
      footprintUse: feature.properties.footprintUse || "미상",
      dominantUse: metric.dominantUse || feature.properties.footprintUse || "미상",
      groupedUse: metric.groupedUse || feature.properties.footprintUse || "기타",
      avgFloors: Number(metric.avgFloors || 0),
      households: Number(metric.households || 0),
      floorArea: Number(metric.floorArea || 0),
      buildingCount: Number(metric.buildingCount || 0),
    };
    feature.properties.__key = key;
    feature.properties.__metric = row;
    state.byKey.set(key, row);
    return row;
  });
}

function currentNumericValues() {
  if (metricConfig[state.metric].type !== "numeric") {
    return [];
  }
  return state.buildingRows
    .map((row) => Number(row[state.metric] || 0))
    .filter((value) => Number.isFinite(value) && value > 0);
}

function getColorForNumeric(value, stops, palette) {
  for (let index = 0; index < stops.length; index += 1) {
    if (value <= stops[index]) {
      return palette[index];
    }
  }
  return palette[palette.length - 1];
}

function buildingStyle(feature) {
  const row = feature.properties.__metric;
  const isSelected = state.selectedKey === feature.properties.__key;
  if (state.metric === "dominantUse") {
    const use = row.groupedUse || "기타";
    return {
      color: isSelected ? "#fff7dd" : "rgba(255,255,255,0.08)",
      weight: isSelected ? 1.2 : 0.25,
      opacity: isSelected ? 1 : 0.18,
      fillColor: usePalette[use] || usePalette.기타,
      fillOpacity: 0.84,
    };
  }
  const value = Number(row[state.metric] || 0);
  return {
    color: isSelected ? "#fff7dd" : "rgba(255,255,255,0.08)",
    weight: isSelected ? 1.2 : 0.25,
    opacity: isSelected ? 1 : 0.18,
    fillColor: value > 0
      ? getColorForNumeric(value, state.metricStops, metricConfig[state.metric].colors)
      : "#111827",
    fillOpacity: 0.84,
  };
}

function dongStyle(feature) {
  const isSelected = state.selectedKey && state.byKey.get(state.selectedKey)?.dongName.includes(feature.properties.__dongName);
  return {
    color: isSelected ? "#fff7dd" : "#f8fafc",
    weight: isSelected ? 1.8 : 1,
    fillColor: "#000000",
    fillOpacity: state.showDong ? 0.03 : 0,
  };
}

function updateLegend() {
  const legend = document.getElementById("legendScale");
  const title = document.getElementById("legendMetricName");
  const config = metricConfig[state.metric];
  legend.innerHTML = "";
  title.textContent = config.label;

  if (config.type === "categorical") {
    [...getTopUses().slice(0, 10).map((item) => item.name), "기타"].forEach((name) => {
      const item = document.createElement("div");
      item.className = "legend-item";
      item.innerHTML = `
        <div class="legend-color" style="background:${usePalette[name] || usePalette.기타}"></div>
        <div class="legend-text">${name}</div>
      `;
      legend.appendChild(item);
    });
    return;
  }

  state.metricStops.forEach((stop, index) => {
    const item = document.createElement("div");
    item.className = "legend-item";
    item.innerHTML = `
      <div class="legend-color" style="background:${config.colors[index]}"></div>
      <div class="legend-text">${config.format(stop)}</div>
    `;
    legend.appendChild(item);
  });
}

function renderBuildingLayer() {
  if (state.buildingLayer) {
    state.map.removeLayer(state.buildingLayer);
  }
  if (!state.showBuildings) {
    return;
  }
  state.buildingLayer = L.geoJSON(state.buildingGeoJson, {
    style: buildingStyle,
    renderer: L.canvas(),
    onEachFeature: (feature, layer) => {
      layer.bindTooltip(() => {
        const row = feature.properties.__metric;
        const value = state.metric === "dominantUse"
          ? row.dominantUse
          : metricConfig[state.metric].format(row[state.metric]);
        return `
          <div class="map-tooltip">
            <strong>${row.dongName} ${row.jibun}</strong>
            <span>${metricConfig[state.metric].label}: ${value}</span>
          </div>
        `;
      }, { sticky: true, direction: "top", opacity: 1 });
      layer.on("click", () => selectBuilding(feature.properties.__key));
      layer.on("mouseover", () => {
        if (state.selectedKey !== feature.properties.__key) {
          layer.setStyle({ weight: 0.9, opacity: 0.8, color: "#ffffff" });
        }
      });
      layer.on("mouseout", () => {
        state.buildingLayer.resetStyle(layer);
      });
    },
  }).addTo(state.map);
}

function renderDongLayer() {
  if (state.dongLayer) {
    state.map.removeLayer(state.dongLayer);
  }
  if (!state.showDong) {
    return;
  }
  state.dongLayer = L.geoJSON(state.dongGeoJson, {
    style: dongStyle,
    interactive: false,
  }).addTo(state.map);
}

function updateSummaryCards() {
  const summary = state.summary.summary;
  document.getElementById("updatedAt").textContent = `갱신 시각 ${state.summary.updatedAt}`;
  document.getElementById("heroBuildingCount").textContent = `${numberFormat(state.buildingRows.length || summary.totalBuildings)}동`;
  document.getElementById("heroFloorArea").textContent = `${compactNumber(summary.totalFloorArea)}㎡`;
  document.getElementById("heroAvgFloors").textContent = `${summary.avgFloors.toFixed(1)}층`;
}

function updateMetricPanel() {
  const config = metricConfig[state.metric];
  document.getElementById("currentMetricTag").textContent = config.label;
  document.getElementById("currentMetricDescription").textContent = config.description;
  let value = "-";
  if (state.metric === "dominantUse") {
    value = getTopUses()[0]?.name || "-";
  } else if (state.metric === "avgFloors") {
    value = `${Number(state.summary?.summary?.avgFloors || 0).toFixed(1)}층`;
  } else if (state.metric === "households") {
    value = `${numberFormat(state.summary?.summary?.households || 0)}세대`;
  } else if (state.metric === "floorArea") {
    value = `${compactNumber(state.summary?.summary?.totalFloorArea || 0)}㎡`;
  }
  document.getElementById("currentMetricValue").textContent = value;
}

function metricValueText(row) {
  if (state.metric === "dominantUse") {
    return row.dominantUse || row.footprintUse || "미상";
  }
  return metricConfig[state.metric].format(row[state.metric] || 0);
}

function rankingData() {
  if (state.metric === "dominantUse") {
    return [...state.buildingRows]
      .sort((a, b) => (b.floorArea || 0) - (a.floorArea || 0))
      .slice(0, 20);
  }
  return [...state.buildingRows]
    .filter((row) => Number(row[state.metric] || 0) > 0)
    .sort((a, b) => Number(b[state.metric] || 0) - Number(a[state.metric] || 0))
    .slice(0, 20);
}

function renderRanking() {
  const list = document.getElementById("rankingList");
  list.innerHTML = "";
  const rows = rankingData();
  if (!rows.length) {
    list.innerHTML = `<div class="empty-state">표시할 값이 있는 건물이 없습니다.</div>`;
    return;
  }
  rows.forEach((row, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `ranking-item ${state.selectedKey === row.key ? "active" : ""}`;
    button.innerHTML = `
      <span class="ranking-rank">${index + 1}</span>
      <span class="ranking-name">${row.dongName} ${row.jibun}</span>
      <span class="ranking-value">${metricValueText(row)}</span>
    `;
    button.addEventListener("click", () => selectBuilding(row.key));
    list.appendChild(button);
  });
}

function renderBuildingDetail() {
  const container = document.getElementById("dongDetail");
  const row = state.byKey.get(state.selectedKey);
  if (!row) {
    container.innerHTML = `
      <h3>건물을 클릭해 선택하세요.</h3>
      <p>건물별 용도, 평균 층수, 세대수, 연면적을 바로 확인할 수 있습니다.</p>
    `;
    return;
  }
  container.innerHTML = `
    <h3>${row.dongName} ${row.jibun}</h3>
    <p>건물 외곽 단위로 선택된 객체입니다.</p>
    <div class="detail-grid">
      <div class="detail-item">
        <span>건물 용도</span>
        <strong>${row.dominantUse || row.footprintUse || "미상"}</strong>
      </div>
      <div class="detail-item">
        <span>평균 층수</span>
        <strong>${row.avgFloors.toFixed(1)}층</strong>
      </div>
      <div class="detail-item">
        <span>세대수</span>
        <strong>${numberFormat(row.households)}세대</strong>
      </div>
      <div class="detail-item">
        <span>연면적</span>
        <strong>${compactNumber(row.floorArea)}㎡</strong>
      </div>
    </div>
  `;
}

function updateChart() {
  const ctx = document.getElementById("useChart");
  if (state.chart) {
    state.chart.destroy();
  }

  if (state.metric === "dominantUse") {
    const topUses = getTopUses().slice(0, 10);
    state.chart = new Chart(ctx, {
      type: "doughnut",
      data: {
        labels: topUses.map((item) => item.name),
        datasets: [{
          data: topUses.map((item) => item.count),
          backgroundColor: topUses.map((item) => usePalette[item.name] || usePalette.기타),
          borderWidth: 0,
        }],
      },
      options: {
        maintainAspectRatio: false,
        cutout: "62%",
        plugins: {
          legend: {
            position: "bottom",
            labels: {
              color: "#cdd8f1",
              boxWidth: 10,
              boxHeight: 10,
              padding: 12,
              font: { size: 11 },
            },
          },
        },
      },
    });
    return;
  }

  const rows = rankingData().slice(0, 10).reverse();
  if (!rows.length) {
    ctx.replaceWith(ctx.cloneNode(true));
    return;
  }
  state.chart = new Chart(ctx, {
    type: "bar",
    data: {
      labels: rows.map((row) => `${row.dongName} ${row.jibun}`),
      datasets: [{
        data: rows.map((row) => Number(row[state.metric] || 0)),
        backgroundColor: metricConfig[state.metric].colors[3],
        borderRadius: 4,
      }],
    },
    options: {
      indexAxis: "y",
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
      },
      scales: {
        x: {
          ticks: { color: "#9fb0cb" },
          grid: { color: "rgba(255,255,255,0.08)" },
        },
        y: {
          ticks: { color: "#d7e1f6", font: { size: 10 } },
          grid: { display: false },
        },
      },
    },
  });
}

function findLayerByKey(key) {
  let found = null;
  if (!state.buildingLayer) {
    return null;
  }
  state.buildingLayer.eachLayer((layer) => {
    if (layer.feature?.properties?.__key === key) {
      found = layer;
    }
  });
  return found;
}

function selectBuilding(key) {
  state.selectedKey = key;
  renderBuildingLayer();
  renderDongLayer();
  renderRanking();
  renderBuildingDetail();
  const layer = findLayerByKey(key);
  if (layer) {
    state.map.fitBounds(layer.getBounds(), { padding: [60, 60], maxZoom: 18 });
  }
}

function updateEverything() {
  state.metricStops = buildStops(currentNumericValues());
  updateSummaryCards();
  updateMetricPanel();
  updateLegend();
  renderDongLayer();
  renderBuildingLayer();
  renderRanking();
  renderBuildingDetail();
  idle(updateChart);
}

async function loadBuildingData() {
  setLoading("건물 경계를 불러오는 중입니다.");
  const buildingGeoJson = await loadJson("./data/songpa-buildings-fast.geojson");
  state.buildingGeoJson = buildingGeoJson;
  state.buildingMetrics = { topUses: getTopUses() };
  prepareBuildings();
  updateEverything();

  if (state.buildingLayer) {
    state.map.fitBounds(state.buildingLayer.getBounds(), { padding: [20, 20] });
  }
  hideLoading();
}

function wireControls() {
  document.getElementById("toggleDong").addEventListener("change", (event) => {
    state.showDong = event.target.checked;
    renderDongLayer();
  });

  const buildingToggle = document.getElementById("toggleParcel");
  buildingToggle.nextElementSibling.textContent = "건물 경계";
  buildingToggle.checked = true;
  buildingToggle.addEventListener("change", (event) => {
    state.showBuildings = event.target.checked;
    renderBuildingLayer();
  });

  document.getElementById("metricButtons").addEventListener("click", (event) => {
    const button = event.target.closest("[data-metric]");
    if (!button) {
      return;
    }
    state.metric = button.dataset.metric;
    document.querySelectorAll(".metric-button").forEach((item) => item.classList.toggle("active", item === button));
    updateEverything();
  });

  document.getElementById("baseMapButtons").addEventListener("click", (event) => {
    const button = event.target.closest("[data-base]");
    if (!button) {
      return;
    }
    state.baseMap = button.dataset.base;
    document.querySelectorAll(".seg-button").forEach((item) => item.classList.toggle("active", item === button));
    state.tileLayer.setUrl(baseMapUrls[state.baseMap]);
  });

  document.getElementById("zoomSongpa").addEventListener("click", () => {
    if (state.buildingLayer) {
      state.map.fitBounds(state.buildingLayer.getBounds(), { padding: [20, 20] });
    } else {
      state.map.setView(SONGPA_CENTER, 15);
    }
  });

  document.getElementById("zoomKorea").addEventListener("click", () => {
    state.map.fitBounds(KOREA_BOUNDS);
  });
}

async function bootstrap() {
  initMap();
  wireControls();
  setLoading("기본 지도를 불러오는 중입니다.");

  const [summary, dongGeoJson] = await Promise.all([
    loadJson("./data/songpa-summary.json"),
    loadJson("./data/songpa-dong.geojson"),
  ]);

  state.summary = summary;
  state.dongGeoJson = filterSongpaDong(dongGeoJson);
  state.buildingMetrics = { topUses: getTopUses() };
  updateSummaryCards();
  updateMetricPanel();
  updateLegend();
  renderDongLayer();
  renderBuildingDetail();
  idle(updateChart);
  await loadBuildingData();
}

bootstrap().catch((error) => {
  setLoading("데이터를 불러오지 못했습니다.");
  console.error(error);
});
