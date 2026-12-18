// Teichopolitics map: border barriers shown by the year they were built.

// Colour by construction type (see constructionClass)
const CONSTRUCTION_COLORS = {
  concrete: "#d62728", // concrete, stone or brick wall
  steel: "#f58518",    // steel, metal or mesh fence
  wire: "#9d6bff",     // barbed or razor wire
  earth: "#00a676",    // earthwork, sand berm, trench
  mixed: "#fff08a",    // sections built differently, e.g. concrete wall with fenced sections
  unknown: "#0b63ce",  // not documented
  historical: "#00838f", // historical walls, no longer used as borders
};
// The pale yellow gets a thin outline in a darker shade of its own hue, so it stays visible on light maps
const CASING_COLORS = { mixed: "#a67c00" };
const MATERIALS = [
  ["concrete", /concrete|stone|brick|block|blast/],
  ["earth", /\bsand\b|berm|dune|rammed|turf|earth|trench|ditch/],
  ["steel", /steel|mesh|bollard|palisade|electronic|metal/],
  ["wire", /wire|razor|barbed|concertina|blade/],
];
const CASING_EXTRA = 2;
// Wider gaps on pale dotted lines, so the dark outlines of neighbouring dots do not merge into a solid line
const dottedDash = (cased) => (cased ? "2 9" : "2 6");

// Sort a barrier into a construction class from its free-text construction field
function constructionClass(p) {
  if (p.construction_class) return p.construction_class; // set by hand for mixed construction and a few exceptions
  const c = (p.construction || "").toLowerCase();
  // The material named first is the main structure; anything added to it does not change the class
  let cls = "unknown", at = Infinity;
  for (const [name, pattern] of MATERIALS) {
    const i = c.search(pattern);
    if (i >= 0 && i < at) { at = i; cls = name; }
  }
  return cls;
}

// A darker copy drawn under a pale line or dot; it stays slightly wider through every restyle
function asCasing(path) {
  const set = path.setStyle;
  path.setStyle = function (s) {
    return set.call(this, s.weight ? { ...s, weight: s.weight + CASING_EXTRA } : s);
  };
  return path;
}
function casingFor(item, style, weight) {
  // style.color is already the outline colour
  if (!item.casing) item.casing = asCasing(L.polyline(item.latlngs, { ...style }));
  item.casing.setStyle({ weight });
  return item.casing;
}

function dotStyle(color, radius) {
  return { radius, color: "#fff", weight: 2, fillColor: color, fillOpacity: 1 };
}

// Phones (upright or on their side): the legend and the layer box start folded into small buttons
const SMALL_SCREEN = window.matchMedia("(max-width: 700px), (max-height: 500px)").matches;
const map = L.map("map", { worldCopyJump: true }).setView([30, 20], SMALL_SCREEN ? 2 : 3);

// Base maps (all free, attribution required)
// Roads, railways and rivers (Natural Earth, simplified). Major lines load at start; secondary lines load once you zoom past 6
const NET = {
  roads: { light: "#a3a39a", dark: "#6a6a72" },
  railways: { light: "#8f8f88", dark: "#7a7a84" },
  rivers: { light: "#6fa8cc", dark: "#4f88aa" },
};
const networkLayers = []; // { kind, tier, layer }
function networkStyle(kind, tier) {
  const mode = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  return {
    color: NET[kind][mode],
    weight: kind === "rivers" ? (tier === 1 ? 1.2 : 0.8) : tier === 1 ? 1 : 0.6,
    dashArray: kind === "railways" ? "4 3" : null,
    opacity: 0.9,
  };
}
function loadNetwork(kind, label, tier) {
  fetch(`data/networks/${kind}-${label}.json`)
    .then((r) => r.json())
    .then((fc) => {
      const layer = L.geoJSON(fc, { style: () => networkStyle(kind, tier), interactive: false, pane: "networks" });
      networkLayer.addLayer(layer);
      networkLayers.push({ kind, tier, layer });
      layer.setStyle({ opacity: map.getZoom() >= (tier === 1 ? 5 : 7) ? 0.9 : 0 });
    });
}
// Dotted connectors join each piece to its nearest piece within 5 km, so gaps between pieces read as gaps.
// Skipped for walls with many pieces, to keep the page responsive.
function connectorsFor(pieces) {
  if (pieces.length < 2 || pieces.length > 300) return [];
  const out = [];
  const seen = new Set();
  pieces.forEach((a, i) => {
    const endsA = [a.latlngs[0], a.latlngs[a.latlngs.length - 1]];
    let best = null;
    pieces.forEach((b, j) => {
      if (i === j) return;
      const endsB = [b.latlngs[0], b.latlngs[b.latlngs.length - 1]];
      for (const ea of endsA) {
        for (const eb of endsB) {
          const d = map.distance(ea, eb) / 1000;
          if (d > 0.05 && d <= 5 && (!best || d < best.d)) best = { d, from: ea, to: eb, j };
        }
      }
    });
    if (best) {
      const key = [i, best.j].sort().join("-");
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ latlngs: [best.from, best.to], minKm: Math.min(a.km, pieces[best.j].km), line: null });
      }
    }
  });
  return out;
}

// Walls traced in many pieces (e.g. the Great Wall) show only the pieces long enough for the current zoom
function refreshPieces(group) {
  if (!group.pieces) return;
  // Every piece stays visible; only the thickness changes with zoom
  const zoom = map.getZoom();
  const weight = zoom >= 8 ? 5 : zoom >= 6 ? 4 : 3;
  group.clearLayers();
  if (group.cased) {
    for (const p of group.pieces) group.addLayer(casingFor(p, { ...group.style, color: group.casingColor }, weight));
    for (const c of group.connectors || []) group.addLayer(casingFor(c, { ...group.style, color: group.casingColor, dashArray: dottedDash(true) }, Math.max(2, weight - 1)));
  }
  for (const p of group.pieces) {
    if (!p.line) p.line = L.polyline(p.latlngs, { ...group.style });
    p.line.setStyle({ weight });
    group.addLayer(p.line);
  }
  for (const c of group.connectors || []) {
    if (!c.line) c.line = L.polyline(c.latlngs, { ...group.style, dashArray: dottedDash(group.cased) });
    c.line.setStyle({ weight: Math.max(2, weight - 1) });
    group.addLayer(c.line);
  }
}
map.on("zoomend", () => barriers.forEach((b) => refreshPieces(b.layer)));

let secondaryLoaded = false;
function loadSecondaryNetworks() {
  if (secondaryLoaded) return;
  secondaryLoaded = true;
  loadNetwork("roads", "secondary", 2);
  loadNetwork("railways", "secondary", 2);
  loadNetwork("rivers", "secondary", 2);
}

// Street map: country shapes in the page's own colours. Drawn here, so it carries no names of its own
// Shapes that cross the 180° meridian (Russia's far east, Antarctica, Fiji) would be drawn
// as bands across the whole map. Unwrapping each ring keeps it continuous instead.
function unwrapRing(ring) {
  const out = [];
  let shift = 0;
  let prev = null;
  for (const [lon, lat] of ring) {
    if (prev !== null) {
      if (lon + shift - prev > 180) shift -= 360;
      else if (lon + shift - prev < -180) shift += 360;
    }
    out.push([lon + shift, lat]);
    prev = lon + shift;
  }
  return out;
}
function unwrapFeatures(fc) {
  for (const f of fc.features) {
    const g = f.geometry;
    if (g.type === "Polygon") g.coordinates = g.coordinates.map(unwrapRing);
    if (g.type === "MultiPolygon") g.coordinates = g.coordinates.map((poly) => poly.map(unwrapRing));
  }
  return fc;
}

const LAND = {
  light: { sea: "#dbe4ea", fill: "#f2f2ef", stroke: "#bdbdb6" },
  dark: { sea: "#0f141b", fill: "#2a2a31", stroke: "#4a4a55" },
};
// The "Map" land shapes sit in their own low pane, so overlays such as the deprivation layer draw above them
map.createPane("land");
map.getPane("land").style.zIndex = 250;
const landLayer = L.geoJSON(null, { pane: "land", style: { fillColor: LAND.light.fill, fillOpacity: 1, color: LAND.light.stroke, weight: 0.6 } });
function applyLandStyle() {
  const t = document.documentElement.dataset.theme === "dark" ? LAND.dark : LAND.light;
  landLayer.setStyle({ fillColor: t.fill, color: t.stroke, fillOpacity: 1, weight: 0.6 });
  map.getContainer().style.background = t.sea;
  networkLayers.forEach(({ kind, tier, layer }) => layer.setStyle(networkStyle(kind, tier)));
}

const baseLayers = {
  "Map": landLayer,
  // Shaded relief has no place names, so only the labels on this page appear
  "Terrain": L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 13,
    className: "terrain-tiles",
    attribution: "Tiles &copy; Esri",
  }),
  "Satellite": L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
    maxZoom: 19,
    className: "satellite-tiles",
    attribution: "Tiles &copy; Esri, Maxar, Earthstar Geographics",
  }),
};
baseLayers["Terrain"].addTo(map);

// Legend on the map: what the colours and line styles mean
// Neighbourhood themes around Northern Ireland's peace walls: one shown at a time, each with its own colour scale.
// "sa" = Small Areas (NIMDM 2017, income); "dz" = Data Zones (Census 2021)
const THEMES = {
  income: { region: "ni", label: "Income: residents on low income (2015/16)", src: "sa", field: "low_income_pct", breaks: [10, 15, 20, 30],
    colors: ["#fef0d9", "#fdcc8a", "#fc8d59", "#e34a33", "#b30000"],
    note: "Share of residents in households below 60% of the Northern Ireland median equivalised income, April 2015 to March 2016. The median was £24,253 a year, so the low-income line is about £280 a week" },
  unemp: { region: "ni", label: "Employment: unemployment rate (2021)", src: "dz", field: "unemp", breaks: [3, 5, 8, 12],
    colors: ["#feedde", "#fdbe85", "#fd8d3c", "#e6550d", "#a63603"],
    note: "Unemployed residents as a share of the economically active aged 16+" },
  prof: { region: "ni", label: "Occupations: managerial and professional (2021)", src: "dz", field: "prof", breaks: [15, 25, 35, 45],
    colors: ["#eff3ff", "#bdd7e7", "#6baed6", "#3182bd", "#08519c"],
    note: "Share of residents aged 16+ (excluding students) in managerial, administrative and professional occupations" },
  community: { region: "ni", label: "Community background: Catholic / Protestant (2021)", src: "dz", field: "cath_share", breaks: [20, 40, 60, 80],
    colors: ["#5e3c99", "#b2abd2", "#ececec", "#80cdc1", "#018571"],
    labels: ["Over 80% Protestant background", "60–80% Protestant", "Mixed (40–60%)", "60–80% Catholic", "Over 80% Catholic background"],
    note: "Religion or religion brought up in, among residents of Catholic or Protestant background" },
  minority: { region: "ni", label: "Ethnic minorities: residents not White (2021)", src: "dz", field: "minority", breaks: [1, 3, 6, 10],
    colors: ["#edf8e9", "#bae4b3", "#74c476", "#31a354", "#006d2c"],
    note: "Share of residents who are not of White ethnic group; the White share is the rest (100% minus this figure)" },
  british: { region: "ni", label: "National identity: British only (2021)", src: "dz", field: "british", breaks: [10, 25, 40, 55],
    colors: ["#f2f0f7", "#cbc9e2", "#9e9ac8", "#756bb1", "#54278f"],
    note: "Share of residents whose only national identity is British" },
  irish: { region: "ni", label: "National identity: Irish only (2021)", src: "dz", field: "irish", breaks: [10, 25, 40, 55],
    colors: ["#edf8e9", "#bae4b3", "#74c476", "#31a354", "#006d2c"],
    note: "Share of residents whose only national identity is Irish" },
  ni_only: { region: "ni", label: "National identity: Northern Irish only (2021)", src: "dz", field: "ni", breaks: [10, 15, 20, 25],
    colors: ["#fff5eb", "#fdd0a2", "#fd8d3c", "#d94801", "#8c2d04"],
    note: "Share of residents whose only national identity is Northern Irish" },
  no_background: { region: "ni", label: "Community background: none (2021)", src: "dz", field: "none", breaks: [5, 10, 20, 30],
    colors: ["#f7f7f7", "#cccccc", "#969696", "#636363", "#252525"],
    note: "Share of residents with no religion who were not brought up in one" },
  crime: { region: "ni", label: "Crime: recorded crime per 1,000 residents (2025–26)", src: "dz", field: "crime_rate", unit: "per 1,000", breaks: [25, 50, 100, 200],
    colors: ["#fee5d9", "#fcae91", "#fb6a4a", "#de2d26", "#a50f15"], labels: ["Under 25", "25–50", "50–100", "100–200", "200 and over (per 1,000 residents)"],
    note: "Crimes recorded by the PSNI from October 2025 to September 2026, excluding anti-social behaviour, per 1,000 residents (Census 2021). Locations are snapped to anonymous points near where the crime happened, and areas with shops, pubs or few residents (such as the city centre) have high rates because crimes there involve visitors", source: "PSNI via police.uk" },
  violent: { region: "ni", label: "Crime: violence and sexual offences per 1,000 residents (2025–26)", src: "dz", field: "violent_rate", unit: "per 1,000", breaks: [10, 25, 50, 100],
    colors: ["#fee5d9", "#fcae91", "#fb6a4a", "#de2d26", "#a50f15"], labels: ["Under 10", "10–25", "25–50", "50–100", "100 and over (per 1,000 residents)"],
    note: "Violence and sexual offences recorded by the PSNI, October 2025 to September 2026, per 1,000 residents. Same caveats on locations and on areas with few residents", source: "PSNI via police.uk" },
  asb: { region: "ni", label: "Anti-social behaviour incidents per 1,000 residents (2025–26)", src: "dz", field: "asb_rate", unit: "per 1,000", breaks: [10, 25, 50, 100],
    colors: ["#f2f0f7", "#cbc9e2", "#9e9ac8", "#756bb1", "#54278f"], labels: ["Under 10", "10–25", "25–50", "50–100", "100 and over (per 1,000 residents)"],
    note: "Anti-social behaviour incidents reported to the PSNI, October 2025 to September 2026, per 1,000 residents. Same caveats on locations and on areas with few residents", source: "PSNI via police.uk" },
  routine: { region: "ni", label: "Occupations: semi-routine and routine (2021)", src: "dz", field: "routine", breaks: [20, 30, 40, 50],
    colors: ["#fef0d9", "#fdcc8a", "#fc8d59", "#e34a33", "#b30000"],
    note: "Share of residents aged 16+ (excluding students) in semi-routine and routine occupations" },
  us_income: { region: "us", label: "Income: median household income (2020–24)", src: "us", field: "income", breaks: [40000, 60000, 80000, 110000],
    colors: ["#b30000", "#e34a33", "#fc8d59", "#fdcc8a", "#fef0d9"],
    labels: ["Under $40,000", "$40,000–60,000", "$60,000–80,000", "$80,000–110,000", "$110,000 and over"],
    note: "Median household income in 2024 dollars, by census tract", source: "U.S. Census Bureau, ACS 2020–2024" },
  us_poverty: { region: "us", label: "Income: people below the poverty line (2020–24)", src: "us", field: "poverty", breaks: [10, 20, 30, 40],
    colors: ["#fef0d9", "#fdcc8a", "#fc8d59", "#e34a33", "#b30000"],
    note: "Share of people below the federal poverty line", source: "U.S. Census Bureau, ACS 2020–2024" },
  us_unemp: { region: "us", label: "Employment: unemployment rate (2020–24)", src: "us", field: "unemp", breaks: [3, 5, 8, 12],
    colors: ["#feedde", "#fdbe85", "#fd8d3c", "#e6550d", "#a63603"],
    note: "Unemployed as a share of the civilian labour force", source: "U.S. Census Bureau, ACS 2020–2024" },
  us_employed: { region: "us", label: "Employment rate: residents in work (2020–24)", src: "us", field: "employed", breaks: [50, 55, 60, 65],
    colors: ["#fee5d9", "#fcae91", "#c7e9c0", "#74c476", "#238b45"],
    note: "Employed civilians as a share of residents aged 16 and over. Same colour scale as the Mexican side, which counts residents aged 12 and over, in March 2020", source: "U.S. Census Bureau, ACS 2020–2024" },
  us_hisp: { region: "us", label: "Ethnicity: Hispanic or Latino residents (2020–24)", src: "us", field: "hisp", breaks: [20, 40, 60, 80],
    colors: ["#f2f0f7", "#cbc9e2", "#9e9ac8", "#756bb1", "#54278f"],
    note: "Share of residents who are Hispanic or Latino, of any race", source: "U.S. Census Bureau, ACS 2020–2024" },
  us_foreign: { region: "us", label: "Migration: foreign-born residents (2020–24)", src: "us", field: "foreign", breaks: [10, 20, 30, 40],
    colors: ["#edf8e9", "#bae4b3", "#74c476", "#31a354", "#006d2c"],
    note: "Share of residents born outside the United States", source: "U.S. Census Bureau, ACS 2020–2024" },
  us_spanish: { region: "us", label: "Language: Spanish spoken at home (2020–24)", src: "us", field: "spanish", breaks: [20, 40, 60, 80],
    colors: ["#eff3ff", "#bdd7e7", "#6baed6", "#3182bd", "#08519c"],
    note: "Share of people aged 5 and over who speak Spanish at home", source: "U.S. Census Bureau, ACS 2020–2024" },
  us_religion: { region: "us", label: "Religion: Catholic adherents, by county (2020)", src: "county", field: "catholic", breaks: [15, 25, 35, 45],
    colors: ["#f7f4f9", "#d4b9da", "#c994c7", "#dd1c77", "#980043"],
    note: "Adherents counted by congregations, as a share of county population. The US census does not ask about religion, so this is by county", source: "U.S. Religion Census 2020" },
  mx_unemp: { region: "mx", label: "Employment: unemployment rate (2020)", src: "mxageb", field: "unemp", breaks: [1, 2, 3, 5],
    colors: ["#feedde", "#fdbe85", "#fd8d3c", "#e6550d", "#a63603"],
        note: "Unemployed as a share of the economically active. The census measure runs lower than INEGI's labour survey. Urban areas (AGEB) drawn over whole municipalities", source: "INEGI, Census 2020" },
  mx_employed: { region: "mx", label: "Employment rate: residents in work (2020)", src: "mxageb", field: "employed", breaks: [50, 55, 60, 65],
    colors: ["#fee5d9", "#fcae91", "#c7e9c0", "#74c476", "#238b45"],
    note: "Employed residents as a share of those aged 12 and over, March 2020. Same colour scale as the US side, which counts residents aged 16 and over. Urban areas (AGEB) drawn over whole municipalities", source: "INEGI, Census 2020" },
  mx_cath: { region: "mx", label: "Religion: Catholic (2020)", src: "mxageb", field: "cath", breaks: [50, 60, 70, 80],
    colors: ["#f7f4f9", "#d4b9da", "#c994c7", "#dd1c77", "#980043"],
    note: "Share of residents who are Catholic. Urban areas (AGEB) drawn over whole municipalities", source: "INEGI, Census 2020" },
  mx_prot: { region: "mx", label: "Religion: Protestant or evangelical (2020)", src: "mxageb", field: "prot", breaks: [10, 15, 20, 25],
    colors: ["#eff3ff", "#bdd7e7", "#6baed6", "#3182bd", "#08519c"],
    note: "Share of residents who are Protestant or evangelical. Urban areas (AGEB) drawn over whole municipalities", source: "INEGI, Census 2020" },
  mx_none: { region: "mx", label: "Religion: no religion (2020)", src: "mxageb", field: "none", breaks: [10, 15, 20, 30],
    colors: ["#f7f7f7", "#cccccc", "#969696", "#636363", "#252525"],
    note: "Share of residents with no religion. Urban areas (AGEB) drawn over whole municipalities", source: "INEGI, Census 2020" },
  mx_born: { region: "mx", label: "Migration: born in another state (2020)", src: "mxageb", field: "born", breaks: [15, 25, 35, 45],
    colors: ["#edf8e9", "#bae4b3", "#74c476", "#31a354", "#006d2c"],
    note: "Share of residents born in another Mexican state. Urban areas (AGEB) drawn over whole municipalities", source: "INEGI, Census 2020" },
};
// Belfast by ward (1993 boundaries, as used for the 2001 and 2011 censuses), 1971–2021, for the side-by-side maps only: one theme per indicator and census year,
// with the same colour scale in every year so that years can be compared
const WARD_YEARS = ["1971", "1981", "1991", "2001", "2011", "2021"];
const WARD_INDICATORS = {
  cath_share: { label: "Religion: Catholic share", breaks: [20, 40, 60, 80], colors: THEMES.community.colors,
    labels: ["Over 80% Protestant", "60–80% Protestant", "Mixed (40–60%)", "60–80% Catholic", "Over 80% Catholic"],
    note: "Catholics as a share of people stating Catholic or Protestant. 1981 is understated in West Belfast (census boycott)" },
  not_stated: { label: "Religion: not stated or none", breaks: [5, 10, 15, 20], colors: THEMES.no_background.colors, note: "Share of residents not stating a religion (or, in 1991 and 2001, stating none)" },
  male_unemp: { label: "Jobs: male unemployment", breaks: [10, 20, 30, 40], colors: THEMES.unemp.colors, note: "Unemployed men as a share of economically active men" },
  public_rent: { label: "Housing: renting from a public body", breaks: [10, 25, 50, 75], colors: ["#f7fbff", "#c6dbef", "#6baed6", "#2171b5", "#08306b"], note: "Share of households renting from a public body (2001: Housing Executive only)" },
  owner: { label: "Housing: owner-occupied", breaks: [25, 40, 55, 70], colors: THEMES.prof.colors, note: "Share of households owning their home" },
  no_car: { label: "Housing: households without a car", breaks: [30, 45, 60, 75], colors: THEMES.income.colors, note: "Share of households with no car" },
  per_room: { label: "Housing: people per room", breaks: [0.5, 0.6, 0.7, 0.8], colors: THEMES.routine.colors, unit: "people per room",
    labels: ["Under 0.5", "0.5–0.6", "0.6–0.7", "0.7–0.8", "0.8 and over people per room"], note: "Residents in households divided by rooms (2001 counts kitchens, so slightly lower by definition)" },
  moved_1yr: { label: "Migration: moved home in the past year", breaks: [5, 8, 11, 15], colors: THEMES.minority.colors, note: "Share of residents who changed address in the past year (2001 also counts moves from outside the UK)" },
};
Object.entries(WARD_INDICATORS).forEach(([k, ind]) => WARD_YEARS.forEach((y) => {
  THEMES[`bw_${k}_${y}`] = { region: "ni", compareOnly: true, group: `Belfast by ward, 1971–2021 · ${ind.label}`, label: `Belfast wards, ${y} · ${ind.label}`, series: `bw_${k}`, year: y,
    src: "bw", field: `${k}_${y}`, breaks: ind.breaks, colors: ind.colors, labels: ind.labels, unit: ind.unit, note: `${ind.note}. ${y}, 1993 ward boundaries${y === "2021" ? " (2021 data zones given to the ward covering most of each; Cherryvalley has none)" : ""}` };
}));
// Belfast's 15 old wards (1896–1973) at the 1937, 1951, 1961 and 1971 censuses: boundaries traced from a 1914 ward map and fitted to the
// 1911 electoral divisions, so approximate (most wards within 10% of their official 1961 acreage)
const OLD_WARD_YEARS = ["1937", "1951", "1961", "1971"];
const OLD_WARD_INDICATORS = {
  rc: { label: "Religion: Catholic share of residents", breaks: [20, 40, 60, 80], colors: THEMES.community.colors,
    labels: ["Under 20% Catholic", "20–40% Catholic", "40–60% Catholic", "60–80% Catholic", "Over 80% Catholic"],
    note: "Roman Catholics as a share of all residents. In 1971 many did not state a religion (16% citywide), so 1971 shares are minimums" },
  notstated: { label: "Religion: other or not stated", breaks: [5, 10, 15, 20], colors: THEMES.no_background.colors, note: "Share of residents of another religion or not stating one" },
};
Object.entries(OLD_WARD_INDICATORS).forEach(([k, ind]) => OLD_WARD_YEARS.forEach((y) => {
  THEMES[`bwo_${k}_${y}`] = { region: "ni", compareOnly: true, group: `Belfast by old ward, 1937–1971 · ${ind.label}`, label: `Belfast old wards, ${y} · ${ind.label}`, series: `bwo_${k}`, year: y,
    src: "bwo", field: `${k}_${y}`, breaks: ind.breaks, colors: ind.colors, labels: ind.labels, unit: ind.unit, note: `${ind.note}. ${y}, the 15 wards of 1896–1973 (boundaries approximate)` };
}));
// Did a ward's community make-up freeze or change, 1971-2021? From its Catholic share (of Catholics and Protestants) at each census
const TRAJECTORIES = [
  ["Over 90% Protestant at every census from 1991", "#5e3c99"],
  ["Protestant majority, little change", "#b2abd2"],
  ["Protestant majority, becoming mixed (Catholic share up 15 points or more)", "#e0d9ec"],
  ["Switched from a Protestant to a Catholic majority", "#f4a582"],
  ["Became over 90% Catholic (mixed or slight majority in 1971)", "#80cdc1"],
  ["Over 90% Catholic at every census from 1991", "#018571"],
];
function wardTrajectory(s) {
  const v = s.filter((x) => x != null);
  if (v.length < 4) return null;
  const later = s.slice(2).filter((x) => x != null), first = v[0], last = v[v.length - 1];
  if (later.every((x) => x <= 10)) return 0;
  if (later.every((x) => x >= 90)) return first >= 80 ? 5 : 4;
  if ((first - 50) * (last - 50) < 0) return last > 50 ? 3 : 1;
  if (first < 50 && last - first >= 15) return 2;
  if (first > 50 && last >= 90) return 4;
  return first < 50 ? 1 : 5;
}
THEMES.bw_trajectory = { region: "ni", compareOnly: true, group: "Belfast by ward, 1971–2021 · Froze or changed", label: "Belfast wards, 1971–2021 · Froze or changed",
  src: "bw", field: "trajectory", breaks: [0.5, 1.5, 2.5, 3.5, 4.5], colors: TRAJECTORIES.map((x) => x[1]), labels: TRAJECTORIES.map((x) => x[0]), unit: "category",
  note: "Each ward classed by its Catholic share (of people stating Catholic or Protestant) at the six censuses, 1971–2021, on the same 1993 ward boundaries. 1981 is understated in West Belfast (census boycott)" };
// Hadrian's Wall: small areas (LSOAs, 2021 boundaries) in England within 50 km north or south of the wall line, at each census since 2001,
// with income from 2014 and crime for the latest year. Latest figures are in the layer box; earlier years only in the side-by-side maps
const HW_INDICATORS = {
  not_white: { label: "Ethnicity: residents not White", breaks: [2, 5, 10, 20], colors: THEMES.minority.colors, note: "Share of residents not of White ethnic group" },
  white_british: { label: "Ethnicity: White British", breaks: [70, 80, 90, 95], colors: ["#f2f0f7", "#cbc9e2", "#9e9ac8", "#756bb1", "#54278f"], note: "Share of residents who are White British (English, Welsh, Scottish, Northern Irish or British)" },
  born_abroad: { label: "Migration: born outside the UK", breaks: [3, 6, 10, 20], colors: ["#edf8e9", "#bae4b3", "#74c476", "#31a354", "#006d2c"], note: "Share of residents born outside the United Kingdom" },
  christian: { label: "Religion: Christian", breaks: [40, 50, 60, 70], colors: ["#f7f4f9", "#d4b9da", "#c994c7", "#dd1c77", "#980043"], note: "Share of residents stating Christian" },
  no_religion: { label: "Religion: no religion", breaks: [15, 25, 35, 45], colors: THEMES.no_background.colors, note: "Share of residents stating no religion" },
  muslim: { label: "Religion: Muslim", breaks: [1, 3, 6, 10], colors: ["#fff5eb", "#fdd0a2", "#fd8d3c", "#d94801", "#8c2d04"], note: "Share of residents stating Muslim" },
  unemp: { label: "Jobs: unemployment rate", breaks: [3, 5, 8, 12], colors: THEMES.unemp.colors, note: "Unemployed as a share of the economically active (2001 and 2011: aged 16–74)" },
  prof: { label: "Occupations: managerial and professional", breaks: [15, 25, 35, 45], colors: THEMES.prof.colors, note: "Share of residents aged 16+ (excluding full-time students) in managerial, administrative and professional occupations (NS-SeC 1–2)" },
  owned: { label: "Housing: owner-occupied", breaks: [40, 55, 70, 85], colors: THEMES.prof.colors, note: "Share of households owning their home" },
  social_rent: { label: "Housing: social renting", breaks: [10, 20, 35, 50], colors: ["#f7fbff", "#c6dbef", "#6baed6", "#2171b5", "#08306b"], note: "Share of households renting from a council or housing association" },
  no_car: { label: "Housing: households without a car", breaks: [15, 30, 45, 60], colors: THEMES.income.colors, note: "Share of households with no car or van" },
};
const HW_YEARS = ["2001", "2011", "2021"];
const HW_INCOME_YEARS = ["2014", "2016", "2018", "2020", "2023"];
// US census tracts over time: the 1990 and 2000 censuses (sample long form: STF3A, SF3) and the ACS five-year periods
// 2007–11, 2011–15 and 2016–20 beside 2020–24. Older tracts are carried onto the 2020 tracts with the Census Bureau's
// relationship files (1990→2000 and 2000→2010 by population, 2010→2020 by land area); incomes in 2024 dollars (CPI-U)
const US_PERIODS = { 1990: "1990", 2000: "2000", 2011: "2007–11", 2015: "2011–15", 2020: "2016–20", 2024: "2020–24" };
const US_CENSUS_SRC = {
  1990: "U.S. Census Bureau, 1990 Census, Summary Tape File 3A",
  2000: "U.S. Census Bureau, Census 2000, Summary File 3 (Hispanic origin: Summary File 1)",
};
["income", "poverty", "unemp", "employed", "hisp", "foreign", "spanish"].forEach((k) => {
  const base = THEMES[`us_${k}`];
  const short = base.label.replace(/ \(2020–24\)$/, "");
  Object.assign(base, { series: `us_${k}`, year: "2020–24", yearN: 2024, kind: "survey" });
  [1990, 2000, 2011, 2015, 2020].forEach((y) => {
    const census = y <= 2000;
    THEMES[`us_${k}_${y}`] = { ...base, compareOnly: true, group: `US border tracts, 1990–2024 · ${short}`, label: `${short} (${census ? `${y} census` : US_PERIODS[y]})`, year: US_PERIODS[y], yearN: y,
      kind: census ? "census" : "survey", field: `${k}_${y}`, source: census ? US_CENSUS_SRC[y] : `U.S. Census Bureau, ACS ${US_PERIODS[y].replace("–", "–20")}`,
      note: `${base.note}${census ? `. Census ${y} on its own tracts, carried onto 2020 tracts through the Census Bureau's tract relationship files${k === "income" ? ` (income in ${y - 1})` : ""}${k === "poverty" ? ` (poverty in ${y - 1})` : ""}` : y < 2020 ? ". Survey on 2010 census tracts, carried onto 2020 tracts by land-area share" : ""}${k === "income" ? ". Converted to 2024 dollars with the consumer price index (CPI-U)" : ""}` };
  });
});
THEMES.hw_side = { region: "hw", label: "Side of the wall", src: "hw", field: "side_n", breaks: [0.5], colors: ["#d8b365", "#5ab4ac"],
  labels: ["South of the wall", "North of the wall"], note: "Small areas in England within 50 km of the wall line (measured from its nearest point). Beyond the wall's two ends, the side follows the Tyne to the sea in the east (North Shields and Tynemouth north, South Shields and Sunderland south) and the middle of the Solway Firth in the west (Annan and Dumfries north, the Cumbrian coast south). Scottish areas are in the 1 km squares, 1971–2011" };
Object.entries(HW_INDICATORS).forEach(([k, ind]) => HW_YEARS.forEach((y) => {
  THEMES[`hw_${k}_${y}`] = { region: "hw", compareOnly: y !== "2021", group: y === "2021" ? null : `Hadrian's Wall, small areas 2001–2021 · ${ind.label}`, label: `${ind.label} (${y})`, series: `hw_${k}`, year: y,
    src: "hw", field: `${k}_${y}`, breaks: ind.breaks, colors: ind.colors,
    note: `${ind.note}. England: census ${y}${y === "2021" ? "" : ", carried onto 2021 small areas"} (LSOAs). Scotland: census ${y === "2021" ? "2022" : y}, output areas added up into 2011 data zones` };
}));
HW_INCOME_YEARS.forEach((y) => {
  THEMES[`hw_income_${y}`] = { region: "hw", kind: "estimate", compareOnly: y !== "2023", group: y === "2023" ? null : "Hadrian's Wall, small areas · Income", series: "hw_income", year: y === "2023" ? "2022/23" : `${Number(y) - 1}/${y.slice(2)}`, label: `Income: household income after tax (${y === "2023" ? "2022/23" : `${Number(y) - 1}/${y.slice(2)}`})`,
    src: "hw", field: `income_${y}`, unit: "£", breaks: [25000, 30000, 35000, 40000], colors: ["#b30000", "#e34a33", "#fc8d59", "#fdcc8a", "#fef0d9"],
    labels: ["Under £25,000", "£25,000–30,000", "£30,000–35,000", "£35,000–40,000", "£40,000 and over"],
    note: "Mean net household income before housing costs, equivalised (adjusted for household size), a year, in pounds of that year (not adjusted for inflation). ONS model-based estimate for the wider area (MSOA) each small area lies in. England only: no Scottish estimate on the same basis has been found yet, so Scottish areas are grey" };
});
// Hadrian's Wall, 1971–2011: 1 km grid squares within 50 km north or south of the wall (England and Scotland), from PopChange
const HWG_YEARS = ["1971", "1981", "1991", "2001", "2011"];
const HWG_INDICATORS = {
  pop: { label: "Population: residents per km²", breaks: [100, 500, 1500, 3500], colors: ["#f7fbff", "#c6dbef", "#6baed6", "#2171b5", "#08306b"], unit: "people",
    labels: ["Under 100", "100–500", "500–1,500", "1,500–3,500", "3,500 and over per km²"], note: "Residents of the square (1971: people present on census night)" },
  born_abroad: { label: "Migration: born outside the UK", breaks: [1, 2, 4, 8], colors: HW_INDICATORS.born_abroad.colors, note: "Share of residents born outside the United Kingdom" },
  not_white: { label: "Ethnicity: residents not White", breaks: [1, 2, 5, 10], colors: THEMES.minority.colors, note: "Share of residents not of White ethnic group (first asked in 1991)", from: "1991" },
  unemp: { label: "Jobs: unemployment rate", breaks: [4, 7, 10, 15], colors: THEMES.unemp.colors, note: "Unemployed as a share of the employed and unemployed" },
  owned: { label: "Housing: owner-occupied", breaks: [30, 45, 60, 75], colors: THEMES.prof.colors, note: "Share of households owning their home" },
  overcrowded: { label: "Housing: overcrowded households", breaks: [1, 3, 6, 10], colors: THEMES.routine.colors, note: "Share of households with more than one person per room" },
  no_car: { label: "Housing: households without a car", breaks: [20, 35, 50, 65], colors: THEMES.income.colors, note: "Share of households with no car or van" },
};
Object.entries(HWG_INDICATORS).forEach(([k, ind]) => HWG_YEARS.filter((y) => !ind.from || y >= ind.from).forEach((y) => {
  THEMES[`hwg_${k}_${y}`] = { region: "hw", compareOnly: true, group: `Hadrian's Wall within 50 km, 1 km squares, 1971–2011 · ${ind.label}`, label: `1 km squares, ${y} · ${ind.label}`, series: `hwg_${k}`, year: y,
    src: "hwg", field: `${k}_${y}`, breaks: ind.breaks, colors: ind.colors, labels: ind.labels, unit: ind.unit, note: `${ind.note}. Census ${y}, England and Scotland, squares with at least 10 residents` };
}));
THEMES.hwg_side = { region: "hw", compareOnly: true, group: "Hadrian's Wall within 50 km, 1 km squares, 1971–2011 · Side of the wall", label: "1 km squares · Side of the wall (50 km)", src: "hwg", field: "side_n",
  breaks: [0.5], colors: THEMES.hw_side.colors, labels: THEMES.hw_side.labels, note: "1 km squares within 50 km of the wall line (measured from its nearest point); the north side reaches into southern Scotland. Beyond the wall's two ends, the side follows the Tyne to the sea in the east (North Shields and Tynemouth north, South Shields and Sunderland south) and the middle of the Solway Firth in the west (Annan and Dumfries north, the Cumbrian coast south). Only squares with at least 10 residents at one of the censuses are drawn (7,869 squares, holding over 99% of residents); the empty areas are moors, hills and forest. Residents within 50 km, counting every square: in 2011, 764,379 north of the wall and 1,823,705 south of it; in 1971, 718,260 north and 1,927,272 south" };
// Hadrian's Wall, 1851–1921: the full census returns (I-CeM) by historic parish, drawn on open boundaries. England: each
// civil parish of 2023 (or, in towns with no parish, each 2021 small area) takes the 1851 parish or township it mostly lies in
// (UKDS SN 4828, used only for this lookup); Scotland: civil parishes as fixed in 1930 (NRS)
const HWP_YEARS = ["1851", "1861", "1871", "1881", "1891", "1901", "1911", "1921"];
const HWP_INDICATORS = {
  dens: { label: "Population: residents per km²", breaks: [25, 100, 500, 2000], colors: HWG_INDICATORS.pop.colors, unit: "people",
    labels: ["Under 25", "25–100", "100–500", "500–2,000", "2,000 and over per km²"], note: "Residents of the historic parish divided by its area in 1851 (Scotland: its 1930 area)" },
  cross: { label: "Born on the other side of the border", breaks: [1, 2.5, 5, 10], colors: ["#f7fcf5", "#c7e9c0", "#74c476", "#31a354", "#006d2c"],
    note: "In English parishes, the share of residents born in Scotland; in Scottish parishes, the share born in England" },
  irish: { label: "Migration: born in Ireland", breaks: [1, 2.5, 5, 10], colors: HW_INDICATORS.born_abroad.colors, note: "Share of residents born in Ireland" },
};
Object.entries(HWP_INDICATORS).forEach(([k, ind]) => HWP_YEARS.forEach((y) => {
  const gap = y === "1871" ? " England is missing from I-CeM for 1871, so English parishes are grey." : y >= "1911" ? " Scotland is not in I-CeM after 1901, so Scottish parishes are grey." : "";
  THEMES[`hwp_${k}_${y}`] = { region: "hw", compareOnly: true, group: `Hadrian's Wall within 50 km, parishes, 1851–1921 · ${ind.label}`, label: `Parishes, ${y} · ${ind.label}`, series: `hwp_${k}`, year: y,
    src: "hwp", field: `${k}_${y}`, breaks: ind.breaks, colors: ind.colors, labels: ind.labels, unit: ind.unit,
    note: `${ind.note}. Census ${y}, every resident (I-CeM). An area shows the figure for the whole historic parish it lies in, so neighbouring areas in one parish share a value.${gap}` };
}));
THEMES.hw_crime = { region: "hw", label: "Crime: recorded crime per 1,000 residents (2025–26)", src: "hw", field: "crime_rate", unit: "per 1,000", breaks: [25, 50, 100, 200],
  colors: THEMES.crime.colors, labels: THEMES.crime.labels, note: "Crimes recorded by the Northumbria, Durham, Cumbria and Cleveland police from October 2025 to September 2026, excluding anti-social behaviour, per 1,000 residents (Census 2021), counted by the small area police.uk gives each crime (Cumbria's September 2026 file is missing from the archive, so Cumbria's areas are scaled up from eleven months). England only: Police Scotland does not publish crime by small area, so Scottish areas are grey. Locations are snapped to anonymous points, and areas with shops, pubs or few residents have high rates", source: "police.uk archive" };
THEMES.hw_violent = { region: "hw", label: "Crime: violence and sexual offences per 1,000 residents (2025–26)", src: "hw", field: "violent_rate", unit: "per 1,000", breaks: [10, 25, 50, 100],
  colors: THEMES.violent.colors, labels: THEMES.violent.labels, note: "Violence and sexual offences recorded by the police, October 2025 to September 2026, per 1,000 residents. Same caveats", source: "police.uk" };
THEMES.hw_asb = { region: "hw", label: "Anti-social behaviour incidents per 1,000 residents (2025–26)", src: "hw", field: "asb_rate", unit: "per 1,000", breaks: [10, 25, 50, 100],
  colors: THEMES.asb.colors, labels: THEMES.asb.labels, note: "Anti-social behaviour incidents reported to the police, October 2025 to September 2026, per 1,000 residents. Same caveats", source: "police.uk" };
// Crime over time. England: police.uk street-level crime for financial years (archive files), by small area. Scotland: Police
// Scotland does not publish crime by small area; the deprivation index (SIMD) publishes counts of a set of crimes by data zone
// for 2014/15 and 2017/18, so a matching set of English categories is shown beside it for those years
const HW_CRIME_YEARS = { 2015: "2014/15", 2018: "2017/18", 2021: "2020/21", 2024: "2023/24" };
Object.assign(THEMES.hw_crime, { series: "hw_crime", year: "2025/26", yearN: 2026, kind: "police figures" });
Object.entries(HW_CRIME_YEARS).forEach(([y, fy]) => {
  THEMES[`hw_crime_${y}`] = { ...THEMES.hw_crime, compareOnly: true, group: "Hadrian's Wall, small areas · Crime 2014–2026 (England)", label: `Crime: recorded crime per 1,000 residents (${fy})`, year: fy, yearN: Number(y),
    field: `crime_${y}`, note: `Crimes recorded by the Northumbria, Durham, Cumbria and Cleveland police, April ${Number(y) - 1} to March ${y}, excluding anti-social behaviour, per 1,000 residents (population between the 2011 and 2021 censuses estimated in a straight line). Recorded crime roughly doubled between 2014/15 and 2017/18; the Office for National Statistics attributes much of the national rise in those years to fuller recording by the police after the 2014 inspection of crime recording, not to more crime, so compare places within a year rather than across years. England only: Police Scotland does not publish crime by small area, so Scottish areas are grey. Locations are snapped to anonymous points`, source: "police.uk archive" };
});
THEMES.hw_simd_2018 = { region: "hw", label: "Crime on both sides: violence, sexual offences, housebreaking, vandalism and drugs per 1,000 residents (2017/18)", series: "hw_simd", year: "2017/18", yearN: 2018,
  src: "hw", field: "simd_2018", unit: "per 1,000", kind: "police figures", breaks: [10, 20, 40, 80], colors: THEMES.crime.colors,
  labels: ["Under 10", "10–20", "20–40", "40–80", "80 and over per 1,000"],
  note: "The one crime measure found for both sides. Scotland: crimes of violence, sexual offences, domestic housebreaking, vandalism, drugs offences and common assault recorded by Police Scotland in each data zone, from the Scottish Index of Multiple Deprivation, per resident. England: the closest police.uk categories (violence and sexual offences, burglary, criminal damage and arson, drugs) per resident. English burglary also counts break-ins at shops and businesses, and the two forces record crime under different laws, so treat differences of a few crimes per 1,000 with care",
  source: "Scottish Government; police.uk" };
THEMES.hw_simd_2015 = { ...THEMES.hw_simd_2018, compareOnly: true, group: "Hadrian's Wall, small areas · Crime on both sides 2014/15 and 2017/18", label: THEMES.hw_simd_2018.label.replace("2017/18", "2014/15"), year: "2014/15", yearN: 2015, field: "simd_2015" };
// Places where neighbourhood themes exist. A theme is offered only when the map shows its region
const REGIONS = {
  ni: { name: "Northern Ireland", bounds: L.latLngBounds([54.0, -8.2], [55.35, -5.4]), minZoom: 8, home: [[54.55, -6.02], [54.65, -5.86]] },
  us: { name: "US border", bounds: L.latLngBounds([25.4, -117.8], [33.4, -96.6]), minZoom: 7, home: [[31.6, -106.75], [31.95, -106.15]] },
  hw: { name: "Hadrian's Wall", bounds: L.latLngBounds([54.4, -3.8], [55.8, -1.3]), minZoom: 8, home: [[54.94, -1.78], [55.02, -1.55]] },
  mx: { name: "Mexican border", bounds: L.latLngBounds([25.4, -117.8], [33.4, -96.6]), minZoom: 7, home: [[31.6, -106.75], [31.95, -106.15]] },
  be: { name: "Berlin", bounds: L.latLngBounds([52.33, 13.08], [52.68, 13.77]), minZoom: 10, home: [[52.47, 13.3], [52.56, 13.5]] },
};
// Berlin: planning areas (542 LOR, 2021) and district regions (143), each wholly in former East or West Berlin
const BE_PLR_INDICATORS = {
  unemp: { label: "Jobs: unemployed on basic income support (SGB II)", breaks: [2, 4, 6, 9], colors: THEMES.unemp.colors, note: "Unemployed people receiving basic income support (SGB II) as a share of residents aged 15 to retirement age, 31 December" },
  transfer: { label: "Income: living on benefits (SGB II and XII)", breaks: [5, 10, 20, 30], colors: THEMES.income.colors, note: "Residents receiving basic income support or social assistance (SGB II and XII) as a share of all residents, 31 December" },
  childpov: { label: "Income: children under 15 on basic income support", breaks: [10, 20, 35, 50], colors: THEMES.income.colors, note: "Children under 15 living in households on basic income support (SGB II), 31 December" },
};
["2020", "2022", "2024"].forEach((y) => Object.entries(BE_PLR_INDICATORS).forEach(([k, ind]) => {
  THEMES[`be_${k}_${y}`] = { region: "be", compareOnly: y !== "2024", group: y === "2024" ? null : `Berlin planning areas, 2020–2024 · ${ind.label}`, label: `Berlin planning areas, ${y} · ${ind.label}`,
    series: `be_${k}`, year: y, kind: "register", src: "bep", field: `${k}_${y}`, breaks: ind.breaks, colors: ind.colors, note: `${ind.note} ${y}. Each area lies wholly in former East or West Berlin` };
}));
const BE_CRIME_INDICATORS = {
  kiez: { label: "Crime: neighbourhood offences per 100,000 residents", breaks: [2000, 2500, 3000, 4000], note: "The police's 'Kieztaten': robbery, assault, burglary, car and bicycle theft, arson, damage and graffiti in public space" },
  assault: { label: "Crime: assaults per 100,000 residents", breaks: [700, 1000, 1300, 2000], note: "All recorded assaults" },
  burglary: { label: "Crime: home burglaries per 100,000 residents", breaks: [150, 250, 350, 500], note: "Recorded burglaries of homes" },
  total: { label: "Crime: all recorded offences per 100,000 residents", breaks: [6000, 9000, 12000, 20000], note: "All recorded offences; very high in the centre, where offences are many and residents few" },
};
for (let y = 2016; y <= 2025; y++) Object.entries(BE_CRIME_INDICATORS).forEach(([k, ind]) => {
  THEMES[`bec_${k}_${y}`] = { region: "be", compareOnly: y !== 2025, group: y === 2025 ? null : `Berlin district regions, 2016–2025 · ${ind.label}`, label: `Berlin district regions, ${y} · ${ind.label}`,
    series: `bec_${k}`, year: String(y), kind: "police figures", src: "bebzr", field: `${k}_${y}`, breaks: ind.breaks, colors: THEMES.unemp.colors, unit: "per 100,000",
    labels: [`Under ${ind.breaks[0].toLocaleString("en")}`, ...ind.breaks.slice(0, -1).map((x, i) => `${x.toLocaleString("en")}–${ind.breaks[i + 1].toLocaleString("en")}`), `${ind.breaks[ind.breaks.length - 1].toLocaleString("en")} and over per 100,000`],
    note: `${ind.note}, ${y}, by place of offence, per 100,000 residents. Each region lies wholly in former East or West Berlin` };
});
function themeColor(th, v) {
  if (v == null) return "#cccccc";
  let i = th.breaks.findIndex((b) => v < b);
  if (i < 0) i = th.breaks.length;
  return th.colors[i];
}
function themeLabels(th) {
  if (th.labels) return th.labels;
  const b = th.breaks;
  return [`Under ${b[0]}%`, ...b.slice(0, -1).map((x, i) => `${x}–${b[i + 1]}%`), `${b[b.length - 1]}% and over`];
}
const legend = L.control({ position: "bottomleft" });
legend.onAdd = () => {
  const div = L.DomUtil.create("div", "map-legend" + (SMALL_SCREEN ? " collapsed" : ""));
  div.innerHTML = `
    <button type="button" class="legend-toggle" aria-expanded="${!SMALL_SCREEN}">Legend</button>
    <div class="legend-body">
    <p class="legend-title">Construction</p>
    <div><span class="swatch concrete"></span>Concrete, stone or brick wall</div>
    <div><span class="swatch steel"></span>Steel, metal or mesh fence</div>
    <div><span class="swatch wire"></span>Barbed or razor wire</div>
    <div><span class="swatch earth"></span>Earthwork, sand berm or trench</div>
    <div><span class="swatch mixed"></span>Mixed: sections built differently</div>
    <div><span class="swatch unknown"></span>Not documented</div>
    <div><span class="swatch historical"></span>Historical, no longer a border</div>
    <p class="legend-title">Shape</p>
    <div><span class="swatch line"></span>Line: traced on the ground</div>
    <div><span class="swatch dotted"></span>Dotted: planned, under construction, or a gap between traced pieces</div>
    <div><span class="swatch dot"></span>Dot: location only, route not traced</div>
    <div><span class="swatch dot planned"></span>Hollow dot: planned, proposed or under construction</div>
    <div><span class="swatch border"></span>Dashed: official country border</div>
    <div class="legend-dep" hidden></div>
    </div>`;
  const toggle = div.querySelector(".legend-toggle");
  toggle.addEventListener("click", () => {
    const collapsed = div.classList.toggle("collapsed");
    toggle.setAttribute("aria-expanded", String(!collapsed));
  });
  L.DomEvent.disableClickPropagation(div);
  L.DomEvent.disableScrollPropagation(div);
  return div;
};
legend.addTo(map);

// Phones: a ☰ button on the map opens the side panel as a drawer; × or a tap on the map closes it
const panelButton = L.control({ position: "topleft" });
panelButton.onAdd = () => {
  const wrap = L.DomUtil.create("div", "leaflet-bar panel-btn-wrap");
  wrap.innerHTML = `<button type="button" class="panel-open-btn" aria-label="Open the panel: timeline, search and notes" aria-controls="panel">☰</button>`;
  L.DomEvent.disableClickPropagation(wrap);
  wrap.querySelector("button").addEventListener("click", () => document.body.classList.add("panel-open"));
  return wrap;
};
panelButton.addTo(map);
document.getElementById("panel-close").addEventListener("click", () => document.body.classList.remove("panel-open"));
map.on("click", () => document.body.classList.remove("panel-open"));

// Scale bar (metric only, as the data is in kilometres)
L.control.scale({ metric: true, imperial: false }).addTo(map);

// Overlays
const barriersLayer = L.layerGroup().addTo(map);
const bordersLayer = L.layerGroup().addTo(map);
const labelLayer = L.layerGroup().addTo(map);
// Roads, railways and rivers sit in their own pane, under the walls and borders at every zoom
map.createPane("networks");
map.getPane("networks").style.zIndex = 390;
const networkLayer = L.layerGroup().addTo(map);
loadNetwork("roads", "major", 1);
loadNetwork("railways", "major", 1);
loadNetwork("rivers", "major", 1);
map.on("zoomend", () => {
  if (map.getZoom() >= 6) loadSecondaryNetworks();
  // Roads, railways and rivers come after the borders and walls: major from zoom 5, secondary from zoom 7
  networkLayers.forEach(({ tier, layer }) => {
    const show = map.getZoom() >= (tier === 1 ? 5 : 7);
    layer.setStyle({ opacity: show ? 0.9 : 0 });
  });
});
// Neighbourhood themes around the peace walls (Belfast, Derry, Lurgan, Portadown): loaded when switched on
map.createPane("context");
map.getPane("context").style.zIndex = 370;
const themeLayers = Object.fromEntries(Object.keys(THEMES).map((k) => [k, L.layerGroup()]));
const activeThemes = {}; // one theme per region, so both sides of a border can be compared
const themeData = {};
function loadThemeData(src) {
  // Belfast wards: 2001 ward boundaries joined to the 1971–2001 ward figures, as fields such as cath_share_1971
  if (src === "hwg" && !themeData.hwg) {
    themeData.hwg = fetch("data/hadrian-grid.json").then((r) => r.json()).then((d) => ({ type: "FeatureCollection", features: d.cells.map((c) => {
      const props = { name: "1 km square" };
      d.fields.forEach((f, i) => { props[f] = c[8 + i]; });
      return { type: "Feature", properties: props, geometry: { type: "Polygon", coordinates: [[[c[0], c[1]], [c[2], c[3]], [c[4], c[5]], [c[6], c[7]], [c[0], c[1]]]] } };
    }) }));
  }
  if (src === "bw" && !themeData.bw) {
    themeData.bw = Promise.all([fetch("data/belfast-wards-1993.json").then((r) => r.json()), fetch("data/belfast-history.json").then((r) => r.json())]).then(([fc, h]) => {
      fc.features.forEach((f) => {
        const w = h.wards_2001[f.properties.ward] || {};
        f.properties.name = `${f.properties.ward} (ward)`;
        WARD_YEARS.forEach((y) => Object.keys(WARD_INDICATORS).forEach((k) => { f.properties[`${k}_${y}`] = w[y] ? w[y][k] : null; }));
        f.properties.trajectory = wardTrajectory(WARD_YEARS.map((y) => (w[y] ? w[y].cath_share : null)));
      });
      return fc;
    });
  }
  if (!themeData[src]) themeData[src] = fetch({ sa: "data/ni-deprivation.json", dz: "data/ni-census-dz.json", hw: "data/hadrian-lsoa.json", hwp: "data/hadrian-parishes.json", bwo: "data/belfast-wards-1937.json", bep: "data/berlin-plr.json", bebzr: "data/berlin-bzr.json", us: "data/us-border-tracts.json", county: "data/us-border-counties.json", mx: "data/mx-border-municipalities.json", mxageb: "data/mx-border-ageb.json" }[src]).then((r) => r.json());
  return themeData[src];
}
const NISRA_DZ_REFS = [
  "NISRA (2023) Census 2021 Flexible Table Builder: Data Zone tables for religion or religion brought up in, economic activity, National Statistics Socio-economic Classification, ethnic group and national identity. Belfast: Northern Ireland Statistics and Research Agency. Available at: https://build.nisra.gov.uk/ (Accessed: 9 November 2026).",
  "NISRA (2023) Data Zone boundaries in GIS format. Available at: https://www.nisra.gov.uk/publications/data-zone-boundaries-gis-format (Accessed: 9 November 2026).",
];
const US_ACS_REFS = [
  "U.S. Census Bureau (2025) American Community Survey 5-year estimates 2020–2024, Data Profiles DP02, DP03 and DP05, by census tract. Census Data API. Available at: https://api.census.gov/data/2024/acs/acs5/profile (Accessed: 9 November 2026).",
  "U.S. Census Bureau (2025) 2024 cartographic boundary files: census tracts, 1:500,000. Available at: https://www2.census.gov/geo/tiger/GENZ2024/shp/ (Accessed: 9 November 2026).",
];
const MX_AGEB_REFS = [
  "INEGI (2021a) Censo de Población y Vivienda 2020: Principales resultados por AGEB y manzana urbana. Aguascalientes: Instituto Nacional de Estadística y Geografía. Available at: https://www.inegi.org.mx/programas/ccpv/2020/#datos_abiertos (Accessed: 9 November 2026).",
  "INEGI (2021b) Marco Geoestadístico. Censo de Población y Vivienda 2020. Available at: https://www.inegi.org.mx/app/biblioteca/ficha.html?upc=889463807469 (Accessed: 9 November 2026).",
];
const MX_REFS = [
  "INEGI (2021) Censo de Población y Vivienda 2020: Principales resultados por localidad (ITER). Aguascalientes: Instituto Nacional de Estadística y Geografía. Available at: https://www.inegi.org.mx/programas/ccpv/2020/#datos_abiertos (Accessed: 9 November 2026).",
  "World Bank (2012) Mexico municipalities 2012, distributed by geoBoundaries (CC BY 4.0). Available at: https://www.geoboundaries.org/ (Accessed: 9 November 2026).",
];
const US_RELIGION_REFS = [
  "Grammich, C., Dollhopf, E., Gautier, M., Houseal, R., Jones, D.E., Krindatch, A., Stanley, R. and Thumma, S. (2022) 2020 U.S. Religion Census: Religious Congregations & Adherents Study. Association of Statisticians of American Religious Bodies. Available at: https://www.usreligioncensus.org/index.php/node/1639 (Accessed: 9 November 2026).",
];
const BELFAST_WARD_REFS = [
  "Shuttleworth, I. and Lloyd, C.D. (2007) Linking Northern Ireland Census of Population Data, 1971-2001 [data collection]. UK Data Service. SN: 5672. doi:10.5255/UKDA-SN-5672-1. Used under the End User Licence; only ward totals and shares derived from it are shown.",
  "Northern Ireland Statistics and Research Agency (2004) Census 2001 Key Statistics and Migration tables, ward level. Available at: https://www.nisra.gov.uk/publications/2001-census-bulk-download-files (Accessed: 17 November 2026).",
  "Northern Ireland Statistics and Research Agency (2013) Census 2011 Key Statistics and Quick Statistics, electoral wards. Available at: https://www.nisra.gov.uk/publications/2011-census-key-statistics-wards-and-small-areas-northern-ireland (Accessed: 19 November 2026).",
  "Northern Ireland Statistics and Research Agency (2023) Census 2021 Flexible Table Builder, by Data Zone (each zone given to the 1993 ward covering most of it). Available at: https://build.nisra.gov.uk/ (Accessed: 19 November 2026).",
  "Ordnance Survey of Northern Ireland (2025) OSNI Open Data – Largescale Boundaries – Wards (1993). Open Government Licence. Available at: https://www.data.gov.uk/dataset/aa140654-cbd8-45b9-82ed-4aeb05725929/osni-open-data-largescale-boundaries-wards-1993 (Accessed: 18 November 2026). Simplified to about 6 m.",
];
const BELFAST_OLD_WARD_REFS = [
  "General Register Office (Northern Ireland) (1938; 1953; 1965; 1975) Census of Population of Northern Ireland: County Borough of Belfast reports, 1937, 1951, 1961 and 1971. Belfast: HMSO. Available at: https://www.nisra.gov.uk/statistics/census/2011-and-earlier-censuses (Accessed: 9 November 2026).",
  "MrPenguin21 (2020) Belfast Corporation Election 1914 (Ward Results) [map]. Wikimedia Commons, CC BY-SA 4.0. Available at: https://commons.wikimedia.org/wiki/File:Belfast_Corporation_Election_1914_(Ward_Results).svg (Accessed: 21 November 2026). Ward outlines traced from this map; the traced boundaries are shared under the same licence.",
  "Central Statistics Office and Tailte Éireann (2024) Census 1911 District Electoral Divisions. CSO, CC BY 4.0 (Northern Ireland boundaries partly from © OpenStreetMap contributors, ODbL). Available at: https://www.arcgis.com/home/item.html?id=13529b9d3f1648c8940179a00b6f7d9d (Accessed: 21 November 2026). Used to place the traced wards; in 1911 Belfast's electoral divisions were its wards.",
];
const HADRIAN_PARISH_REFS = [
  "Schürer, K. and Higgs, E. (2014) Integrated Census Microdata (I-CeM), 1851-1911 [data collection]. UK Data Service. SN: 7481. Extract for the border counties; only parish totals and shares are shown (Accessed: 20 November 2026).",
  "UK Data Service (2025) Integrated Census Microdata (I-CeM), England and Wales, 1921 [data collection]. SN: 9280 (Accessed: 20 November 2026).",
  "Burton, N., Westwood, J. and Carter, P. (2004) GIS of the Ancient Parishes of England and Wales, 1500-1850 [computer file]. Colchester, Essex: UK Data Archive. SN: 4828. Used only to find the 1851 parish or township each area lies in, and the parish areas; the boundaries themselves are not shown. The original data creators, depositors or copyright holders, the funders of the data collections and the UK Data Archive bear no responsibility for this further analysis or interpretation.",
  "Office for National Statistics (2024) Parishes and Non Civil Parished Areas (December 2023) Boundaries EW BGC. Open Geography Portal, Open Government Licence. Available at: https://geoportal.statistics.gov.uk/ (Accessed: 20 November 2026).",
  "National Records of Scotland (2026) Civil Parishes (1930 boundaries). Open Government Licence. Available at: https://spatialdata.gov.scot/geonetwork/srv/api/records/d93dbde9-6936-4245-9938-0ef41a5cc0e4 (Accessed: 20 November 2026).",
];
const POPCHANGE_REFS = [
  "Lloyd, C.D., Catney, G., Singleton, A., Williamson, P. and Bearman, N. (2018) PopChange population grids for Britain, 1971-2011 [data collection]. UK Data Service ReShare. doi:10.5255/UKDA-SN-852498. Open access.",
  "Lloyd, C.D., Catney, G., Williamson, P. and Bearman, N. (2017) 'Exploring the utility of grids for analysing long term population change', Computers, Environment and Urban Systems, 66, pp. 1–12. doi:10.1016/j.compenvurbsys.2017.07.003.",
  "Census data from the Office for National Statistics, National Records of Scotland and their predecessors (1971–2011 Small Area Statistics and key statistics), Crown copyright, Open Government Licence.",
];
const HADRIAN_REFS = [
  "Office for National Statistics (2023) Census 2021: TS001, TS004, TS021, TS030, TS045, TS054, TS062 and TS066 by lower layer super output area. Nomis. Available at: https://www.nomisweb.co.uk/ (Accessed: 18 November 2026).",
  "Office for National Statistics (2013) 2011 Census: KS101EW, KS201EW, KS204EW, KS209EW, KS402EW, KS404EW, KS601EW and KS611EW by lower layer super output area. Nomis. Available at: https://www.nomisweb.co.uk/ (Accessed: 18 November 2026).",
  "Office for National Statistics (2003) 2001 Census: KS001, KS005, KS006, KS007, KS009a, KS014a, KS017 and KS018 by lower layer super output area. Nomis. Available at: https://www.nomisweb.co.uk/ (Accessed: 18 November 2026).",
  "Office for National Statistics (2025) LSOA (2001) to LSOA (2011) and LSOA (2011) to LSOA (2021) lookups; LSOA (December 2021) boundaries EW BFE. Open Geography Portal, Open Government Licence. Available at: https://geoportal.statistics.gov.uk/ (Accessed: 18 November 2026).",
  "Office for National Statistics (2016–2025) Income estimates for small areas, England and Wales: net equivalised household income before housing costs by MSOA, financial years ending 2014, 2016, 2018, 2020 and 2023. Available at: https://www.ons.gov.uk/employmentandlabourmarket/peopleinwork/earningsandworkinghours/datasets/smallareaincomeestimatesformiddlelayersuperoutputareasenglandandwales (Accessed: 18 November 2026).",
  "Northumbria Police, Durham Constabulary, Cumbria Constabulary and Cleveland Police (2026) Street-level crime and anti-social behaviour, October 2025 to September 2026. data.police.uk archive, Open Government Licence. Available at: https://data.police.uk/data/archive/ (Accessed: 20 November 2026).",
  "Home Office and police forces (2015–2024) Street-level crime archives, April 2014 to March 2024 (Northumbria, Durham, Cumbria and Cleveland). data.police.uk, Open Government Licence. Available at: https://data.police.uk/data/archive/ (Accessed: 20 November 2026).",
  "National Records of Scotland (2013; 2024) Scotland's Census 2011 tables KS101SC, KS201SC, KS204SC, KS209SCa, KS402SC, KS404SC, KS601SC, KS611SC and Census 2022 tables UV201, UV204b, UV205, UV404, UV405, UV601, UV607 by output area. Available at: https://www.scotlandscensus.gov.uk/ (Accessed: 20 November 2026).",
  "General Register Office for Scotland (2003) Census 2001 key statistics KS01, KS05, KS06, KS07, KS09A, KS14A, KS17 and KS18 by output area. Available at: https://www.scotlandscensus.gov.uk/documents/2001-census-table-data-output-area (Accessed: 20 November 2026).",
  "National Records of Scotland (2024) Output area centroids 2001, 2011 and 2022. maps.gov.scot; Scottish Government (2014) Data Zone boundaries 2011. Available at: https://spatialdata.gov.scot/ (Accessed: 20 November 2026).",
  "Scottish Government (2020) Scottish Index of Multiple Deprivation – crime indicators, 2014/15 and 2017/18, by 2011 data zone. Available at: https://data.gov.scot/dataset/scottish_index_of_multiple_deprivation___crime_indicators (Accessed: 20 November 2026).",
];
const POLICE_REFS = [
  "Police Service of Northern Ireland (2026) Street-level crime and anti-social behaviour, October 2025 to September 2026. data.police.uk, Open Government Licence. Available at: https://data.police.uk/docs/method/crime-street/ (Accessed: 18 November 2026). Counted by Data Zone; rates per 1,000 residents of the 2021 census.",
];
const NISRA_SA_REFS = [
  "NISRA (2017) Northern Ireland Multiple Deprivation Measure 2017: technical report. Belfast: Northern Ireland Statistics and Research Agency. Available at: https://www.nisra.gov.uk/files/nisra/publications/NIMDM%202017_Technical%20Report.pdf (Accessed: 9 November 2026).",
  "NISRA (2017) Northern Ireland Multiple Deprivation Measure 2017: Small Area level results. Belfast: Northern Ireland Statistics and Research Agency. Available at: https://www.nisra.gov.uk/publications/nimdm17-sa-level-results (Accessed: 6 November 2026).",
  "NISRA (2013) Small Area boundaries in GIS format. Available at: https://www.nisra.gov.uk/publications/small-area-boundaries-gis-format (Accessed: 6 November 2026).",
];
function areaCardHtml(p, src) {
  const row = (label, value) => `<dt>${label}</dt><dd>${value}</dd>`;
  if (src === "hw") {
    const v = (x) => (x == null ? "–" : x);
    const scot = p.country === "Scotland";
    const rows = Object.entries(HW_INDICATORS).map(([k, ind]) => `<tr><th>${ind.label}</th>${HW_YEARS.map((y) => `<td>${v(p[`${k}_${y}`])}</td>`).join("")}</tr>`).join("");
    return `<div class="fiche">
      <div class="fiche-title">${p.name}${scot ? " (data zone)" : ""}</div>
      <dl>
        ${row("Position", `${p.side === "north" ? "North" : "South"} of Hadrian's Wall, about ${p.dist_km} km from the wall line${scot ? ", in Scotland" : ""}`)}
        ${row("Residents", HW_YEARS.map((y) => `${scot && y === "2021" ? "2022" : y}: ${p[`pop_${y}`] != null ? p[`pop_${y}`].toLocaleString("en") : "–"}`).join("; "))}
        ${scot ? "" : row("Household income after tax (equivalised, a year)", HW_INCOME_YEARS.map((y) => (p[`income_${y}`] ? `${y}: £${p[`income_${y}`].toLocaleString("en")}` : "")).filter(Boolean).join("; "))}
        ${p.crime_rate != null ? row("Crime, October 2025 to September 2026", `${p.crimes} crimes recorded (excluding anti-social behaviour): ${p.crime_rate} per 1,000 residents; violence and sexual offences ${p.violent_rate}; anti-social behaviour ${p.asb_rate} per 1,000`) : ""}
        ${Object.keys(HW_CRIME_YEARS).some((y) => p[`crime_${y}`] != null) ? row("Recorded crime per 1,000 residents, earlier years", Object.entries(HW_CRIME_YEARS).filter(([y]) => p[`crime_${y}`] != null).map(([y, fy]) => `${fy}: ${p[`crime_${y}`]}`).join("; ")) : ""}
        ${p.simd_2015 != null || p.simd_2018 != null ? row("Violence, sexual offences, housebreaking, vandalism and drugs per 1,000", [["2015", "2014/15"], ["2018", "2017/18"]].filter(([y]) => p[`simd_${y}`] != null).map(([y, fy]) => `${fy}: ${p[`simd_${y}`]}`).join("; ") + (scot ? " (Scottish Index of Multiple Deprivation)" : " (closest police.uk categories)")) : ""}
      </dl>
      <div class="hist-wrap"><table class="hist-table"><thead><tr><th>% of residents or households</th>${HW_YEARS.map((y) => `<th>${scot && y === "2021" ? "2022" : y}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>
      <p class="cite">${scot ? "Scotland's census output areas added up into this 2011 data zone (by where each output area's centre lies). There is no small-area income estimate for Scotland on the same basis as England's, and police.uk does not cover Scotland." : "2001 and 2011 figures are carried onto this 2021 area through the official lookups (areas that were later split share their parent's counts). Income is the estimate for the wider area (MSOA), in pounds of each year."}</p>
      <details><summary>References (Harvard)</summary><ol class="refs">${HADRIAN_REFS.map((r) => `<li>${r}</li>`).join("")}</ol></details>
    </div>`;
  }
  const pc = (v) => (v == null ? "not available" : `${v}%`);
  const refs = (list, cite) => `<details><summary>References (Harvard)</summary><p class="cite">In-text: ${cite}</p><ol class="refs">${list.map((r) => `<li>${r}</li>`).join("")}</ol></details>`;
  if (src === "county") {
    return `<div class="fiche">
      <div class="fiche-title">${p.name}, ${p.state}</div>
      <dl>
        ${row("Population (2020)", p.pop.toLocaleString("en"))}
        ${row("Religious adherents", `${pc(p.adherents)} of residents are counted as adherents by congregations; the rest are not necessarily non-religious`)}
        ${row("Largest groups", p.top.map((t) => `${t[0]} ${t[1]}%`).join("; "))}
      </dl>
      <p class="cite">The US census does not ask about religion; this is a separate count by county.</p>
      ${refs(US_RELIGION_REFS, "(Grammich et al., 2022)")}
    </div>`;
  }
  if (src === "mxageb") {
    return `<div class="fiche">
      <div class="fiche-title">Urban area ${p.id.slice(-4)}, ${p.mun}, ${p.state}</div>
      <dl>
        ${row("Residents (2020)", p.pop.toLocaleString("en"))}
        ${row("Employment", `${pc(p.employed)} of residents aged 12+ in work; unemployment rate ${pc(p.unemp)} of the economically active`)}
        ${row("Religion", `Catholic ${pc(p.cath)}; Protestant or evangelical ${pc(p.prot)}; no religion ${pc(p.none)}`)}
        ${row("Migration and language", `Born in another Mexican state ${pc(p.born)}; speakers of an indigenous language ${pc(p.indig)}`)}
      </dl>
      <p class="cite">INEGI's urban area (AGEB) ${p.id}. Very small counts are withheld by INEGI and appear as not available. The census does not ask about income, and its unemployment measure runs lower than INEGI's labour survey (ENOE).</p>
      ${refs(MX_AGEB_REFS, "(INEGI, 2021a); (INEGI, 2021b)")}
    </div>`;
  }
  if (src === "mx") {
    return `<div class="fiche">
      <div class="fiche-title">${p.name}, ${p.state}</div>
      <dl>
        ${row("Residents (2020)", p.pop.toLocaleString("en"))}
        ${row("Employment", `${pc(p.employed)} of residents aged 12+ in work; unemployment rate ${pc(p.unemp)} of the economically active`)}
        ${row("Religion", `Catholic ${pc(p.cath)}; Protestant or evangelical ${pc(p.prot)}; no religion ${pc(p.none)}`)}
        ${row("Migration and language", `Born in another Mexican state ${pc(p.born)}; speakers of an indigenous language ${pc(p.indig)}`)}
      </dl>
      <p class="cite">Whole municipality. The census does not ask about income, and its unemployment measure runs lower than INEGI's labour survey (ENOE).</p>
      ${refs(MX_REFS, "(INEGI, 2021); (World Bank, 2012)")}
    </div>`;
  }
  if (src === "us") {
    return `<div class="fiche">
      <div class="fiche-title">${p.name}, ${p.county}, ${p.state}</div>
      <dl>
        ${row("Residents", p.pop == null ? "not available" : p.pop.toLocaleString("en"))}
        ${row("Median household income", p.income == null ? "not available" : `$${p.income.toLocaleString("en")} (2024 dollars)`)}
        ${row("Poverty", `${pc(p.poverty)} of people below the federal poverty line`)}
        ${row("Employment", `${pc(p.employed)} of residents aged 16+ in work; unemployment rate ${pc(p.unemp)} of the civilian labour force`)}
        ${row("Ethnicity", `Hispanic or Latino ${pc(p.hisp)}; White, not Hispanic ${pc(p.white)}`)}
        ${row("Migration and language", `Foreign-born ${pc(p.foreign)}; Spanish spoken at home ${pc(p.spanish)}`)}
      </dl>
      <p class="cite">American Community Survey estimates, 2020–2024 average. Religion is not asked by the US census: see the county religion theme.</p>
      ${refs(US_ACS_REFS, "(U.S. Census Bureau, 2025)")}
    </div>`;
  }
  if (src === "sa") {
    return `<div class="fiche">
      <div class="fiche-title">${p.area.replace(/_/g, " ")} · small area ${p.sa}</div>
      <dl>
        ${row("Council area", p.lgd)}
        ${row("Low income (April 2015 to March 2016)", `${p.low_income_pct}% of residents live in households below 60% of the Northern Ireland median equivalised income. The median was £24,253 a year; the low-income line is about £280 a week`)}
        ${row("Employment deprivation", `${p.emp_deprived_pct}% of working-age residents are employment deprived (out of work and claiming related benefits)`)}
        ${row("Overall rank", `${p.mdm.toLocaleString("en")} of 4,537 small areas on NISRA's multiple deprivation measure (1 = most deprived)`)}
      </dl>
      <p class="cite">Most indicators relate to 2015/16. The 2021 census figures for this area appear under the other themes.</p>
      ${refs(NISRA_SA_REFS, "(NISRA, 2017)")}
    </div>`;
  }
  return `<div class="fiche">
    <div class="fiche-title">${p.name} · Data Zone ${p.dz}</div>
    <dl>
      ${row("Council area", p.lgd)}
      ${row("Residents (2021)", p.pop.toLocaleString("en"))}
      ${row("Employment", `Unemployment rate ${pc(p.unemp)} of the economically active aged 16+; ${pc(p.employed)} of residents aged 16+ in work`)}
      ${row("Occupations", `Managerial and professional ${pc(p.prof)}; semi-routine and routine ${pc(p.routine)}; never worked or long-term unemployed ${pc(p.never)} (residents aged 16+, excluding students)`)}
      ${row("Community background", `Catholic ${pc(p.cath)}; Protestant and other Christian ${pc(p.prot)}; other religions ${pc(p.other_rel)}; none ${pc(p.none)} (religion or religion brought up in)`)}
      ${row("National identity", `British only ${pc(p.british)}; Irish only ${pc(p.irish)}; Northern Irish only ${pc(p.ni)}`)}
      ${row("Ethnic group", `Not White: ${pc(p.minority)}`)}
      ${p.crime_rate != null ? row("Crime, October 2025 to September 2026", `${p.crimes.toLocaleString("en")} crimes recorded (excluding anti-social behaviour): ${p.crime_rate} per 1,000 residents, of which violence and sexual offences ${p.violent_rate} per 1,000; anti-social behaviour ${p.asb_rate} per 1,000. Locations are approximate, and areas with shops, pubs or few residents have high rates`) : ""}
    </dl>
    ${refs([...NISRA_DZ_REFS, ...(p.crime_rate != null ? POLICE_REFS : [])], p.crime_rate != null ? "(NISRA, 2023; Police Service of Northern Ireland, 2026)" : "(NISRA, 2023)")}
  </div>`;
}
function renderThemeLegend() {
  const box = document.querySelector(".legend-dep");
  const keys = Object.values(activeThemes);
  box.hidden = !keys.length;
  box.innerHTML = keys.map((key) => {
    const th = THEMES[key];
    return `<p class="legend-title legend-theme-title">${REGIONS[th.region].name}: ${th.label}</p>
      <div class="legend-theme-rows">${themeLabels(th).map((l, i) => `<div><span class="swatch fill" style="background:${th.colors[i]}"></span>${l}</div>`).join("")}</div>
      <p class="legend-theme-note">${th.note}. Source: ${th.source || "NISRA"}.</p>`;
  }).join("");
  if (keys.length) {
    const legendBox = legend.getContainer();
    if (legendBox.classList.contains("collapsed")) legendBox.querySelector(".legend-toggle").click();
  }
}
map.on("overlayadd", (e) => {
  const key = Object.keys(themeLayers).find((k) => themeLayers[k] === e.layer);
  if (!key) return;
  // One theme at a time for each region
  Object.entries(themeLayers).forEach(([k, l]) => { if (k !== key && THEMES[k].region === THEMES[key].region && map.hasLayer(l)) map.removeLayer(l); });
  // Leaflet does not redraw its checkboxes while it is handling a click, so refresh them just after
  setTimeout(() => layerControl._update && layerControl._update(), 0);
  activeThemes[THEMES[key].region] = key;
  renderThemeLegend();
  const th = THEMES[key];
  if (e.layer.getLayers().length) return;
  const draw = (src, opacity) => loadThemeData(src).then((fc) => {
    L.geoJSON(fc, {
      pane: "context",
      style: (f) => ({ fillColor: themeColor(th, f.properties[th.field]), fillOpacity: opacity, color: "#ffffff", weight: 0.4, opacity: 0.7 }),
      onEachFeature: (f, lyr) => lyr.on("click", (ev) => {
        L.DomEvent.stopPropagation(ev);
        showInfoCard(areaCardHtml(f.properties, src));
      }),
    }).addTo(e.layer);
  });
  // Mexico: whole municipalities first, so rural areas are covered, then the finer urban areas on top
  if (th.src === "mxageb") draw("mx", 0.4).then(() => draw("mxageb", 0.75));
  else draw(th.src, 0.65);
});
map.on("overlayremove", (e) => {
  const key = Object.keys(themeLayers).find((k) => themeLayers[k] === e.layer);
  if (key && activeThemes[THEMES[key].region] === key) { delete activeThemes[THEMES[key].region]; renderThemeLegend(); }
});

const layerControl = L.control.layers(baseLayers, {
  "Border barriers": barriersLayer,
  "Country borders": bordersLayer,
  "Roads, railways and rivers": networkLayer,
  "Place names": labelLayer,
}, { collapsed: false }).addTo(map);

// Crossing points of the Gaza Strip (OCHA positions), coloured by status; offered in the layer box
const CROSSING_STATUS = { open: ["#1a9850", "Operating"], restricted: ["#fdae61", "Restricted (medical evacuations only)"], closed: ["#7f7f7f", "Closed"], unknown: ["#ffffff", "Status not reported"] };
const crossingsLayer = L.layerGroup();
let crossingsData = null;
fetch("data/gaza-crossings.json").then((r) => r.json()).then((d) => {
  crossingsData = d;
  d.crossings.forEach((c) => {
    const [col, label] = CROSSING_STATUS[c.status];
    L.circleMarker([c.lat, c.lon], { radius: 7, color: "#111", weight: 2, fillColor: col, fillOpacity: 1, dashArray: c.approx ? "2 2" : null })
      .bindTooltip(`<strong>${c.name}</strong><br>${c.between} · ${label}`)
      .on("click", (e) => { L.DomEvent.stopPropagation(e); showInfoCard(crossingCardHtml(c)); })
      .addTo(crossingsLayer);
  });
  updateCrossingsOption();
}).catch(() => {});
// Offered in the layer box only when the map is zoomed in on the Gaza Strip, like the settlements and neighbourhood themes
const CROSSINGS_AREA = L.latLngBounds([30.7, 33.7], [32.1, 35.1]);
let crossingsOffered = false;
function updateCrossingsOption() {
  const show = !!crossingsData && map.getZoom() >= 7 && CROSSINGS_AREA.contains(map.getCenter());
  if (show === crossingsOffered) return;
  crossingsOffered = show;
  if (show) layerControl.addOverlay(crossingsLayer, "Gaza crossing points");
  else {
    if (map.hasLayer(crossingsLayer)) map.removeLayer(crossingsLayer);
    layerControl.removeLayer(crossingsLayer);
  }
}
map.on("moveend", updateCrossingsOption);
function crossingCardHtml(c) {
  const [col, label] = CROSSING_STATUS[c.status];
  return `<div class="fiche"><h2 class="fiche-title">${c.name}</h2>
    ${placeNamesHtml(c)}
    <p class="fiche-text"><span class="cx-dot" style="background:${col}"></span>${label}${c.approx ? " · position approximate" : ""}</p>
    <dl><dt>Between</dt><dd>${c.between}</dd><dt>Used for</dt><dd>${c.use}</dd><dt>Status</dt><dd>${c.status_text}</dd></dl>
    <p class="cite">${crossingsData.note}</p>
    <p class="cite">In-text: ${c.src}</p>
    <ol class="refs">
      <li>OCHA oPt (2019; 2021) State of Palestine – Crossing Points; Palestine Crossings with Israel (CC BY). Humanitarian Data Exchange. Available at: https://data.humdata.org/dataset/b8d45c0f-15e6-43ba-af44-e61b3001059e (Accessed: 19 November 2026).</li>
      <li>OCHA oPt (2026) Humanitarian Situation Report, 29 October 2026. Available at: https://www.ochaopt.org/content/humanitarian-situation-report-29-october-2026 (Accessed: 19 November 2026).</li>
      <li>Wikipedia contributors (2026a) Gaza–Israel barrier. Available at: https://en.wikipedia.org/wiki/Gaza%E2%80%93Israel_barrier (Accessed: 19 November 2026).</li>
      <li>Wikipedia contributors (2026b) Egypt–Gaza border. Available at: https://en.wikipedia.org/wiki/Egypt%E2%80%93Gaza_border (Accessed: 19 November 2026).</li>
    </ol></div>`;
}
// Israeli settlements and outposts in the occupied West Bank and East Jerusalem (OCHA, from Peace Now data),
// the former settlements of the Gaza Strip (evacuated in 2005) and the settlements of the occupied Syrian Golan Heights.
// Offered in the layer box when the map shows the area, like the neighbourhood themes; filtered by the year slider.
const SETTLEMENT_COLOR = "#7a4b1e";
const settlementLayer = L.layerGroup();
let settlements = [];
const SETTLEMENT_AREA = L.latLngBounds([29.4, 34.1], [33.5, 36.1]);
let settlementsOffered = false;
const SETTLEMENT_LABEL = `<span class="swatch dot settlement"></span>Israeli settlements <span class="swatch dot settlement outpost"></span>and outposts, illegal under international law`;
const SETTLEMENT_LAW = "illegal under international law (UN Security Council Resolution 2334, 2016; International Court of Justice advisory opinion, 2024)";
const SETTLEMENT_STATUS = {
  westbank: `In the occupied West Bank. Israeli settlements in the occupied Palestinian territory are ${SETTLEMENT_LAW}.`,
  eastjerusalem: `In occupied East Jerusalem. These settlements are illegal colonies under international law: the UN Security Council declared Israel's annexation of the city null and void (Resolution 478, 1980), and Resolution 2334 (2016) and the International Court of Justice (2024) confirmed that settlements there are illegal.`,
  gaza: `In the occupied Gaza Strip, ${SETTLEMENT_LAW}. Israel evacuated and demolished all its Gaza settlements in August and September 2005.`,
  golan: "In the occupied Syrian Golan Heights. The UN Security Council declared Israel's 1981 annexation null and void (Resolution 497, 1981), and settlements in occupied territory breach the Fourth Geneva Convention.",
};
const SETTLEMENT_TYPE = {
  settlement: "Settlement",
  outpost: "Outpost: built without the Israeli government's authorisation (OCHA, 2019). Like the settlements, outposts are illegal under international law.",
  "industrial park": "Settlement industrial zone",
};
const SETTLEMENT_REF = {
  ocha: `<li>OCHA occupied Palestinian territory (2019) West Bank Atlas 2019: Israeli settlements index. Data source: Peace Now. Available at: https://www.ochaopt.org/atlas2019/images/db/israeli-settlements-checkpoints/israeli-settlments.pdf (Accessed: 11 November 2026).</li>
  <li>OCHA occupied Palestinian territory (2019) West Bank Atlas 2019: West Bank access and closure maps. Available at: https://www.ochaopt.org/atlas2019/wbclosure.html (Accessed: 11 November 2026).</li>
  <li>Peace Now and OCHA occupied Palestinian territory (2018) State of Palestine settlements [shapefile]. Humanitarian Data Exchange, CC BY-IGO. Available at: https://data.humdata.org/dataset/state-of-palestine-settlements (Accessed: 11 November 2026).</li>`,
  cbs: `<li>Central Bureau of Statistics (Israel) (2025) List of localities, bycode2024. Available at: https://www.cbs.gov.il/he/publications/doclib/2019/ishuvim/bycode2024.xlsx (Accessed: 11 November 2026). Coordinates converted from the Israeli Transverse Mercator grid.</li>`,
  gaza: `<li>Wikipedia (2026) Gush Katif: Demographics. Available at: https://en.wikipedia.org/wiki/Gush_Katif (Accessed: 11 November 2026). Founding dates from the Settlement Division of the World Zionist Organization; populations from the Central Bureau of Statistics (Israel), List of localities, 31 December 2000.</li>
  <li>Wikidata (2026) Coordinates of the former Gaza settlements. Available at: https://www.wikidata.org (Accessed: 11 November 2026).</li>`,
  law: `<li>United Nations Security Council (2016) Resolution 2334 (S/RES/2334). Available at: https://undocs.org/S/RES/2334(2016) (Accessed: 11 November 2026).</li>
  <li>International Court of Justice (2024) Legal Consequences arising from the Policies and Practices of Israel in the Occupied Palestinian Territory, including East Jerusalem: Advisory Opinion of 19 July 2024. Available at: https://www.icj-cij.org/case/186 (Accessed: 11 November 2026).</li>`,
  jlm: `<li>United Nations Security Council (1980) Resolution 478 (S/RES/478). Available at: https://undocs.org/S/RES/478(1980) (Accessed: 11 November 2026).</li>`,
  golan: `<li>United Nations Security Council (1981) Resolution 497 (S/RES/497). Available at: https://undocs.org/S/RES/497(1981) (Accessed: 11 November 2026).</li>`,
};
const settlementSource = (s) => (s.area === "gaza" ? "gaza" : s.area === "golan" || s.src === "cbs" ? "cbs" : "ocha");
function settlementCardHtml(s) {
  const row = (label, value) => (value ? `<dt>${label}</dt><dd>${value}</dd>` : "");
  const src = settlementSource(s);
  const popNote = { ocha: "OCHA atlas, 2019", cbs: "end of 2024", gaza: "end of 2000" }[src];
  const refs = [SETTLEMENT_REF[src], s.area === "golan" ? SETTLEMENT_REF.golan : SETTLEMENT_REF.law, s.area === "eastjerusalem" ? SETTLEMENT_REF.jlm : ""].join("");
  return `<div class="fiche">
    <div class="fiche-title">${s.name}${s.removed ? " (former)" : ""}</div>
    <dl>
      ${row("Type", SETTLEMENT_TYPE[s.type] || "Settlement")}
      ${row("Status", SETTLEMENT_STATUS[s.area])}
      ${row("Name in Hebrew", s.he ? `<span lang="he" dir="rtl">${s.he}</span>` : "")}
      ${row("Name in Arabic", s.ar ? `<span lang="ar" dir="rtl">${s.ar}</span>` : "")}
      ${row("Governorate", s.gov)}
      ${row("Founded", s.founded || "Not given in the source")}
      ${row("Evacuated", s.removed)}
      ${row("Population", s.pop ? `${Number(s.pop).toLocaleString("en")} (${popNote})` : s.type === "outpost" ? "Not given for outposts" : "Not given in the source")}
      ${row("Location", s.approx ? "Approximate: placed from its label on OCHA's atlas maps, usually within about 500 m" : "")}
    </dl>
    ${src === "ocha" ? `<p class="fiche-text">From OCHA's 2019 atlas, which uses Peace Now's data. Outposts and settlements founded after 2019 are not in it; three later settlements recognised by Israel's statistics bureau are added from its list. Sixteen small outposts and East Jerusalem compounds in OCHA's index could not be placed precisely and are left out.</p>` : ""}
    <details>
      <summary>References (Harvard)</summary>
      <ol class="refs">${refs}${s.ar ? `<li>${WD_NAMES_REF}</li>` : ""}</ol>
    </details>
  </div>`;
}
fetch("data/israeli-settlements.json")
  .then((r) => r.json())
  .then((d) => {
    settlements = d.settlements.map((s) => {
      const outpost = s.type === "outpost";
      const radius = outpost ? 3 : s.pop ? Math.max(3, Math.min(9, Math.sqrt(s.pop) / 30)) : 3.5;
      const m = outpost
        ? L.circleMarker([s.lat, s.lon], { radius, color: SETTLEMENT_COLOR, weight: 2, fillColor: "#fff", fillOpacity: 0.9 })
        : L.circleMarker([s.lat, s.lon], { radius, color: "#fff", weight: 1, fillColor: SETTLEMENT_COLOR, fillOpacity: 0.9 });
      m.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
        if (!compareFrom) showInfoCard(settlementCardHtml(s), "settlement-card");
      });
      return { s, m };
    });
    refreshSettlements();
    updateSettlementOption();
  })
  .catch(() => {});
function refreshSettlements() {
  const year = Number(yearInput.value);
  settlements.forEach(({ s, m }) => {
    const show = (s.founded ? s.founded <= year : year === Number(yearInput.max)) && !(s.removed && year >= s.removed);
    if (show && !settlementLayer.hasLayer(m)) settlementLayer.addLayer(m);
    else if (!show && settlementLayer.hasLayer(m)) settlementLayer.removeLayer(m);
  });
}
function updateSettlementOption() {
  const show = map.getZoom() >= 7 && SETTLEMENT_AREA.contains(map.getCenter());
  if (show === settlementsOffered) return;
  settlementsOffered = show;
  if (show) layerControl.addOverlay(settlementLayer, SETTLEMENT_LABEL);
  else {
    if (map.hasLayer(settlementLayer)) map.removeLayer(settlementLayer);
    layerControl.removeLayer(settlementLayer);
  }
}
map.on("moveend", updateSettlementOption);

// Neighbourhood themes are offered only when the map shows their region;
// moving away removes the options and switches any theme off
const offered = {};
const regionShown = (r) => map.getZoom() >= REGIONS[r].minZoom && REGIONS[r].bounds.contains(map.getCenter());
function updateThemeOptions() {
  Object.keys(REGIONS).forEach((r) => {
    const show = regionShown(r);
    if (show === !!offered[r]) return;
    offered[r] = show;
    Object.entries(THEMES).filter(([, th]) => th.region === r && !th.compareOnly).forEach(([k, th]) => {
      if (show) layerControl.addOverlay(themeLayers[k], `${REGIONS[r].name} · ${th.label}`);
      else {
        if (map.hasLayer(themeLayers[k])) map.removeLayer(themeLayers[k]);
        layerControl.removeLayer(themeLayers[k]);
      }
    });
  });
  fitInfoCard();
}
map.on("moveend", updateThemeOptions);
// Ticking a theme unticks the other themes of its region before Leaflet reads the boxes, whatever their order in the list
layerControl.getContainer().addEventListener("click", (e) => {
  const input = e.target;
  if (input.type !== "checkbox" || input.layerId == null || !input.checked) return;
  const keyOf = (el) => Object.keys(themeLayers).find((k) => themeLayers[k] === layerControl._getLayer(el.layerId).layer);
  const key = keyOf(input);
  if (!key) return;
  layerControl.getContainer().querySelectorAll("input[type=checkbox]").forEach((other) => {
    if (other === input || other.layerId == null) return;
    const k = keyOf(other);
    if (k && THEMES[k].region === THEMES[key].region) other.checked = false;
  });
}, true);

// The layer box folds into a small "Layers" button, like the legend (folded by default on phones)
{
  const box = layerControl.getContainer();
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "legend-toggle layers-toggle";
  btn.textContent = "Layers";
  box.insertBefore(btn, box.firstChild);
  const setFolded = (folded) => {
    box.classList.toggle("folded", folded);
    btn.setAttribute("aria-expanded", String(!folded));
    fitInfoCard();
  };
  btn.addEventListener("click", () => setFolded(!box.classList.contains("folded")));
  setTimeout(() => setFolded(SMALL_SCREEN), 0);
}

// Information card: the fact sheet of a barrier or city, docked under the layer box (top right).
// It stays in place when the map is dragged or zoomed; long content scrolls inside the card.
const infoCard = L.control({ position: "topright" });
let infoBody = null;
infoCard.onAdd = () => {
  const div = L.DomUtil.create("div", "info-card");
  div.hidden = true;
  div.setAttribute("role", "dialog");
  div.setAttribute("aria-label", "Details");
  div.innerHTML = `<button type="button" class="info-close" aria-label="Close the details">×</button><div class="info-body"></div>`;
  infoBody = div.querySelector(".info-body");
  div.querySelector(".info-close").addEventListener("click", closeInfoCard);
  L.DomEvent.disableClickPropagation(div);
  L.DomEvent.disableScrollPropagation(div);
  return div;
};
infoCard.addTo(map);
// Theme picker inside a wall or city card: show a neighbourhood theme, going to Belfast first if needed
infoBody.addEventListener("change", (e) => {
  if (e.target.classList.contains("b7101-select")) {
    const box = e.target.closest("details");
    box.querySelector(".b7101-table").innerHTML = belfast7101Table(e.target.value);
    return;
  }
  if (!e.target.classList.contains("theme-select")) return;
  const key = e.target.value;
  if (!key) {
    const current = activeThemes[e.target.dataset.region];
    if (current) map.removeLayer(themeLayers[current]);
    return;
  }
  const r = THEMES[key].region;
  if (offered[r]) {
    map.addLayer(themeLayers[key]);
  } else {
    map.once("moveend", () => map.addLayer(themeLayers[key]));
    // Already over the region: just zoom in; otherwise go to its main urban area
    if (REGIONS[r].bounds.contains(map.getCenter())) map.setZoom(REGIONS[r].minZoom);
    else map.fitBounds(REGIONS[r].home);
  }
});

// Phones (same rule as the Paris risk map): the card opens in a section under the map, and the map
// shrinks above it instead of being covered. On larger screens it stays docked under the layer box.
const SHEET_QUERY = window.matchMedia("(max-width: 700px)");
let lastTap = null; // where the map was last tapped, to keep that point in view when the map shrinks
map.on("preclick", (e) => { lastTap = { at: e.latlng, time: Date.now() }; });
function placeInfoCard() {
  const card = infoCard.getContainer();
  const sheet = SHEET_QUERY.matches;
  card.classList.toggle("sheet", sheet);
  const home = sheet ? document.body : map._controlCorners.topright;
  if (card.parentNode !== home) home.appendChild(card);
  if (sheet) card.style.maxHeight = card.style.maxWidth = "";
  map.invalidateSize({ pan: false });
}
// The map frame changed height (card opened or closed on a phone): redraw it, keeping the tapped point in view
function resizeForSheet() {
  if (!SHEET_QUERY.matches) return;
  map.invalidateSize({ pan: false });
  const card = infoCard.getContainer();
  if (!card.hidden && lastTap && Date.now() - lastTap.time < 1000) map.panInside(lastTap.at, { padding: [40, 40] });
}
SHEET_QUERY.addEventListener("change", placeInfoCard);
placeInfoCard();

function fitInfoCard() {
  const card = infoCard.getContainer();
  if (!card || card.hidden || SHEET_QUERY.matches) return;
  const mapBox = map.getContainer().getBoundingClientRect();
  const cardTop = card.getBoundingClientRect().top;
  // From the card's top to the bottom of the map frame, less a margin
  card.style.maxHeight = Math.max(160, mapBox.bottom - cardTop - 12) + "px";
  // Never wider than the map frame (a comparison of four cities is wide)
  card.style.maxWidth = Math.max(240, mapBox.width - 24) + "px";
}
function showInfoCard(html, extraClass) {
  const card = infoCard.getContainer();
  compareFrom = null;
  infoBody.innerHTML = html;
  card.className = "info-card leaflet-control" + (extraClass ? " " + extraClass : "") + (SHEET_QUERY.matches ? " sheet" : "");
  card.hidden = false;
  fitInfoCard();
  infoBody.scrollTop = 0;
  card.scrollTop = 0;
  resizeForSheet();
}
function closeInfoCard() {
  const card = infoCard.getContainer();
  compareFrom = null;
  if (card.hidden) return;
  card.hidden = true;
  resizeForSheet();
}
window.addEventListener("resize", fitInfoCard);
// Opening or closing a section changes nothing in the card's frame; the content scrolls
// While a second city is being chosen, a click on empty map keeps the card open
map.on("click", () => {
  if (!compareFrom) closeInfoCard();
});

// Place names: English, with the native name where known. More appear as you zoom in.
const nativeNames = document.getElementById("native-names");
let labelData = null;
fetch("data/labels-countries.json")
  .then((r) => r.json())
  .then((countries) => {
    fetch("data/labels-places.json")
      .then((r) => r.json())
      .then((places) => {
        fetch("data/labels-natural.json")
          .then((r) => r.json())
          .then((natural) => {
            labelData = { countries, places, natural, census: {}, profiles: {} };
            fetch("data/country-profiles.json").then((r) => r.json()).then((p) => { labelData.profiles = p; }).catch(() => {});
            fetch("data/city-census.json")
              .then((r) => r.json())
              .then((census) => {
                labelData.census = census;
                renderLabels();
              })
              .catch(() => renderLabels());
          });
      });
  });

function labelIcon(en, native, kind) {
  // English sits just above the native name, in a smaller, more transparent style.
  // Native names are shown only when the switch is on and they differ from the English name.
  const showSub = nativeNames.checked && native && native.toLowerCase() !== en.toLowerCase();
  const sub = showSub ? `<small>${native}</small>` : "";
  return L.divIcon({ className: `map-label ${kind}`, html: `<span class="label-inner"><span class="label-en">${en}</span>${sub}</span>`, iconSize: null });
}

const NATIONAL_REFS = `<li>International Labour Organization, UNODC and UN DESA, via World Bank (2026) World Development Indicators. Available at: https://data.worldbank.org/ (Accessed: 10 November 2026).</li>
        <li>UNHCR (2026) Refugee Data Finder. Available at: https://www.unhcr.org/refugee-statistics/ (Accessed: 10 November 2026).</li>
        <li>Central Intelligence Agency (2026) The World Factbook, via factbook.json. Available at: https://github.com/factbook/factbook.json (Accessed: 10 November 2026).</li>`;

// National context on a city card: always labelled, never presented as figures for the city
function nationalRows(country) {
  const p = labelData.profiles[country];
  if (!p) return [];
  const n = (v) => Number(v).toLocaleString("en");
  const item = (label, key, show) => (p[key] ? [[label, `${show(p[key][0])} (${p[key][1]})`]] : []);
  const text = (label, key) => (p[key] ? [[label, p[key]]] : []);
  return [
    ...item("Population", "pop", n),
    ...item("GDP per person", "gdp", (v) => `US$${n(Math.round(v))}`),
    ...item("GDP per person, purchasing power", "ppp", (v) => `$${n(Math.round(v))}`),
    ...item("Unemployment", "unemp", (v) => `${v}% of the labour force`),
    ...item("Employed", "emp", (v) => `${v}% of people aged 15+`),
    ...item("Income inequality (Gini)", "gini", (v) => v),
    ...item("Homicide", "hom", (v) => `${v} per 100,000 people`),
    ...item("Born abroad", "migr", (v) => `${v}% of residents`),
    ...item("Net migration", "net", (v) => `${v > 0 ? "+" : ""}${n(v)} people`),
    ...item("Refugees hosted", "refugees", n),
    ...item("Asylum seekers", "asylum", n),
    ...text("Ethnic groups", "ethnic"),
    ...text("Religions", "religion"),
    ...text("Languages", "language"),
  ];
}
function nationalHtml(country) {
  const rows = nationalRows(country);
  if (!rows.length) return "";
  return `<details>
      <summary>National figures: ${country} (not specific to this city)</summary>
      <dl>${rows.map(([l, v]) => `<dt>${l}</dt><dd>${v}</dd>`).join("")}</dl>
    </details>`;
}

// Country card: click a country's name on the map
const COUNTRY_REFS = {
  wb: "World Bank (2026) World Development Indicators, including ILO employment estimates and UNODC homicide data. Available at: https://data.worldbank.org/ (Accessed: 11 November 2026).",
  pip: "World Bank (2026) Poverty and Inequality Platform: median daily income or consumption per person, latest national survey. Available at: https://pip.worldbank.org/ (Accessed: 11 November 2026).",
  un: "United Nations, Department of Economic and Social Affairs, Population Division (2025) International Migrant Stock 2024: destination and origin. Available at: https://www.un.org/development/desa/pd/content/international-migrant-stock (Accessed: 11 November 2026).",
  unhcr: "UNHCR (2026) Refugee Data Finder. Available at: https://www.unhcr.org/refugee-statistics/ (Accessed: 11 November 2026).",
  fb: "Central Intelligence Agency (2026) The World Factbook, via factbook.json. Available at: https://github.com/factbook/factbook.json (Accessed: 11 November 2026).",
  es: "Eurostat (2026) Immigration and emigration by citizenship (migr_imm1ctz, migr_emi1ctz), population by citizenship (migr_pop1ctz) and police-recorded offences (crim_off_cat). Available at: https://ec.europa.eu/eurostat/web/migration-asylum (Accessed: 11 November 2026).",
  rec: "Wikipedia (n.d.) List of states with limited recognition. Available at: https://en.wikipedia.org/wiki/List_of_states_with_limited_recognition (Accessed: 11 November 2026).",
  trnc: "Wikipedia (n.d.) Northern Cyprus, citing the TRNC Statistical Institute for population (2021) and GDP (2018). Available at: https://en.wikipedia.org/wiki/Northern_Cyprus (Accessed: 11 November 2026); Devlet Planlama Örgütü (2013) KKTC Nüfus Sayımı 2011: kesin sonuçlar, ikinci aşama (archived).",
};
function countryCardHtml(en) {
  const p = labelData.profiles[en] || {};
  const n = (v) => Number(v).toLocaleString("en");
  const money = (v) => (v >= 1e12 ? `US$${(v / 1e12).toFixed(2)} trillion` : v >= 1e9 ? `US$${(v / 1e9).toFixed(1)} billion` : `US$${n(Math.round(v))}`);
  const row = (label, value) => (value ? `<dt>${label}</dt><dd>${value}</dd>` : "");
  const yr = (pair, show) => (pair ? `${show(pair[0])} (${pair[1]})` : "");
  const fold = (title, rows) => (rows.trim() ? `<details><summary>${title}</summary><dl>${rows}</dl></details>` : "");
  const list = (pairs) => pairs.map(([k, v]) => `${k} ${n(v)}`).join(", ");
  const life = p.lifeM || p.lifeF ? `Men ${p.lifeM ? p.lifeM[0].toFixed(1) : "?"} years, women ${p.lifeF ? p.lifeF[0].toFixed(1) : "?"} years (${(p.lifeM || p.lifeF)[1]})` : "";
  const crime = p.euCrime
    ? `Police-recorded offences per 100,000 people, ${p.euCrime[1]}: intentional homicide ${p.euCrime[0].ICCS0101 ?? "n/a"}, robbery ${p.euCrime[0].ICCS0401 ?? "n/a"}, burglary ${p.euCrime[0].ICCS0501 ?? "n/a"}, burglary of homes ${p.euCrime[0].ICCS0502 ?? "n/a"}.`
    : "";
  const sectors = p.agr || p.ind || p.srv ? `Agriculture ${p.agr ? p.agr[0].toFixed(1) : "?"}%, industry ${p.ind ? p.ind[0].toFixed(1) : "?"}%, services ${p.srv ? p.srv[0].toFixed(1) : "?"}% of GDP (${(p.agr || p.ind || p.srv)[1]})` : "";
  // Profiles with their own sources (regions not covered by the international datasets) list only those
  const refs = p.refs || [COUNTRY_REFS.wb, p.median ? COUNTRY_REFS.pip : "", COUNTRY_REFS.un, COUNTRY_REFS.unhcr, COUNTRY_REFS.fb, p.euImm || p.euForeign || p.euCrime ? COUNTRY_REFS.es : "", p.status ? COUNTRY_REFS.rec : "", p.source === "trnc" ? COUNTRY_REFS.trnc : ""].filter(Boolean);
  return `<div class="fiche country-fiche">
    <div class="fiche-title">${en}</div>
    <dl>
      ${row("Country", p.official || en)}
      ${row("Status", p.status)}
    </dl>
    ${fold("Population", `
      ${row("Inhabitants", yr(p.pop, n))}
      ${row("Where people live", p.popNote)}
      ${row("Life expectancy at birth", life)}
      ${row("Ethnic groups", p.ethnic)}
      ${row("Religion", p.religion)}
      ${row("Languages", p.languages)}
      ${row("Born abroad", yr(p.migr, (v) => `${v}% of residents`))}
      ${row("Foreign citizens", yr(p.euForeign, (v) => `${v}% of residents`))}
      ${row("Immigrants living here", p.immTot ? `${n(p.immTot)} in 2024; mainly from ${list(p.immTop)}` : "")}
      ${row("Emigrants living abroad", p.emiTot ? `${n(p.emiTot)} in 2024; mainly in ${list(p.emiTop)}` : "")}
      ${row("Immigration in the year", yr(p.euImm, n))}
      ${row("Emigration in the year", yr(p.euEmi, n))}
      ${row("Net migration", yr(p.net, (v) => `${v > 0 ? "+" : ""}${n(v)} people`))}
      ${row("Refugees hosted", yr(p.refugees, n))}
      ${row("Asylum seekers", yr(p.asylum, n))}`)}
    ${fold("Surface", `
      ${row("Area", p.area || (p.areaKm ? `${n(p.areaKm[0])} sq km` : ""))}
      ${row("Note", p.areaNote)}`)}
    ${fold("Economy", `
      ${row("GDP", yr(p.gdpTot, money) + (p.gdpNote ? `. ${p.gdpNote}` : ""))}
      ${row("GDP per person", yr(p.gdp, (v) => `US$${n(Math.round(v))}`) + (p.gdp && euroNow(p.gdp[0], "USD", p.gdp[1]) ? `; ${euroNow(p.gdp[0], "USD", p.gdp[1])}` : ""))}
      ${row("GDP per person, purchasing power", yr(p.ppp, (v) => `$${n(Math.round(v))}`))}
      ${row("Median income or consumption", p.median ? `$${p.median[0]} a day per person, ${p.median[2]} survey, in 2021 purchasing-power dollars (${p.median[1]})` : "")}
      ${row("Living below half the median income", yr(p.relpov, (v) => `${v}% of people`))}
      ${row("Poverty", p.poverty)}
      ${row("Employed", yr(p.emp, (v) => `${v}% of people aged 15+`))}
      ${row("Unemployment", yr(p.unemp, (v) => `${v}% of the labour force`))}
      ${row("Income inequality (Gini)", yr(p.gini, (v) => v))}
      ${row("Sectors", sectors)}
      ${row("Main industries", p.industries)}`)}
    ${fold("Criminality", `
      ${row("Homicide", yr(p.hom, (v) => `${v} per 100,000 people`))}
      ${row("Recorded offences", crime)}
      ${row("Note", p.crimeNote)}`)}
    <button type="button" class="compare-btn compare-maps-btn" data-country-compare="${en.replace(/"/g, "&quot;")}">Compare with up to 3 other countries</button>
    <details>
      <summary>References (Harvard)</summary>
      <ol class="refs">${refs.map((r) => `<li>${r}</li>`).join("")}</ol>
    </details>
  </div>`;
}

// Country comparison: up to 4 countries side by side on a wide page, from the same profiles as the country cards
let comparedCountries = [];
const CC_ROWS = [
  ["Population", [
    ["Inhabitants", (p) => p.pop, (v) => Number(v).toLocaleString("en")],
    ["Area", (p) => p.areaKm, (v) => `${Number(v).toLocaleString("en")} sq km`],
    ["People per sq km", (p) => (p.pop && p.areaKm ? [Math.round(p.pop[0] / p.areaKm[0]), p.pop[1]] : null), (v) => v.toLocaleString("en")],
    ["Life expectancy, men", (p) => p.lifeM, (v) => `${v.toFixed(1)} years`],
    ["Life expectancy, women", (p) => p.lifeF, (v) => `${v.toFixed(1)} years`],
    ["Born abroad", (p) => p.migr, (v) => `${v}% of residents`],
    ["Immigrants living here", (p) => (p.immTot ? [p.immTot, 2024] : null), (v) => v.toLocaleString("en")],
    ["Emigrants living abroad", (p) => (p.emiTot ? [p.emiTot, 2024] : null), (v) => v.toLocaleString("en")],
    ["Net migration", (p) => p.net, (v) => `${v > 0 ? "+" : ""}${v.toLocaleString("en")}`, "signed"],
    ["Refugees hosted", (p) => p.refugees, (v) => v.toLocaleString("en")],
    ["Asylum seekers", (p) => p.asylum, (v) => v.toLocaleString("en")],
  ]],
  ["Economy", [
    ["GDP", (p) => p.gdpTot, (v) => (v >= 1e12 ? `US$${(v / 1e12).toFixed(2)} trillion` : v >= 1e9 ? `US$${(v / 1e9).toFixed(1)} billion` : `US$${Math.round(v).toLocaleString("en")}`)],
    ["GDP per person", (p) => p.gdp, (v) => `US$${Math.round(v).toLocaleString("en")}`],
    ["GDP per person, purchasing power", (p) => p.ppp, (v) => `$${Math.round(v).toLocaleString("en")}`],
    ["Median income or consumption a day", (p) => (p.median ? [p.median[0], p.median[1]] : null), (v) => `$${v}`],
    ["Living below half the median income", (p) => p.relpov, (v) => `${v}%`],
    ["Employed (people aged 15+)", (p) => p.emp, (v) => `${v}%`],
    ["Unemployment", (p) => p.unemp, (v) => `${v}%`],
    ["Income inequality (Gini)", (p) => p.gini, (v) => v],
    ["Agriculture, share of GDP", (p) => p.agr, (v) => `${v.toFixed(1)}%`],
    ["Industry, share of GDP", (p) => p.ind, (v) => `${v.toFixed(1)}%`],
    ["Services, share of GDP", (p) => p.srv, (v) => `${v.toFixed(1)}%`],
  ]],
  ["Criminality", [["Homicides per 100,000 people", (p) => p.hom, (v) => v]]],
];
function countryCompareHtml() {
  const P = labelData.profiles, C = comparedCountries;
  const head = C.map((c) => `<th>${c}${C.length > 1 ? ` <button type="button" class="cc-remove" data-cc-remove="${c.replace(/"/g, "&quot;")}" aria-label="Remove ${c}">×</button>` : ""}</th>`).join("");
  const body = CC_ROWS.map(([group, rows]) => {
    const lines = rows.map(([label, get, fmt, kind]) => {
      const vals = C.map((c) => get(P[c] || {}));
      if (vals.every((x) => !x)) return "";
      const max = Math.max(...vals.map((x) => (x ? Math.abs(x[0]) : 0)));
      return `<tr><th>${label}</th>${vals.map((x) => {
        if (!x) return `<td class="oc-na">–</td>`;
        const w = max ? Math.round((100 * Math.abs(x[0])) / max) : 0;
        return `<td class="oc-v" style="--w:${w}%">${fmt(x[0])}<small>${x[1]}</small></td>`;
      }).join("")}</tr>`;
    }).join("");
    return lines ? `<tr class="cc-group"><th colspan="${C.length + 1}">${group}</th></tr>${lines}` : "";
  }).join("");
  const text = (label, key) => `<tr><th>${label}</th>${C.map((c) => `<td class="cc-text">${(P[c] || {})[key] || "–"}</td>`).join("")}</tr>`;
  const options = Object.keys(P).filter((c) => !C.includes(c)).sort().map((c) => `<option value="${c.replace(/"/g, "&quot;")}"></option>`).join("");
  return `<div class="fiche">
    <div class="fiche-title">Countries compared</div>
    <p class="fiche-text">Each figure is the latest the source publishes, with its year; years can differ between countries. The bar shows each value against the largest in its row.</p>
    ${C.length < 4 ? `<div class="cc-add"><input type="text" list="cc-list" class="cc-input" placeholder="Add a country (${4 - C.length} more)" aria-label="Add a country to the comparison"><datalist id="cc-list">${options}</datalist></div>` : `<p class="cite">Four countries is the maximum; remove one with × to add another.</p>`}
    <div class="hist-wrap"><table class="hist-table oc-table cc-table"><thead><tr><th></th>${head}</tr></thead><tbody>${body}
      <tr class="cc-group"><th colspan="${C.length + 1}">People</th></tr>${text("Ethnic groups", "ethnic")}${text("Religion", "religion")}${text("Languages", "language")}</tbody></table></div>
    <p class="cite">Sources as on the country cards: World Bank World Development Indicators (with ILO and UNODC data), the World Bank Poverty and Inequality Platform, UN DESA International Migrant Stock 2024, UNHCR and the CIA World Factbook. Recorded crime other than homicide is left out because laws and police recording differ too much between countries to compare.</p>
    <details><summary>References (Harvard)</summary><ol class="refs">${[COUNTRY_REFS.wb, COUNTRY_REFS.pip, COUNTRY_REFS.un, COUNTRY_REFS.unhcr, COUNTRY_REFS.fb].map((r) => `<li>${r}</li>`).join("")}</ol></details>
  </div>`;
}
function showCountryCompare() {
  showInfoCard(countryCompareHtml(), "wide-page");
  const input = document.querySelector(".cc-input");
  if (!input) return;
  const add = () => {
    const v = input.value.trim();
    const hit = Object.keys(labelData.profiles).find((c) => c.toLowerCase() === v.toLowerCase());
    if (hit && !comparedCountries.includes(hit) && comparedCountries.length < 4) { comparedCountries.push(hit); showCountryCompare(); }
  };
  input.addEventListener("change", add);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
  L.DomEvent.disableClickPropagation(input);
}

// City popup: population and census details, from data/city-census.json where available
const NOT_FOUND = "Not found yet in the sources checked so far; see the national figures below.";
const GAZETTEER_REFS = [
  "GeoNames (n.d.) GeoNames gazetteer, cities with population above 15,000. Available at: https://download.geonames.org/export/dump/ (Accessed: 6 November 2026).",
  "Natural Earth (n.d.) Populated places and urban areas, 10m. Available at: https://www.naturalearthdata.com/ (Accessed: 6 November 2026).",
];
// Euro equivalents of non-euro incomes: converted at the average exchange rate of the figure's own year,
// then brought to the latest month of euro-area HICP (the same month as the wall costs)
let fxData = null;
let priceNow = null;
fetch("data/fx-eur.json").then((r) => r.json()).then((d) => { fxData = d; }).catch(() => {});
fetch("data/price-index.json").then((r) => r.json()).then((d) => { priceNow = { month: d.month, eur: d.history[d.month].eur }; }).catch(() => {});
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function euroNow(amount, cur, year) {
  if (!fxData || !priceNow) return "";
  const rates = fxData.per_eur[cur];
  const y = String(year);
  if (!rates || !rates[y] || !fxData.hicp[y]) return "";
  const v = (amount / rates[y]) * (priceNow.eur / fxData.hicp[y]);
  const step = v < 1000 ? 1 : v < 10000 ? 10 : v < 100000 ? 100 : 1000;
  const [py, pm] = priceNow.month.split("-");
  return `≈ €${(Math.round(v / step) * step).toLocaleString("en")} in ${MONTH_NAMES[Number(pm) - 1]} ${py} prices`;
}
// Insert the euro equivalent after each listed amount: inside its bracket when one follows (unless the bracket holds a national comparison)
function withEuro(text, fx) {
  if (!text || !fx) return text;
  let out = text;
  let from = 0;
  for (const [s, cur, year] of fx) {
    const i = out.indexOf(s, from);
    if (i < 0) continue;
    const amount = Number(s.replace(/[^\d.]/g, ""));
    const note = euroNow(amount, cur, year);
    let end = i + s.length;
    if (!note) { from = end; continue; }
    const br = out.slice(end).match(/^ \(([^()]*)\)/);
    if (br && !/national/i.test(br[1])) {
      const close = end + br[0].length - 1;
      out = `${out.slice(0, close)}; ${note}${out.slice(close)}`;
      from = close + note.length + 2;
    } else {
      out = `${out.slice(0, end)} (${note})${out.slice(end)}`;
      from = end + note.length + 3;
    }
  }
  return out;
}

// What a city card and the comparison both show
function cityFields(en, meta) {
  const census = (labelData && labelData.census) || {};
  // Records with coordinates only apply to the city of that name within 60 km (several places share a name);
  // a namesake in another country keeps its own record under "Name, Country"
  const near = (r) => r && (r.lat == null || Math.hypot((r.lon - meta.lon) * Math.cos((meta.lat * Math.PI) / 180), r.lat - meta.lat) * 111 <= 60);
  let c = [census[en], census[`${en}, ${meta.country}`]].find(near) || null;
  const pop = meta.pop ? `${Number(meta.pop).toLocaleString("en")} (GeoNames or Natural Earth estimate)` : "Not documented";
  // The census row falls back on the gazetteer estimate; a pre-war warning stays with the figure it qualifies
  const censusValue = c && c.population
    ? `${c.census_year}: ${Number(c.population).toLocaleString("en")}${c.area_note ? ` (${c.area_note})` : ""}`
    : `No census figure found yet. Estimate: ${pop}`;
  return {
    c,
    country: (c && c.country_note) || meta.country || "Not documented",
    census: `${censusValue}${c && c.pre_war ? `<br>${c.pre_war}` : ""}`,
    density: meta.density ? `${Number(meta.density).toLocaleString("en")} per km² (built-up area of ${Number(meta.area_km2).toLocaleString("en")} km²; Natural Earth urban areas)` : "Not available (no built-up area matched to this city)",
    ethnic: (c && c.ethnic) || NOT_FOUND,
    language: (c && c.language) || NOT_FOUND,
    religion: (c && c.religion) || NOT_FOUND,
    economy: (c && withEuro(c.economy, c.fx)) || "",
    crime: (c && c.crime) || NOT_FOUND,
    cite: (c && c.cite) || "",
    refs: [...GAZETTEER_REFS, ...((c && c.sources) || [])],
  };
}

// Arabic (and Hebrew) names under the title of places in Israel, Palestine and Syria, from Wikidata
const WD_NAMES_REF = "Wikidata (2026) Arabic and Hebrew labels of places in Israel, Palestine and Syria, matched by name and position. Available at: https://www.wikidata.org (Accessed: 20 November 2026).";
function placeNamesHtml(o) {
  const parts = [o.ar ? `<span lang="ar" dir="rtl">${o.ar}</span> <small>Arabic</small>` : "", o.he ? `<span lang="he" dir="rtl">${o.he}</span> <small>Hebrew</small>` : ""].filter(Boolean);
  return parts.length ? `<div class="fiche-names">${parts.join(" · ")}</div>` : "";
}
function cityPopupHtml(en, meta) {
  const f = cityFields(en, meta);
  const row = (label, value) => `<dt>${label}</dt><dd>${value}</dd>`;
  const fold = (title, content) => `<details>
      <summary>${title}</summary>
      <div class="fiche-text">${content}</div>
    </details>`;
  const region = cityRegion(meta);
  const income = `${f.economy || (region ? "" : NOT_FOUND)}${region ? themePickerHtml([region]) : ""}${["us", "mx"].includes(region) && window.borderTimelineHtml ? window.borderTimelineHtml() : ""}`;
  return `<div class="fiche city-fiche">
    <div class="fiche-title">${en}</div>
    ${placeNamesHtml(meta)}
    <div class="compare-actions">
      <button type="button" class="compare-btn" data-compare>Compare with another city</button>
      ${region ? `<button type="button" class="compare-btn compare-maps-btn" data-layer-compare="${region}">Compare neighbourhood maps side by side</button>` : ""}
    </div>
    ${playButtonHtml(en === "Belfast" ? "belfast" : region === "us" ? "us" : "")}
    <dl>
      ${row("Country", f.country)}
      ${row("Latest census", f.census)}
      ${row("Population density", f.density)}
    </dl>
    ${fold("Ethnic / national groups", f.ethnic)}
    ${fold("Languages", f.language)}
    ${fold("Religion", f.religion)}
    ${fold("Income and employment", income)}
    ${fold("Criminality", f.crime)}
    ${en === "Belfast" ? belfastHistoryHtml() + belfast7101Html() + belfastBandsHtml() : ""}
    ${region === "ni" ? niJobsHtml(en === "Belfast") : ""}
    ${nationalHtml(meta.country)}
    <details>
      <summary>References (Harvard)</summary>
      <p class="cite">In-text: (GeoNames, n.d.; Natural Earth, n.d.)${f.cite ? "; " + f.cite : ""}</p>
      <ol class="refs">
        ${f.refs.map((r) => `<li>${r}</li>`).join("")}
        ${labelData.profiles[meta.country] ? NATIONAL_REFS : ""}
        ${meta.ar ? `<li>${WD_NAMES_REF}</li>` : ""}
      </ol>
    </details>
  </div>`;
}

// Comparing cities (2 to 4): from a city card, type a name or click a city on the map
const MAX_COMPARE = 4;
let currentCity = null;
let currentComparison = null; // the cities shown side by side
let compareFrom = null; // the cities already chosen, while the visitor is choosing the next one
const sameCity = (a, b) => a.en === b.en && a.meta.lat === b.meta.lat;
function showCity(city) {
  showInfoCard(cityPopupHtml(city.en, city.meta), "city-card");
  currentCity = city;
  currentComparison = null;
}
function showComparePicker(chosen) {
  const names = chosen.map((c) => c.en);
  const title = names.length === 1 ? `Compare ${names[0]} with…` : `Add a city to ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  showInfoCard(`<div class="fiche">
    <div class="fiche-title">${title}</div>
    <p class="fiche-text">Type a city's name, or click a city on the map. Up to ${MAX_COMPARE} cities can be compared.</p>
    <input id="compare-input" class="compare-input" type="search" placeholder="City name" aria-label="City to compare with" autocomplete="off">
    <ul id="compare-list" class="compare-list"></ul>
    <button type="button" class="compare-btn" data-compare-back>${chosen.length > 1 ? "Back to the comparison" : `Back to ${names[0]}`}</button>
  </div>`, "city-card");
  compareFrom = chosen;
  currentCity = chosen[0];
  currentComparison = chosen.length > 1 ? chosen : null;
  infoBody.querySelector("#compare-input").focus();
}
const plainName = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function listCompareMatches(text) {
  const q = plainName(text.trim());
  const list = infoBody.querySelector("#compare-list");
  if (!list) return;
  if (!q) { list.innerHTML = ""; return; }
  const found = [];
  labelData.places.forEach((p, i) => {
    const name = plainName(p.en);
    if (name.includes(q) && !compareFrom.some((c) => sameCity(c, { en: p.en, meta: p }))) found.push({ p, i, starts: name.startsWith(q) });
  });
  found.sort((a, b) => b.starts - a.starts || (b.p.pop || 0) - (a.p.pop || 0));
  list.innerHTML = found.length
    ? found.slice(0, 8).map(({ p, i }) => `<li><button type="button" data-pick="${i}">${p.en}<small>${p.country || ""}</small></button></li>`).join("")
    : "<li class=\"compare-none\">No city of that name on the map</li>";
}
function comparisonHtml(cities) {
  const fs = cities.map((c) => cityFields(c.en, c.meta));
  const cols = (xs) => `<div class="cmp-pair" style="grid-template-columns: repeat(${xs.length}, minmax(0, 1fr))">${xs.map((x) => `<div>${x}</div>`).join("")}</div>`;
  const row = (label, key) => `<dt>${label}</dt><dd>${cols(fs.map((f) => f[key]))}</dd>`;
  const fold = (title, xs) => `<details>
      <summary>${title}</summary>
      <div class="fiche-text">${cols(xs)}</div>
    </details>`;
  const nat = cities.map((c) => nationalRows(c.meta.country));
  const labels = [...new Set(nat.flat().map(([l]) => l))];
  const val = (rows, l) => (rows.find(([k]) => k === l) || [, "Not available"])[1];
  const national = labels.length
    ? `<details>
      <summary>National figures (not specific to these cities)</summary>
      <dl>${labels.map((l) => `<dt>${l}</dt><dd>${cols(nat.map((rows) => val(rows, l)))}</dd>`).join("")}</dl>
    </details>`
    : "";
  const refs = [...new Set(fs.flatMap((f) => f.refs))];
  const cites = [...new Set(["(GeoNames, n.d.; Natural Earth, n.d.)", ...fs.map((f) => f.cite)].filter(Boolean))].join("; ");
  const names = cities.map((c) => c.en);
  const head = cities.map((c, i) => `${c.en} <button type="button" class="cmp-remove" data-compare-remove="${i}" aria-label="Remove ${c.en} from the comparison" title="Remove">×</button>`);
  return `<div class="fiche">
    <div class="fiche-title">${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}</div>
    <div class="compare-actions">
      ${cities.length < MAX_COMPARE ? `<button type="button" class="compare-btn" data-compare-add>Add a city (up to ${MAX_COMPARE})</button>` : ""}
      <button type="button" class="compare-btn" data-compare-back>Back to ${cities[0].en}</button>
    </div>
    <p class="fiche-text">Figures come from different years and national definitions, so compare them with care.</p>
    ${cols(head).replace('class="cmp-pair"', 'class="cmp-pair cmp-head"')}
    <dl>
      ${row("Country", "country")}
      ${row("Latest census", "census")}
      ${row("Population density", "density")}
    </dl>
    ${fold("Ethnic / national groups", fs.map((f) => f.ethnic))}
    ${fold("Languages", fs.map((f) => f.language))}
    ${fold("Religion", fs.map((f) => f.religion))}
    ${fold("Income and employment", fs.map((f) => f.economy || NOT_FOUND))}
    ${fold("Criminality", fs.map((f) => f.crime))}
    ${national}
    <details>
      <summary>References (Harvard)</summary>
      <p class="cite">In-text: ${cites}</p>
      <ol class="refs">${refs.map((r) => `<li>${r}</li>`).join("")}${NATIONAL_REFS}</ol>
    </details>
  </div>`;
}
function showComparison(cities) {
  showInfoCard(comparisonHtml(cities), `city-card compare-card compare-${cities.length}`);
  currentCity = cities[0];
  currentComparison = cities;
}
// Adds a city to the comparison being built, or shows it on its own
function chooseCity(city) {
  if (compareFrom) {
    if (!compareFrom.some((c) => sameCity(c, city))) showComparison([...compareFrom, city]);
  } else showCity(city);
}
infoBody.addEventListener("click", (e) => {
  if (e.target.closest("[data-show-crossings]")) { e.stopPropagation(); crossingsLayer.addTo(map); map.fitBounds([[31.21, 34.2], [31.6, 34.58]]); return; }
  if (e.target.closest("[data-country-compare]")) { e.stopPropagation(); comparedCountries = [e.target.closest("[data-country-compare]").dataset.countryCompare]; showCountryCompare(); return; }
  if (e.target.closest("[data-cc-remove]")) { e.stopPropagation(); comparedCountries = comparedCountries.filter((c) => c !== e.target.closest("[data-cc-remove]").dataset.ccRemove); showCountryCompare(); return; }
  if (e.target.closest("[data-channel-page]")) { e.stopPropagation(); showInfoCard(channelPageHtml(), "wide-page"); return; }
  if (e.target.closest("[data-back-calais]")) {
    e.stopPropagation();
    const b = barriers.find((x) => /^Calais port/.test(x.feature.properties.name || ""));
    if (b) showInfoCard(popupHtml(b.feature.properties));
    return;
  }
  const lcBtn = e.target.closest("[data-layer-compare]");
  if (lcBtn) {
    e.stopPropagation();
    openLayerCompare(lcBtn.dataset.layerCompare, lcBtn.dataset.play);
    return;
  }
  const pick = e.target.closest("[data-pick]");
  const remove = e.target.closest("[data-compare-remove]");
  // These buttons redraw the card: stop here, or the map sees a click from a removed element and closes it
  if (e.target.closest("[data-pick], [data-compare], [data-compare-add], [data-compare-remove], [data-compare-back]")) e.stopPropagation();
  if (pick) {
    const meta = labelData.places[Number(pick.dataset.pick)];
    chooseCity({ en: meta.en, meta });
  } else if (remove) {
    const rest = currentComparison.filter((_, i) => i !== Number(remove.dataset.compareRemove));
    if (rest.length > 1) showComparison(rest);
    else showCity(rest[0]);
  } else if (e.target.closest("[data-compare]")) {
    showComparePicker([currentCity]);
  } else if (e.target.closest("[data-compare-add]")) {
    showComparePicker(currentComparison);
  } else if (e.target.closest("[data-compare-back]")) {
    if (compareFrom && compareFrom.length > 1) showComparison(compareFrom);
    else showCity(currentCity);
  }
});
infoBody.addEventListener("input", (e) => {
  if (e.target.id === "compare-input") listCompareMatches(e.target.value);
});
infoBody.addEventListener("keydown", (e) => {
  if (e.target.id !== "compare-input" || e.key !== "Enter") return;
  const first = infoBody.querySelector("[data-pick]");
  if (first) first.click();
});

function renderLabels() {
  if (!labelData) return;
  labelLayer.clearLayers();
  const zoom = map.getZoom();
  const bounds = map.getBounds();
  // Greedy placement: a label is skipped if its box would overlap one already placed,
  // so the biggest names win and more appear as you zoom in
  const placed = [];
  const showNative = nativeNames.checked;
  const hits = (list, x, y, w, h) => list.some((b) => x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y);
  const boxOf = (en, native, lat, lon, kind) => {
    const pt = map.latLngToContainerPoint([lat, lon]);
    const sub = showNative && native && native.toLowerCase() !== en.toLowerCase();
    const w = en.length * (kind === "country" ? 7.5 : 6.5) + 8;
    const h = kind === "country" ? (sub ? 30 : 16) : (sub ? 26 : 14);
    return { pt, w, h };
  };
  // Space kept free for capitals: a country name moves off its capital instead of hiding it
  let reserved = [];
  function place(en, native, lat, lon, kind, meta = null, offsets = [[0, 0]]) {
    const { pt, w, h } = boxOf(en, native, lat, lon, kind);
    let x, y, dx, dy, ok = false;
    for ([dx, dy] of offsets) {
      x = pt.x + dx - w / 2;
      y = pt.y + dy - h / 2;
      if (!hits(placed, x, y, w, h) && !(kind === "country" && hits(reserved, x, y, w, h))) { ok = true; break; }
    }
    if (!ok) return;
    placed.push({ x, y, w, h });
    if (dx || dy) ({ lat, lng: lon } = map.containerPointToLatLng([pt.x + dx, pt.y + dy]));
    if (meta) {
      // Cities and capitals are clickable: the card shows population and census details
      L.marker([lat, lon], { icon: labelIcon(en, native, kind), keyboard: false })
        .on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          chooseCity({ en, meta });
        })
        .addTo(labelLayer);
    } else if (kind === "country" && labelData.profiles[en]) {
      // Country names open a card with national figures
      L.marker([lat, lon], { icon: labelIcon(en, native, kind), keyboard: false })
        .on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          if (!compareFrom) showInfoCard(countryCardHtml(en), "country-card");
        })
        .addTo(labelLayer);
    } else {
      L.marker([lat, lon], { icon: labelIcon(en, native, kind), interactive: false, keyboard: false }).addTo(labelLayer);
    }
  }
  // Countries: largest rank first; more ranks are allowed as you zoom in
  const maxRank = zoom <= 2 ? 2 : zoom <= 3 ? 3 : zoom <= 4 ? 4 : zoom <= 5 ? 5 : 7;
  const countries = labelData.countries
    .filter((c) => c.rank <= maxRank && bounds.contains([c.lat, c.lon]))
    .sort((a, b) => a.rank - b.rank);
  // Cities: from zoom 4, most important first, never repeating a country name.
  // Capitals come straight after the countries and show from zoom 4 whatever their size,
  // so a river, a mountain or a smaller town never takes their place.
  const countryNames = new Set(labelData.countries.map((c) => c.en));
  const visible = (p) => (p.cap ? 4 : Math.max(p.min_zoom, 4)) <= zoom && !countryNames.has(p.en) && bounds.contains([p.lat, p.lon]);
  const byImportance = (a, b) => a.min_zoom - b.min_zoom;
  const capitals = labelData.places.filter((p) => p.cap && visible(p)).sort(byImportance);
  reserved = capitals.map((p) => {
    const { pt, w, h } = boxOf(p.en, p.native, p.lat, p.lon, "capital");
    return { x: pt.x - w / 2, y: pt.y - h / 2, w, h };
  });
  // A country name tries its own spot first, then nudges up or down until it clears its capital
  const nudges = [[0, 0], [0, 22], [0, -22], [0, 40], [0, -40], [0, 58], [0, -58]];
  for (const c of countries) place(c.en, c.native, c.lat, c.lon, "country", null, nudges);
  // Two capitals close together (Kinshasa and Brazzaville, Rome and Vatican City) stack instead of hiding one another
  for (const p of capitals) place(p.en, p.native, p.lat, p.lon, "capital", p, [[0, 0], [0, 15], [0, -15]]);
  // Rivers and mountains (serif, natural features): after the capitals, before the other cities
  for (const n of labelData.natural || []) {
    if (!bounds.contains([n.lat, n.lon])) continue;
    const need = n.kind === "river" ? (n.tier === 1 ? 5 : 7) : (n.tier === 1 ? 4 : 6);
    if (zoom >= need) place(n.en, "", n.lat, n.lon, n.kind);
  }
  for (const p of labelData.places.filter((p) => !p.cap && visible(p)).sort(byImportance)) place(p.en, p.native, p.lat, p.lon, "place", p);
}
map.on("moveend", renderLabels);
nativeNames.addEventListener("change", renderLabels);

// Country borders from Natural Earth (via world-atlas)
fetch("https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json")
  .then((r) => r.json())
  .then((topo) => {
    const countries = unwrapFeatures(topojson.feature(topo, topo.objects.countries));
    landLayer.addData(countries);
    applyLandStyle();
    L.geoJSON(countries, {
      style: { color: "#3a3a3a", weight: 1.2, fill: false, dashArray: "6 4" },
    }).addTo(bordersLayer);
  });

// UI elements
const yearInput = document.getElementById("year");
const yearLabel = document.getElementById("year-label");
const playButton = document.getElementById("play");
const searchInput = document.getElementById("search");
const list = document.getElementById("list");
const plannedList = document.getElementById("list-planned");
const droppedList = document.getElementById("list-dropped");
const statCount = document.getElementById("stat-count");
const statKm = document.getElementById("stat-km");

let barriers = []; // { feature, layer, listItem }

// Ancient dates: "AD 122", "1200 BC"; modern years stay as they are
function formatYear(y) {
  if (y < 0) return `${-y} BC`;
  if (y < 1000) return `AD ${y}`;
  return `${y}`;
}

// Barriers without a build year are always shown and left out of the counts
function isStanding(props, year) {
  // Walls with no start year yet (planned, projected) belong to the present, not to past years
  if (props.status && props.built == null) return year === Number(yearInput.max);
  if (props.built == null) return true;
  return props.built <= year && (props.removed == null || props.removed > year);
}

// Physical type of the structure (what it is made as), in English
const TYPE_LABELS = { wall: "Wall", fence: "Fence", berm: "Berm (sand or earth embankment)", ditch: "Ditch or trench" };
// Ballif & Rosière (2009) classify closed borders between states in four types; urban and historic walls fall outside them
const CATEGORY_LABELS = {
  "marche": "March (marche): a border with no crossing points, which becomes a buffer zone",
  "clôture": "Fence (clôture): wire mesh or barbed wire, relatively cheap",
  "mur": "Wall (mur): a heavier structure with high-tech surveillance",
  "clôture et mur": "Fence and wall (clôture et mur): both types along the same border",
  "front": "Fortified military line (front): a frozen, unrecognised line of contact held by armed forces",
  "urbaine (hors typologie)": "Urban barrier: a wall or fence within a city or around a neighbourhood",
  "historique": "Historic frontier: a wall that no longer serves as a modern border",
  "non classé (type not stated)": "Not classified: the sources do not describe the structure",
};
const BALLIF_ROSIERE = "Ballif, F. and Rosière, S. (2009) 'Le défi des « teichopolitiques ». Analyser la fermeture contemporaine des territoires', L'Espace géographique, 38(3), pp. 193–206. doi:10.3917/eg.383.0193. (Inspiration for the categories: this map keeps their four border types and adds urban, historic and combined categories.)";

// Picker shown in Northern Ireland wall and city cards: map a neighbourhood theme (income, employment, occupations, community, ethnicity)
// Belfast by ward, 1937–1971: the census before and just after the first peace walls (1969)
let belfastHistory = null;
fetch("data/belfast-history.json").then((r) => r.json()).then((d) => { belfastHistory = d; }).catch(() => {});
const HIST_YEARS = ["1937", "1951", "1961", "1971"];
// Northern Ireland: jobs by community background over time (Labour Force Survey Religion Report 2017),
// and unemployment by community background, ethnic group and country of birth at the 2011 and 2021 censuses
const NI_JOBS = {
  years: [1992,1993,1994,1995,1996,1997,1998,1999,2000,2001,2002,2003,2004,2005,2006,2007,2008,2009,2010,2011,2012,2013,2014,2015,2016,2017],
  unempP: [9,10,9,8,8,5,5,5,5,5,4,5,4,3,4,3,3,5,6,6,6,6,6,6,5,4],
  unempC: [18,18,16,16,13,12,10,9,9,8,8,7,7,6,6,5,5,8,9,8,8,9,8,6,7,4],
  empP: [69,66,67,69,70,72,71,71,71,71,72,73,73,74,72,73,73,71,69,69,70,68,67,68,71,70],
  empC: [54,55,54,55,57,60,62,62,60,61,62,63,63,62,64,67,66,63,62,64,65,65,65,67,68,67],
  belEmpP: { 1995: 63, 1996: 62, 1997: 66, 1998: 65, 1999: 64, 2000: 65, 2001: 66, 2002: 67, 2003: 66, 2004: 62, 2005: 69, 2006: 67, 2007: 66, 2008: 70, 2009: 63, 2010: 65, 2011: 61, 2012: 60, 2013: 66, 2014: 61, 2015: 60, 2016: 72, 2017: 67 },
  belEmpC: { 1995: 44, 1996: 53, 1997: 56, 1998: 58, 1999: 58, 2000: 57, 2001: 62, 2002: 55, 2003: 55, 2004: 58, 2005: 56, 2006: 62, 2007: 66, 2008: 68, 2009: 59, 2010: 63, 2011: 62, 2012: 59, 2013: 67, 2014: 61, 2015: 65, 2016: 69, 2017: 62 },
  census: [
    ["Community background: Protestant and other Christian", 5.9, 3.9, 8.1, 5.4],
    ["Community background: Catholic", 8.9, 4.8, 9.4, 6.1],
    ["Community background: none", 10.0, 7.6, 9.9, 8.5],
    ["Ethnic group: White", 7.5, 4.6, null, 6.0],
    ["Ethnic group: Asian", 5.3, 7.3, null, 10.4],
    ["Ethnic group: Black", 16.9, 9.6, null, 15.2],
    ["Ethnic group: Mixed", 9.8, 9.0, null, 9.8],
    ["Ethnic group: Other", 10.2, 8.9, null, 11.2],
    ["Born in Northern Ireland", 7.5, 4.5, null, 5.9],
    ["Born in England, Scotland or Wales", 8.4, 5.3, null, 6.8],
    ["Born in the Republic of Ireland", 6.6, 4.3, null, 5.0],
    ["Born outside the UK and Ireland", 7.5, 6.3, null, 9.3],
  ],
};
function niJobsChartSvg() {
  const d = NI_JOBS, W = 320, H = 170, L = 30, R = 64, T = 10, B = 22;
  const x = (i) => L + (i * (W - L - R)) / (d.years.length - 1);
  const y = (v) => T + ((20 - v) * (H - T - B)) / 20;
  const path = (vals) => vals.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const gap = `${path(d.unempC)}${d.unempP.map((v, i) => `L${x(d.years.length - 1 - i).toFixed(1)},${y(d.unempP[d.years.length - 1 - i]).toFixed(1)}`).join("")}Z`;
  const grid = [0, 5, 10, 15, 20].map((v) => `<line class="nij-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="nij-axis" x="${L - 4}" y="${y(v) + 3}" text-anchor="end">${v}%</text>`).join("");
  const ticks = [1992, 2000, 2008, 2017].map((yr) => `<text class="nij-axis" x="${x(d.years.indexOf(yr))}" y="${H - 6}" text-anchor="middle">${yr}</text>`).join("");
  const n = d.years.length - 1;
  return `<svg class="nij-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Unemployment rate of Protestants and Catholics in Northern Ireland, 1992 to 2017: Catholics 18% and Protestants 9% in 1992, both 4% in 2017">
    ${grid}${ticks}
    <path class="nij-gap" d="${gap}"/>
    <path class="nij-line nij-c" d="${path(d.unempC)}"/><path class="nij-line nij-p" d="${path(d.unempP)}"/>
    <text class="nij-label" x="${x(n) + 6}" y="${y(d.unempC[n]) - 4}">Catholic</text>
    <text class="nij-label" x="${x(n) + 6}" y="${y(d.unempP[n]) + 9}">Protestant</text>
    <line class="nij-cross" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>
    <circle class="nij-dot nij-c-dot" r="4" visibility="hidden"/><circle class="nij-dot nij-p-dot" r="4" visibility="hidden"/>
    <rect class="nij-hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" data-l="${L}" data-w="${W - L - R}"/>
  </svg>`;
}
function niJobsHtml(isBelfast) {
  const d = NI_JOBS;
  const v = (x) => (x == null ? "–" : `${x}%`);
  const rows = d.years.map((yr, i) => `<tr><th>${yr}</th><td>${d.unempP[i]}%</td><td>${d.unempC[i]}%</td><td>${d.unempC[i] - d.unempP[i]}</td><td>${d.empP[i]}%</td><td>${d.empC[i]}%</td>${isBelfast ? `<td>${v(d.belEmpP[yr])}</td><td>${v(d.belEmpC[yr])}</td>` : ""}</tr>`).join("");
  const census = d.census.map(([g, a, b, c, e]) => `<tr><th>${g}</th><td>${v(a)}</td><td>${v(b)}</td>${isBelfast ? `<td>${v(c)}</td><td>${v(e)}</td>` : ""}</tr>`).join("");
  return `<details>
    <summary>Jobs by community, ethnicity and birthplace over time</summary>
    <p class="fiche-text"><strong>Unemployment, Protestants and Catholics, Northern Ireland, 1992–2017.</strong> The gap fell from 9 points (Catholics 18%, Protestants 9%) in 1992 to none in 2017 (4% each); most of the narrowing came in the 1990s, the decade of the 1994 ceasefires and the 1998 Good Friday Agreement, and the gap widened a little again in the recession after 2008 (3 points in 2009–2013). Hover over the chart for each year.</p>
    <div class="nij-wrap">${niJobsChartSvg()}<div class="nij-tip" hidden></div></div>
    <p class="fiche-text"><span class="nij-key nij-p"></span>Protestant <span class="nij-key nij-c"></span>Catholic <span class="nij-key nij-gapkey"></span>gap</p>
    <details><summary>Table: unemployment and employment by year${isBelfast ? " (with Belfast)" : ""}</summary>
      <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Year</th><th>Unemployed P</th><th>Unemployed C</th><th>Gap (points)</th><th>In work P</th><th>In work C</th>${isBelfast ? "<th>In work, Belfast P</th><th>In work, Belfast C</th>" : ""}</tr></thead><tbody>${rows}</tbody></table></div>
      <p class="cite">Unemployment: share of the economically active (16+) who are unemployed. In work: share of the working-age population in employment (working age redefined in 2010; the later definition is shown). Belfast figures start in 1995 and rest on smaller samples, so they move more from year to year. The survey report was last published for 2017.</p>
    </details>
    <p class="fiche-text"><strong>Unemployment at the 2011 and 2021 censuses</strong>, by community background, ethnic group and country of birth${isBelfast ? ", Northern Ireland and Belfast" : ", Northern Ireland"}. The Labour Force Survey report does not cover ethnicity or birthplace; the census does.</p>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Group</th><th>NI 2011</th><th>NI 2021</th>${isBelfast ? "<th>Belfast 2011</th><th>Belfast 2021</th>" : ""}</tr></thead><tbody>${census}</tbody></table></div>
    <p class="cite">Census unemployment: unemployed as a share of the economically active. 2011 counts people aged 16–74 and leaves unemployed full-time students out of the unemployed; 2021 counts everyone aged 16+ and includes them; 2021 was taken in March 2021, during the pandemic and furlough. 2011 ethnic group and birthplace are published for Northern Ireland only; Belfast 2011 community background is the Belfast Education and Library Board area (the city).</p>
    <p class="cite">In-text: (NISRA, 2019; 2013; 2023)</p>
    <ol class="refs">
      <li>Northern Ireland Statistics and Research Agency (2019) Labour Force Survey Religion Report 2017, Tables A5.1, A6.1 and A8.10. Belfast: The Executive Office. Available at: https://www.executiveoffice-ni.gov.uk/publications/labour-force-survey-religion-report-2017 (Accessed: 18 November 2026).</li>
      <li>Northern Ireland Statistics and Research Agency (2013) Census 2011 Detailed Characteristics: DC2601NI Economic activity by ethnic group, DC2606NI Economic activity by country of birth, DC2626NI Economic activity by religion or religion brought up in. Available at: https://www.nisra.gov.uk/statistics/2011-census-results/detailed-characteristics (Accessed: 18 November 2026).</li>
      <li>Northern Ireland Statistics and Research Agency (2023) Census 2021 Flexible Table Builder: economic activity by ethnic group, country of birth and community background, by Local Government District. Available at: https://build.nisra.gov.uk/ (Accessed: 18 November 2026).</li>
    </ol>
  </details>`;
}
// Hover on the jobs chart: a crosshair and a readout for the nearest year
document.addEventListener("pointermove", (e) => {
  const hit = e.target.closest && e.target.closest(".nij-hit");
  document.querySelectorAll(".nij-wrap").forEach((wrap) => {
    if (hit && wrap.contains(hit)) return;
    wrap.querySelectorAll(".nij-cross,.nij-dot").forEach((el) => el.setAttribute("visibility", "hidden"));
    wrap.querySelector(".nij-tip").hidden = true;
  });
  if (!hit) return;
  const svg = hit.ownerSVGElement, wrap = svg.parentNode, d = NI_JOBS;
  const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  const p = pt.matrixTransform(svg.getScreenCTM().inverse());
  const l = Number(hit.dataset.l), w = Number(hit.dataset.w), n = d.years.length - 1;
  const i = Math.max(0, Math.min(n, Math.round(((p.x - l) / w) * n)));
  const x = l + (i * w) / n, y = (v) => 10 + ((20 - v) * 138) / 20;
  const cross = svg.querySelector(".nij-cross");
  cross.setAttribute("x1", x); cross.setAttribute("x2", x); cross.setAttribute("visibility", "visible");
  [[".nij-c-dot", d.unempC[i]], [".nij-p-dot", d.unempP[i]]].forEach(([s, v]) => { const c = svg.querySelector(s); c.setAttribute("cx", x); c.setAttribute("cy", y(v)); c.setAttribute("visibility", "visible"); });
  const tip = wrap.querySelector(".nij-tip");
  tip.innerHTML = `<strong>${d.years[i]}</strong><br><span class="nij-key nij-c"></span>Catholic ${d.unempC[i]}%<br><span class="nij-key nij-p"></span>Protestant ${d.unempP[i]}%<br>Gap ${d.unempC[i] - d.unempP[i]} points`;
  tip.hidden = false;
  tip.style.left = `${Math.min(wrap.clientWidth - 130, Math.max(0, (x / 320) * wrap.clientWidth + 10))}px`;
});
function belfastHistoryHtml() {
  if (!belfastHistory) return "";
  const c = belfastHistory.city;
  const key = (w) => (["Falls", "Shankill"].includes(w) ? ' class="hist-key"' : "");
  const rows = Object.entries(belfastHistory.wards).map(([w, d]) => `<tr${key(w)}><th>${w}</th>${HIST_YEARS.map((y) => `<td>${d[y].rc_pct}</td>`).join("")}<td>${d["1971"].pop.toLocaleString("en")}</td><td>${d.male_unemp_1971}</td></tr>`).join("");
  return `<details>
    <summary>Belfast by ward, 1937–1971 (before the walls)</summary>
    <p class="fiche-text">The first peace walls went up in 1969, so 1937, 1951 and 1961 are before them; April 1971 is two years after. These are the 15 old wards, whose boundaries were replaced after 1973.</p>
    <div class="hist-wrap"><table class="hist-table">
      <thead><tr><th>Ward: % Catholic</th>${HIST_YEARS.map((y) => `<th>${y}</th>`).join("")}<th>People 1971</th><th>Male unemp. % 1971</th></tr></thead>
      <tbody>${rows}<tr class="hist-total"><th>Whole city</th>${HIST_YEARS.map((y) => `<td>${c[y].rc_pct}</td>`).join("")}<td>${c["1971"].pop.toLocaleString("en")}</td><td>${c.male_unemp_1971}</td></tr></tbody>
    </table></div>
    <p class="fiche-text">Segregation index across wards (Catholics against everyone else; 0 = evenly mixed, 1 = fully separate): ${HIST_YEARS.map((y) => `${y}: ${c[y].dissimilarity_rc_nonrc}`).join("; ")}.</p>
    <button type="button" class="compare-btn compare-maps-btn" data-layer-compare="ni" data-play="bwo_rc">▶ Play the old ward maps over time, 1937–1971</button>
    <p class="cite">The ward map is approximate: no digitised boundaries of the old wards were found, so they were traced from a 1914 ward map (MrPenguin21, 2020) and fitted to Ireland's 1911 electoral divisions (CSO and Tailte Éireann, 2024). Twelve of the 15 traced wards are within 10% of their official 1961 acreage; Pottinger and Victoria come out smaller (Victoria gained land reclaimed from the lough) and St George's larger.</p>
    <p class="cite">In 1971 many people did not state a religion (${c["1971"].not_stated_other_pct}% "other or not stated" citywide, ${belfastHistory.wards.Falls["1971"].not_stated_other_pct}% in Falls), so that year's Catholic shares are minimums. The censuses did not ask about income. Female unemployment is not shown because the scanned table is unreadable for several wards.</p>
    <p class="cite">In-text: (General Register Office, 1938; 1953; 1965; 1975; MrPenguin21, 2020; CSO and Tailte Éireann, 2024)</p>
    <ol class="refs">${BELFAST_OLD_WARD_REFS.map((r) => `<li>${r}</li>`).join("")}</ol>
  </details>`;
}
// Belfast by ward, 1971–2021: 1971–1991 summed from the 100 m census grid squares (Shuttleworth and Lloyd, UK Data Service SN 5672)
// into 2001 wards; 2001 from NISRA's ward key statistics. Only ward shares and totals are published, never grid-square counts (End User Licence).
const B7101_YEARS = ["1971", "1981", "1991", "2001", "2011", "2021"];
const B7101_THEMES = {
  cath_share: { label: "Religion: % Catholic (of people stating Catholic or Protestant)", unit: "%" },
  not_stated: { label: "Religion: % not stating a religion (or no religion)", unit: "%" },
  pop: { label: "Population: people counted", unit: "" },
  owner: { label: "Housing: % of households owner-occupied", unit: "%" },
  public_rent: { label: "Housing: % of households renting from a public body", unit: "%" },
  per_room: { label: "Housing: people per room (crowding)", unit: "" },
  no_car: { label: "Housing: % of households without a car", unit: "%" },
  male_unemp: { label: "Jobs: % of economically active men unemployed", unit: "%" },
  moved_1yr: { label: "Migration: % who moved home in the past year", unit: "%" },
};
function belfast7101Table(theme) {
  const fmt = (v) => (v == null ? "–" : theme === "pop" ? v.toLocaleString("en") : v);
  const key = (w) => (["Falls", "Clonard", "Shankill", "Woodvale", "Ardoyne", "Crumlin", "New Lodge"].includes(w) ? ' class="hist-key"' : "");
  const rows = Object.entries(belfastHistory.wards_2001).map(([w, d]) => `<tr${key(w)}><th>${w}</th>${B7101_YEARS.map((y) => `<td>${fmt(d[y] && d[y][theme])}</td>`).join("")}</tr>`).join("");
  const c = belfastHistory.city_2001;
  return `<thead><tr><th>Ward (2001)</th>${B7101_YEARS.map((y) => `<th>${y}</th>`).join("")}</tr></thead>
    <tbody>${rows}<tr class="hist-total"><th>Belfast</th>${B7101_YEARS.map((y) => `<td>${fmt(c[y][theme])}</td>`).join("")}</tr></tbody>`;
}
// Channel crossings to the UK, shown on the Calais fencing card: Home Office small boat and illegal entry statistics,
// French preventions (operational estimates passed to the UK), arrests reported by both governments.
let channelData = null;
fetch("data/channel-crossings.json").then((r) => r.json()).then((d) => { channelData = d; }).catch(() => {});
const CHANNEL_REFS = [
  "Home Office (2026a) Immigration system statistics, year ending June 2026: Illegal entry routes to the UK detailed dataset (tables IER_D01 to IER_D03). London: Home Office. Available at: https://www.gov.uk/government/statistical-data-sets/immigration-system-statistics-data-tables (Accessed: 19 November 2026).",
  "Home Office (2026b) Migrants detected crossing the English Channel in small boats: time series, 13 November 2026 (tables SB_01 and SB_02). London: Home Office. Available at: https://www.gov.uk/government/publications/migrants-detected-crossing-the-english-channel-in-small-boats (Accessed: 19 November 2026).",
  "Home Office (2026c) How many people come to the UK via illegal entry routes? Immigration system statistics, year ending June 2026. Available at: https://www.gov.uk/government/statistics/immigration-system-statistics-year-ending-june-2026/how-many-people-come-to-the-uk-via-illegal-entry-routes (Accessed: 19 November 2026).",
  "Assemblée nationale (2026) Commission d'enquête relative aux conséquences des accords du Touquet sur l'action publique et le respect des libertés et droits fondamentaux des personnes migrantes : audition de M. Laurent Nuñez, ministre de l'Intérieur, compte rendu n° 54, 15 juin 2026. Paris : Assemblée nationale. Available at: https://www.assemblee-nationale.fr/dyn/opendata/CRCANR5L17S2026PO877518N054.html (Accessed: 19 November 2026).",
  "Tomlinson, M. (2024) Update on tackling illegal migration. Written statement to the House of Commons, 21 May 2024. Available at: https://questions-statements.parliament.uk/written-statements/1719511 (Accessed: 19 November 2026).",
];
function channelChartSvg(d) {
  const ys = d.years, W = 320, H = 180, L = 34, R = 6, T = 10, B = 22;
  const max = 50000, bw = (W - L - R) / ys.length;
  const y = (v) => T + ((max - v) * (H - T - B)) / max;
  const grid = [0, 10000, 20000, 30000, 40000, 50000].map((v) => `<line class="nij-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="nij-axis" x="${L - 4}" y="${y(v) + 3}" text-anchor="end">${v / 1000}k</text>`).join("");
  const bars = ys.map((r, i) => {
    const x = L + i * bw + 3, w = bw - 6, lp = r.lorry_ports || 0;
    const base = H - B, top1 = y(lp), top2 = y(lp + r.arrivals) ;
    const lorry = lp ? `<rect class="chx-bar chx-lorry" x="${x}" y="${top1}" width="${w}" height="${base - top1}" rx="2"/>` : "";
    const boat = `<rect class="chx-bar chx-boat${r.final ? "" : " chx-part"}" x="${x}" y="${top2}" width="${w}" height="${Math.max(0, top1 - top2 - (lp ? 2 : 0))}" rx="2"/>`;
    return `${lorry}${boat}<text class="nij-axis" x="${x + w / 2}" y="${H - 8}" text-anchor="middle">${r.year.slice(2)}${r.final ? "" : "*"}</text>
      <rect class="chx-hit" x="${L + i * bw}" y="${T}" width="${bw}" height="${H - T - B}" data-i="${i}"/>`;
  }).join("");
  return `<svg class="nij-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="People detected arriving in the UK by small boat each year, 2018 to 2026: 299 in 2018, 45,774 in 2022, 41,472 in 2025; detections in lorries and at ports fell from 8,309 in 2018 to 2,020 in 2025">${grid}${bars}</svg>`;
}
let originData = null;
fetch("data/origin-countries.json").then((r) => r.json()).then((d) => { originData = d; }).catch(() => {});
// Short summary on the Calais card; the full figures open as a wide page
function channelHtml() {
  const d = channelData;
  if (!d) return "";
  const y25 = d.years.find((r) => r.year === "2025");
  return `<details open>
    <summary>Channel crossings to the UK, 2018–2026</summary>
    <p class="fiche-text">Since the port and the Eurotunnel terminal were fenced in 2015, crossings have moved to small boats: ${y25.arrivals.toLocaleString("en")} people arrived by small boat in 2025, against 299 in 2018.</p>
    <button type="button" class="compare-btn compare-maps-btn" data-channel-page>Open the Channel crossings page: arrivals, nationalities, arrests and origin countries compared with the UK</button>
  </details>`;
}
function channelPageHtml() {
  const d = channelData, o = originData;
  if (!d) return "";
  const f = (v) => (v == null ? "–" : v.toLocaleString("en"));
  const pc = (v) => (v == null ? "–" : `${v}%`);
  const dm = (s) => new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const rows = d.years.map((r) => `<tr><th>${r.year}${r.final ? "" : "*"}</th><td>${f(r.arrivals)}</td><td>${f(r.boats)}</td><td>${f(r.per_boat)}</td><td>${f(r.prevented)}${r.year === "2024" ? "†" : ""}</td><td>${pc(r.women_pct)}</td><td>${pc(r.children_pct)}</td><td>${pc(r.asylum_pct)}</td><td>${pc(r.granted_pct)}</td></tr>`).join("");
  const routes = d.years.filter((r) => r.final).map((r) => `<tr><th>${r.year}</th><td>${f(r.arrivals)}</td><td>${f(r.in_uk)}</td><td>${f(r.ports)}</td><td>${f(r.air)}</td><td><strong>${f(r.all_routes)}</strong></td><td>${Math.round((100 * r.arrivals) / r.all_routes)}%</td></tr>`).join("");
  const h26 = d.h1_2026_routes || {};
  const nat = d.years.map((r) => `<tr><th>${r.year}${r.final ? "" : " (Jan–Jun)"}</th><td>${r.top.map(([n, c, s]) => `${n} ${f(c)} (${s}%)`).join(", ")}</td></tr>`).join("");
  return `<div class="fiche wide-page-body">
    <button type="button" class="compare-btn" data-back-calais>← Back to the Calais fencing</button>
    <h2 class="fiche-title">Channel crossings to the UK, 2018–2026</h2>
    <div class="wp-grid">
      <section>
        <p class="fiche-text">After the port and the Eurotunnel terminal were fenced in 2015, the routes changed: fewer people are detected arriving hidden in lorries and trains, and far more come by small boat from the beaches of northern France. In 2018, 8,309 people were detected arriving hidden in vehicles or at UK ports and 299 by small boat; in 2025, 2,020 and 41,472. Hover over a bar for each year.</p>
        <div class="nij-wrap chx-wrap">${channelChartSvg(d)}<div class="nij-tip" hidden></div></div>
        <p class="fiche-text"><span class="nij-key chx-boat"></span>small boat <span class="nij-key chx-lorry"></span>lorries, trains and ports (detected in the UK or at UK ports)</p>
      </section>
      <section>
        <p class="fiche-text"><strong>How many cross?</strong> The UK counts the people it detects: those landing or picked up in the Channel and brought ashore. It says some people evade border controls, but makes no estimate of how many (Home Office, 2026c). On the French side, the interior minister told the National Assembly that more than 60,000 people tried to cross in 2025: about 41,000 crossed and more than 20,000 were stopped, with more than 6,000 rescued at sea. 31 people died at sea in 2025, against 78 in 2024 (Assemblée nationale, 2026).</p>
        <p class="fiche-text"><strong>Arrests.</strong> France: 450 smugglers arrested, 19 smuggling networks broken up and 157 boats found in 2025 (Assemblée nationale, 2026). United Kingdom: from June 2022, when steering a small boat became an offence, to May 2024, more than 190 people identified as small boat pilots were arrested, more than 160 charged and more than 110 convicted (Tomlinson, 2024). Almost all people who arrive by small boat claim asylum (see below). No official yearly series of UK arrests was found in the sources checked.</p>
      </section>
    </div>
    <h3 class="wp-h">Small boats, year by year</h3>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Year</th><th>Arrived by small boat</th><th>Boats</th><th>People per boat</th><th>Stopped by France</th><th>Women</th><th>Children (under 18)</th><th>Claimed asylum</th><th>Granted (of decisions)</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="cite">* 2026 to ${dm(d.last_day)} (provisional daily figures; stopped by France to the week ending ${dm(d.last_week)}); women and children for January–June. † From 29 April 2024 only. Stopped by France: people prevented from leaving or returned to France, as estimated by the French authorities and passed to the UK; general dispersal of camps is not counted. Granted: protection or other leave as a share of initial decisions on claims made by people who arrived that year; many claims from 2024 and 2025 were still awaiting a decision.</p>
    <h3 class="wp-h">All irregular arrivals, by route</h3>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Year</th><th>Small boat</th><th>Detected in the UK after arriving hidden</th><th>Detected at UK ports</th><th>By air without proper documents</th><th>All routes</th><th>Small boat share</th></tr></thead><tbody>${routes}</tbody></table></div>
    <p class="cite">January–June 2026: ${f(h26["Small boat arrivals"])} by small boat, ${f(h26["Recorded detections in the UK"])} detected in the UK, ${f(h26["Recorded detections at UK ports"])} at ports and ${f(h26["Inadequately documented air arrivals"])} by air. Detections in the UK and at ports include people hidden in lorries, trains and ferries, many of them coming through Calais and Coquelles; the statistics do not give the port of departure.</p>
    <h3 class="wp-h">Where people come from</h3>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Year</th><th>Largest nationalities among small boat arrivals: number and share</th></tr></thead><tbody>${nat}</tbody></table></div>
    ${channelAsylumHtml()}
    ${originCompareHtml(o, d)}
    <p class="cite">Nationality is as recorded by the Home Office on arrival. The French figure of about 41,000 crossings in 2025 matches the UK count of 41,472. In-text: (Home Office, 2026a; 2026b; 2026c; Assemblée nationale, 2026; Tomlinson, 2024; World Bank, 2026a; 2026b)</p>
    <ol class="refs">${CHANNEL_REFS.map((r) => `<li>${r}</li>`).join("")}${ORIGIN_REFS.map((r) => `<li>${r}</li>`).join("")}<li>${OECD_MIG_REF}</li></ol>
  </div>`;
}
const ORIGIN_REFS = [
  "World Bank (2026a) World Development Indicators: GDP per capita, PPP (NY.GDP.PCAP.PP.KD); unemployment, ILO modelled estimate (SL.UEM.TOTL.ZS); life expectancy at birth (SP.DYN.LE00.IN); under-5 mortality (SH.DYN.MORT); maternal mortality (SH.STA.MMRT); adult literacy (SE.ADT.LITR.ZS); intentional homicides, UNODC (VC.IHR.PSRC.P5); battle-related deaths, UCDP (VC.BTL.DETH); population (SP.POP.TOTL). Washington, DC: World Bank. Available at: https://data.worldbank.org/ (Accessed: 19 November 2026).",
  "World Bank (2026b) Poverty and Inequality Platform: median daily income or consumption per person, and share of people living on under $3.00 a day (2021 PPP). Available at: https://pip.worldbank.org/ (Accessed: 19 November 2026).",
];
// Origin countries of small boat arrivals beside the UK (destination) and France (transit): latest year published for each figure
function originCompareHtml(o) {
  if (!o) return "";
  const order = ["GBR", "FRA", ...Object.keys(o).filter((c) => o[c].arrivals_since2018 != null).sort((a, b) => o[b].arrivals_since2018 - o[a].arrivals_since2018)];
  const COLS = [
    ["arrivals_2025", "Arrived by small boat, 2025", (v) => v.toLocaleString("en"), null],
    ["grant_rate", "Asylum granted (initial decisions, arrivals 2018–25)", (v) => `${v}%`, null],
    ["gdp_pc_ppp", "GDP per head (PPP, 2021 $)", (v) => `$${Math.round(v).toLocaleString("en")}`, "hi"],
    ["median_day", "Median income per person a day (PPP $)", (v) => `$${v}`, "hi"],
    ["extreme_poor", "Living on under $3 a day", (v) => `${v}%`, "lo"],
    ["unemp", "Unemployment", (v) => `${v}%`, "lo"],
    ["life_exp", "Life expectancy (years)", (v) => v.toFixed(1), "hi"],
    ["u5_mort", "Under-5 deaths per 1,000 births", (v) => v, "lo"],
    ["mat_mort", "Maternal deaths per 100,000 births", (v) => v, "lo"],
    ["literacy", "Adults who can read and write", (v) => `${v}%`, "hi"],
    ["homicide", "Homicides per 100,000", (v) => v, "lo"],
    ["battle_deaths", "Battle deaths (latest year)", (v) => v.toLocaleString("en"), "lo"],
  ];
  const max = Object.fromEntries(COLS.map(([k]) => [k, Math.max(...order.map((c) => { const x = o[c][k]; return x == null ? 0 : typeof x === "object" ? x.v : x; }))]));
  const cell = (c, [k, , fmt, dir]) => {
    let x = o[c][k];
    if (k === "battle_deaths" && x && (x.v < 25 || ["GBR", "FRA"].includes(c))) x = null; // below the conflict threshold of the Uppsala data
    if (x == null) return `<td class="oc-na">${k === "literacy" && ["GBR", "FRA"].includes(c) ? "not measured" : "–"}</td>`;
    const v = typeof x === "object" ? x.v : x, yr = typeof x === "object" ? x.y : null;
    const w = max[k] ? Math.round((100 * v) / max[k]) : 0;
    return `<td class="oc-v${dir ? ` oc-${dir}` : ""}" style="--w:${w}%">${fmt(v)}${yr ? `<small>${yr}</small>` : ""}</td>`;
  };
  const rows = order.map((c) => `<tr class="${c === "GBR" ? "oc-uk" : c === "FRA" ? "oc-fr" : ""}"><th>${o[c].name}</th>${COLS.map((col) => cell(c, col)).join("")}</tr>`).join("");
  return `<h3 class="wp-h">Origin countries compared with the UK</h3>
    <p class="fiche-text">The main nationalities arriving by small boat since 2018, in order of arrivals, beside the United Kingdom (the destination) and France (where the crossings start). Each figure is the latest the World Bank publishes, with its year; the bar shows the value against the highest in the column.</p>
    <div class="hist-wrap"><table class="hist-table oc-table"><thead><tr><th>Country</th>${COLS.map(([, h]) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>
    <p class="cite">How to read it, and what is left out on purpose. Wealth: GDP per head at purchasing-power parity measures what an economy produces, not what households own; the median income from household surveys is closer to how people live, but it is missing where there has been no recent survey (Afghanistan, Eritrea, Somalia) and old for Sudan (2014). Unemployment is the ILO's modelled estimate; in countries where most work is informal it says little about earnings. Crime: recorded crime rates are not shown because laws, reporting and police recording differ too much between countries to compare; the homicide rate is the one crime figure that compares reasonably well, but for Eritrea, Sudan, Iraq and Ethiopia the latest is ten or more years old, and it excludes deaths in war, so battle deaths (Uppsala Conflict Data Program, shown when 25 or more) are given beside it. Literacy is not measured in the UK or France. The figures describe the countries, not the people who leave them, who are often younger and better educated than the average.</p>`;
}
document.addEventListener("pointermove", (e) => {
  const hit = e.target.closest && e.target.closest(".chx-hit");
  document.querySelectorAll(".chx-wrap").forEach((wrap) => {
    if (hit && wrap.contains(hit)) return;
    wrap.querySelector(".nij-tip").hidden = true;
    wrap.querySelectorAll(".chx-on").forEach((el) => el.classList.remove("chx-on"));
  });
  if (!hit || !channelData) return;
  const wrap = hit.ownerSVGElement.parentNode, r = channelData.years[Number(hit.dataset.i)];
  const f = (v) => (v == null ? "–" : v.toLocaleString("en"));
  const tip = wrap.querySelector(".nij-tip");
  tip.innerHTML = `<strong>${r.year}${r.final ? "" : " (to date)"}</strong><br><span class="nij-key chx-boat"></span>Small boat ${f(r.arrivals)}<br>${f(r.boats)} boats, ${f(r.per_boat)} per boat${r.lorry_ports != null ? `<br><span class="nij-key chx-lorry"></span>Lorries and ports ${f(r.lorry_ports)}` : ""}${r.prevented != null ? `<br>Stopped by France ${f(r.prevented)}${r.year === "2024" ? " (from 29 April)" : ""}` : ""}`;
  tip.hidden = false;
  const box = hit.getBBox();
  tip.style.left = `${Math.min(wrap.clientWidth - 160, Math.max(0, ((box.x + box.width) / 320) * wrap.clientWidth + 4))}px`;
});
// Migration from Mexico to the United States before and after the border fences: Mexican-born residents of the US,
// in number and per 100 residents of Mexico, with the main fencing dates marked. One measure per chart (no second axis).
let usMexMigration = null;
fetch("data/us-mexico-migration.json").then((r) => r.json()).then((d) => { usMexMigration = d; }).catch(() => {});
const MINI_CHARTS = {};
function miniLineSvg(id, pts, opt) {
  // pts: [[x, y], ...] sorted by x; gaps in the data (e.g. no 1940–1950 figures) are drawn as a dashed join
  MINI_CHARTS[id] = { pts, opt };
  const W = 320, H = 170, L = 38, R = 10, T = 10, B = 22;
  const x0 = opt.x0, x1 = opt.x1, yMax = opt.yMax;
  const x = (v) => L + ((v - x0) * (W - L - R)) / (x1 - x0), y = (v) => T + ((yMax - v) * (H - T - B)) / yMax;
  const grid = opt.yTicks.map((v) => `<line class="nij-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="nij-axis" x="${L - 4}" y="${y(v) + 3}" text-anchor="end">${opt.yFmt(v)}</text>`).join("");
  const ticks = opt.xTicks.map((v) => `<text class="nij-axis" x="${x(v)}" y="${H - 6}" text-anchor="middle">${v}</text>`).join("");
  let d = "", dash = "";
  pts.forEach(([a, b], i) => {
    const prev = pts[i - 1];
    if (prev && a - prev[0] > (opt.gap || 15)) dash += `M${x(prev[0]).toFixed(1)},${y(prev[1]).toFixed(1)}L${x(a).toFixed(1)},${y(b).toFixed(1)}`;
    d += `${!prev || a - prev[0] > (opt.gap || 15) ? "M" : "L"}${x(a).toFixed(1)},${y(b).toFixed(1)}`;
  });
  const marks = (opt.marks || []).map((m) => `<line class="mlc-mark" x1="${x(m.year)}" x2="${x(m.year)}" y1="${T}" y2="${H - B}"/><text class="mlc-marklabel" x="${x(m.year) + 2}" y="${T + 8}">${m.year}</text>`).join("");
  return `<svg class="nij-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${opt.aria}">${grid}${ticks}${marks}
    <path class="mlc-dash" d="${dash}"/><path class="nij-line nij-p" d="${d}"/>
    ${pts.map(([a, b]) => `<circle class="mlc-pt" cx="${x(a).toFixed(1)}" cy="${y(b).toFixed(1)}" r="2.2"/>`).join("")}
    <line class="nij-cross" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/><circle class="nij-dot nij-p-dot" r="4" visibility="hidden"/>
    <rect class="mlc-hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" data-chart="${id}" data-l="${L}" data-w="${W - L - R}" data-t="${T}" data-h="${H - T - B}"/></svg>`;
}
document.addEventListener("pointermove", (e) => {
  const hit = e.target.closest && e.target.closest(".mlc-hit");
  document.querySelectorAll(".mlc-wrap").forEach((wrap) => {
    if (hit && wrap.contains(hit)) return;
    wrap.querySelectorAll(".nij-cross,.nij-dot").forEach((el) => el.setAttribute("visibility", "hidden"));
    wrap.querySelector(".nij-tip").hidden = true;
  });
  if (!hit) return;
  const svg = hit.ownerSVGElement, wrap = svg.parentNode, c = MINI_CHARTS[hit.dataset.chart];
  const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  const p = pt.matrixTransform(svg.getScreenCTM().inverse());
  const l = Number(hit.dataset.l), w = Number(hit.dataset.w), t = Number(hit.dataset.t), h = Number(hit.dataset.h), o = c.opt;
  const yr = o.x0 + ((p.x - l) / w) * (o.x1 - o.x0);
  const [a, b, extra] = c.pts.reduce((best, q) => (Math.abs(q[0] - yr) < Math.abs(best[0] - yr) ? q : best));
  const X = l + ((a - o.x0) * w) / (o.x1 - o.x0), Y = t + ((o.yMax - b) * h) / o.yMax;
  const cross = svg.querySelector(".nij-cross"); cross.setAttribute("x1", X); cross.setAttribute("x2", X); cross.setAttribute("visibility", "visible");
  const dot = svg.querySelector(".nij-dot"); dot.setAttribute("cx", X); dot.setAttribute("cy", Y); dot.setAttribute("visibility", "visible");
  const tip = wrap.querySelector(".nij-tip");
  tip.innerHTML = `<strong>${a}</strong><br>${o.tip(b, a, extra)}`;
  tip.hidden = false;
  tip.style.left = `${Math.min(wrap.clientWidth - 170, Math.max(0, (X / 320) * wrap.clientWidth + 10))}px`;
});
function usMexMigrationHtml() {
  const d = usMexMigration;
  if (!d) return "";
  const rows = d.mexborn;
  const ptsN = rows.map((r) => [r.year, r.mexborn / 1e6, r]);
  const ptsR = rows.filter((r) => r.per100 != null).map((r) => [r.year, r.per100, r]);
  const app = Object.entries(d.apprehensions_sw).map(([y, v]) => [Number(y), v / 1e6]);
  const marks = d.fence;
  const f = (v) => v.toLocaleString("en");
  const src = (r) => (r.src === "acs" ? "survey estimate" : "census");
  const table = rows.map((r) => `<tr><th>${r.year}</th><td>${f(r.mexborn)}</td><td>${r.mx_pop ? f(r.mx_pop) : "–"}${r.mx_pop_estimated ? "*" : ""}</td><td>${r.per100 ?? "–"}</td><td>${src(r)}</td></tr>`).join("");
  return `<details>
    <summary>Migration from Mexico before and after the fences, 1850–2024</summary>
    <p class="fiche-text">Mexican-born people living in the United States, counted at each census and, from 2005, by the yearly American Community Survey. This is the number living there at a date, not the number crossing: it rises with arrivals and falls with returns and deaths, and it counts people who came legally as well as without permission. The fences are marked. The number grew fastest between 1970 and 2000, while fencing was confined to a few cities; it peaked at 11.7 million in 2007, as the Secure Fence Act fencing went up and the US entered recession, and has stayed near 11 million since. Relative to Mexico's own population it peaked at 11 per 100 in 2006–2007 and fell to about 8.4 per 100 by 2021–2024. Hover over the charts for each year.</p>
    <p class="fiche-text"><strong>Mexican-born residents of the US (millions)</strong></p>
    <div class="nij-wrap mlc-wrap">${miniLineSvg("mx_n", ptsN, { x0: 1850, x1: 2026, yMax: 12, yTicks: [0, 3, 6, 9, 12], yFmt: (v) => `${v}m`, xTicks: [1850, 1900, 1950, 2000], marks, gap: 15,
      aria: "Mexican-born residents of the United States, 1850 to 2024: 13,000 in 1850, 0.6 million in 1930, 0.8 million in 1970, 9.2 million in 2000, 11.7 million in 2007, 11.1 million in 2024",
      tip: (v, y, r) => `${f(r.mexborn)} (${src(r)})` })}<div class="nij-tip" hidden></div></div>
    <p class="fiche-text"><strong>Per 100 residents of Mexico</strong></p>
    <div class="nij-wrap mlc-wrap">${miniLineSvg("mx_r", ptsR, { x0: 1850, x1: 2026, yMax: 12, yTicks: [0, 3, 6, 9, 12], yFmt: (v) => v, xTicks: [1850, 1900, 1950, 2000], marks, gap: 15,
      aria: "Mexican-born residents of the US per 100 residents of Mexico, 1900 to 2024: under 1 in 1900, about 4 in 1930, 1.6 in 1960 and 1970, 9.4 in 2000, 11 in 2006 and 2007, 8.4 in 2024",
      tip: (v, y, r) => `${v} per 100 residents of Mexico` })}<div class="nij-tip" hidden></div></div>
    <p class="fiche-text"><strong>Border Patrol apprehensions on the south-west border (millions, fiscal years)</strong>: people caught crossing, a measure of attempts rather than of settlement; one person can be caught several times.</p>
    <div class="nij-wrap mlc-wrap">${miniLineSvg("mx_app", app, { x0: 1850, x1: 2026, yMax: 2.4, yTicks: [0, 0.6, 1.2, 1.8, 2.4], yFmt: (v) => `${v}m`, xTicks: [1850, 1900, 1950, 2000], marks, gap: 2,
      aria: "Border Patrol apprehensions on the south-west border by fiscal year, 1960 to 2026",
      tip: (v, y) => `${f(Math.round(v * 1e6))} apprehensions${y === 2026 ? " (fiscal year so far)" : ""}` })}<div class="nij-tip" hidden></div></div>
    ${oecdMig ? `<p class="fiche-text"><strong>Mexicans granted permanent residence in the US each year (thousands)</strong>: legal immigration only (green cards). Many of those granted it already lived in the US. Mexico was the largest single country of origin in every year from 1995 to 2024, with between 115,000 and 220,000 a year from 1996 to 2019, about 100,000 in 2020–2021 when processing slowed during the pandemic, and 198,000 in 2024. The fences did not change this legal flow much.</p>
    <div class="nij-wrap mlc-wrap">${miniLineSvg("mx_lpr", Object.entries(oecdMig.usa_lpr_mex).map(([y, v]) => [Number(y), v / 1000]).sort((a, b) => a[0] - b[0]), { x0: 1994, x1: 2026, yMax: 250, yTicks: [0, 50, 100, 150, 200, 250], yFmt: (v) => `${v}k`, xTicks: [2000, 2010, 2020], marks: marks.filter((m) => m.year >= 1994), gap: 2,
      aria: "Mexicans granted permanent residence in the US by year, 1995 to 2024, between about 90,000 and 220,000 a year",
      tip: (v, y) => `${f(Math.round(v * 1000))} (${Math.round((100000 * v) / oecdMig.usa_lpr[y])}% of all new permanent residents)` })}<div class="nij-tip" hidden></div></div>` : ""}
    <details><summary>Table: Mexican-born residents of the US and Mexico's population</summary>
      <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Year</th><th>Mexican-born in the US</th><th>Mexico's population</th><th>Per 100 in Mexico</th><th>US source</th></tr></thead><tbody>${table}</tbody></table></div>
      <p class="cite">Mexico's population is from its censuses and counts; between them it is interpolated, and after 2020 (*) it is projected at the 2010–2020 growth rate. There are no US figures by country of birth for 1940 and 1950 (dashed). The 2020 survey is missing because of the pandemic. Survey figures have a margin of error of a few tens of thousands.</p>
    </details>
    <p class="cite">In-text: (Gibson and Jung, 2006; U.S. Census Bureau, 2025; INEGI, 2021; OECD, 2026)</p>
    <ol class="refs">
      <li>Gibson, C. and Jung, K. (2006) Historical Census Statistics on the Foreign-Born Population of the United States: 1850 to 2000. Population Division Working Paper No. 81, Table 4. Washington, DC: U.S. Census Bureau. Available at: https://www.census.gov/library/working-papers/2006/demo/POP-twps0081.html (Accessed: 19 November 2026).</li>
      <li>U.S. Census Bureau (2025) American Community Survey 1-year estimates, table B05006 (place of birth for the foreign-born population), 2005–2024. Census Data API. Available at: https://api.census.gov/data.html (Accessed: 19 November 2026).</li>
      <li>INEGI (2021) Censos y Conteos de Población y Vivienda: series históricas, población total 1900–2020, as tabulated in SEMARNAT, Compendio de Estadísticas Ambientales 2021. Available at: https://apps1.semarnat.gob.mx:8443/dgeia/compendio_2021/archivos/04_demografia/d1_demograf01_01_d.pdf (Accessed: 19 November 2026).</li>
      <li>U.S. Customs and Border Protection (2026) U.S. Border Patrol apprehensions by sector, fiscal years 1960–2026 (see the border timeline's references).</li>
      <li>${OECD_MIG_REF}</li>
    </ol>
  </details>`;
}
// Both sides of the border: OECD regions on each side of a wall, population-weighted, one measure per chart
// (two lines on the same scale, never a second axis), with the national figures as thin dashed lines.
let oecdRegions = null;
fetch("data/oecd-border-regions.json").then((r) => r.json()).then((d) => { oecdRegions = d; }).catch(() => {});
const TWO_CHARTS = {};
function twoLineSvg(id, s, opt) {
  // s: { a: {year: v}, b: {...}, natA: {...}, natB: {...} }
  TWO_CHARTS[id] = { s, opt };
  const W = 320, H = 170, L = 44, R = 10, T = 10, B = 22;
  const yrs = [...new Set([...Object.keys(s.a), ...Object.keys(s.natA), ...Object.keys(s.natB)].map(Number))];
  const x0 = opt.x0, x1 = opt.x1;
  const all = [s.a, s.b, s.natA, s.natB].flatMap((o) => Object.entries(o).filter(([y]) => y >= x0 && y <= x1).map(([, v]) => v));
  const lo = opt.zero === false ? Math.min(...all) : Math.min(0, ...all), hiRaw = Math.max(...all);
  const step = niceStep((hiRaw - lo) / 4), yMax = Math.ceil(hiRaw / step) * step, yMin = Math.floor(lo / step) * step;
  opt.yMin = yMin; opt.yMax = yMax;
  const x = (v) => L + ((v - x0) * (W - L - R)) / (x1 - x0), y = (v) => T + ((yMax - v) * (H - T - B)) / (yMax - yMin);
  const ticks = []; for (let v = yMin; v <= yMax + 1e-9; v += step) ticks.push(+v.toFixed(6));
  const grid = ticks.map((v) => `<line class="nij-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="nij-axis" x="${L - 4}" y="${y(v) + 3}" text-anchor="end">${opt.yFmt(v)}</text>`).join("");
  const xt = opt.xTicks.map((v) => `<text class="nij-axis" x="${x(v)}" y="${H - 6}" text-anchor="middle">${v}</text>`).join("");
  const path = (o) => Object.entries(o).map(([k, v]) => [Number(k), v]).filter(([k]) => k >= x0 && k <= x1).sort((p, q) => p[0] - q[0])
    .map(([k, v], i, arr) => `${i === 0 || k - arr[i - 1][0] > (opt.maxGap || 1) ? "M" : "L"}${x(k).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const marks = (opt.marks || []).filter((m) => m.year >= x0 && m.year <= x1).map((m) => `<line class="mlc-mark" x1="${x(m.year)}" x2="${x(m.year)}" y1="${T}" y2="${H - B}"/><text class="mlc-marklabel" x="${x(m.year) + 2}" y="${T + 8}">${m.year}</text>`).join("");
  return `<svg class="nij-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${opt.aria}">${grid}${xt}${marks}
    <path class="nat-line nij-c" d="${path(s.natB)}"/><path class="nat-line nij-p" d="${path(s.natA)}"/>
    <path class="nij-line nij-c" d="${path(s.b)}"/><path class="nij-line nij-p" d="${path(s.a)}"/>
    ${[["b", "nij-c-dot"], ["a", "nij-p-dot"]].map(([k, cls]) => Object.entries(s[k]).filter(([yy]) => yy >= x0 && yy <= x1).map(([yy, v]) => `<circle class="${cls}" cx="${x(Number(yy)).toFixed(1)}" cy="${y(v).toFixed(1)}" r="1.8"/>`).join("")).join("")}
    <line class="nij-cross" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>
    <circle class="nij-dot nij-c-dot" r="4" visibility="hidden"/><circle class="nij-dot nij-p-dot" r="4" visibility="hidden"/>
    <rect class="tlc-hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" data-chart="${id}" data-l="${L}" data-w="${W - L - R}" data-t="${T}" data-h="${H - T - B}"/></svg>`;
}
function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw || 1)), m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}
document.addEventListener("pointermove", (e) => {
  const hit = e.target.closest && e.target.closest(".tlc-hit");
  document.querySelectorAll(".tlc-wrap").forEach((wrap) => {
    if (hit && wrap.contains(hit)) return;
    wrap.querySelectorAll(".nij-cross,.nij-dot").forEach((el) => el.setAttribute("visibility", "hidden"));
    wrap.querySelector(".nij-tip").hidden = true;
  });
  if (!hit) return;
  const svg = hit.ownerSVGElement, wrap = svg.parentNode, c = TWO_CHARTS[hit.dataset.chart];
  const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  const p = pt.matrixTransform(svg.getScreenCTM().inverse());
  const l = Number(hit.dataset.l), w = Number(hit.dataset.w), t = Number(hit.dataset.t), h = Number(hit.dataset.h), o = c.opt, s = c.s;
  const yr = o.x0 + ((p.x - l) / w) * (o.x1 - o.x0);
  const years = [...new Set([s.a, s.b, s.natA, s.natB].flatMap((q) => Object.keys(q).map(Number)))].filter((k) => k >= o.x0 && k <= o.x1);
  if (!years.length) return;
  const a = years.reduce((best, k) => (Math.abs(k - yr) < Math.abs(best - yr) ? k : best));
  const X = l + ((a - o.x0) * w) / (o.x1 - o.x0), Y = (v) => t + ((o.yMax - v) * h) / (o.yMax - o.yMin);
  const cross = svg.querySelector(".nij-cross"); cross.setAttribute("x1", X); cross.setAttribute("x2", X); cross.setAttribute("visibility", "visible");
  [["nij-p-dot", s.a[a]], ["nij-c-dot", s.b[a]]].forEach(([cls, v]) => {
    const dot = svg.querySelector(`.${cls}`);
    if (v == null) { dot.setAttribute("visibility", "hidden"); return; }
    dot.setAttribute("cx", X); dot.setAttribute("cy", Y(v)); dot.setAttribute("visibility", "visible");
  });
  const fv = (v) => (v == null ? "–" : o.fmt(v));
  const tip = wrap.querySelector(".nij-tip");
  tip.innerHTML = `<strong>${a}</strong><br><span class="nij-key nij-p"></span>${o.la} ${fv(s.a[a])}<br><span class="nij-key nij-c"></span>${o.lb} ${fv(s.b[a])}${s.natA[a] != null ? `<br>${o.na} ${fv(s.natA[a])}` : ""}${s.natB[a] != null ? `<br>${o.nb} ${fv(s.natB[a])}` : ""}`;
  tip.hidden = false;
  tip.style.left = `${Math.min(wrap.clientWidth - 190, Math.max(0, (X / 320) * wrap.clientWidth + 10))}px`;
});
const OECD_TEXT = {
  us: "The four US border states (California, Arizona, New Mexico, Texas) against the six Mexican border states (Baja California, Sonora, Chihuahua, Coahuila, Nuevo León, Tamaulipas), each side averaged by population. The OECD puts both on the same definitions, so the gap can be read directly: output per head on the US side is about two and a half times the Mexican side, and the Mexican border states have been richer than Mexico as a whole for the whole period, as the factories along the border would suggest. Homicide rates moved apart after 2007, when Mexico's drug war began, and again after 2015. Household income is left out: the Mexican regional series is defined too differently to compare.",
  evros: "Evros, the Greek regional unit along the fence, against Edirne province across the river. Where the OECD has no figures for these two (unemployment, life expectancy, born abroad) it uses the larger regions that contain them: Eastern Macedonia and Thrace against Western Marmara North (Edirne, Kırklareli, Tekirdağ). Output per head in Edirne overtook Evros in the 2010s, as Greece's crisis cut Greek output and Türkiye's grew.",
  hadrian: "Northumberland, Tyneside and Cumberland, on the English side, against the Scottish Borders and Dumfries and Galloway on the Scottish side, each averaged by population; where Cumberland has no figures it is left out of the English side. The dashed lines are the United Kingdom (purple) and Scotland (teal). Born abroad is left out because the OECD has no figures for these areas.",
};
function oecdRegionsHtml(gk) {
  const d = oecdRegions;
  if (!d || !d.groups[gk]) return "";
  const G = d.groups[gk], names = d.names;
  const marks = gk === "us" && usMexMigration ? usMexMigration.fence.filter((m) => m.year >= 1995) : gk === "evros" ? [{ year: 2012 }, { year: 2020 }] : [];
  const charts = Object.entries(G.measures).map(([mk, M]) => {
    const m = d.measures[mk], dec = m.dec;
    const money = /dollars/.test(m.unit), pct = m.unit.startsWith("%");
    const fmt = (v) => (money ? `$${Math.round(v).toLocaleString("en")}` : `${v.toFixed(dec)}${pct ? "%" : ""}`);
    const yFmt = (v) => (money ? `${Math.round(v / 1000)}k` : `${+v.toFixed(2)}`);
    const unitsTxt = (u) => u.map((c) => names[c] || c).join(", ");
    const levelNote = G.measures[mk].unitsA.length === 1 && gk === "evros" ? ` (${unitsTxt(M.unitsA)} · ${unitsTxt(M.unitsB)})` : gk === "hadrian" && !M.unitsA.includes("UKD13") ? " (English side without Cumberland)" : "";
    const ys = Object.keys(M.a).map(Number);
    const last = Math.max(...ys);
    const table = [...M.unitsA, ...M.unitsB].map((c) => {
      const s = M.units[c] || {}, ky = Object.keys(s).map(Number), ly = ky.length ? Math.max(...ky) : null;
      return `<tr><th>${names[c] || c}</th><td>${M.unitsA.includes(c) ? G.a : G.b}</td><td>${ly ? fmt(s[ly]) : "–"}</td><td>${ly || "–"}</td></tr>`;
    }).join("");
    return `<p class="fiche-text"><strong>${m.label}</strong>, ${m.unit}${levelNote}</p>
      <div class="nij-wrap tlc-wrap">${twoLineSvg(`oecd_${gk}_${mk}`, { a: M.a, b: M.b, natA: M.natA, natB: M.natB }, {
        x0: 1995, x1: 2025, xTicks: [2000, 2010, 2020], marks, yFmt, fmt, zero: mk !== "lifeexp", la: G.a, lb: G.b, na: G.natA, nb: G.natB,
        aria: `${m.label}, ${G.a} against ${G.b}: ${fmt(M.a[last])} against ${fmt(M.b[last])} in ${last}`,
      })}<div class="nij-tip" hidden></div></div>
      <details><summary>Table: ${m.label.toLowerCase()} by region, latest year</summary><div class="hist-wrap"><table class="hist-table"><thead><tr><th>Region</th><th>Side</th><th>Value</th><th>Year</th></tr></thead><tbody>${table}</tbody></table></div></details>`;
  }).join("");
  return `<details>
    <summary>Both sides of the border: regions compared, 1995–2025</summary>
    <p class="fiche-text">${OECD_TEXT[gk]} Regional figures cover whole states or counties, so they show the regions the wall divides, not the strip along it. Hover over the charts for each year.</p>
    <p class="fiche-text"><span class="nij-key nij-p"></span>${G.a} <span class="nij-key nij-c"></span>${G.b} <span class="nij-key nat-key"></span>dashed: ${G.natA === G.natB ? G.natA : `${G.natA} and ${G.natB}`} as a whole</p>
    ${charts}
    <p class="cite">In-text: (OECD, 2026)</p>
    <ol class="refs"><li>OECD (2026) OECD Regional Database: regional economy (GDP), regional income, regional labour market (rates), regional social conditions (safety), regional demography (life expectancy, mobility, population) and regional migrant population, territorial levels 2 and 3. OECD Data Explorer, SDMX API (sdmx.oecd.org, agency OECD.CFE.EDS). Available at: https://data-explorer.oecd.org/ (Accessed: 21 November 2026).</li></ol>
  </details>`;
}
// OECD International Migration Database: asylum claims in the UK, France and Greece by nationality, and Mexicans
// granted permanent residence in the US each year
let oecdMig = null;
fetch("data/oecd-migration.json").then((r) => r.json()).then((d) => { oecdMig = d; }).catch(() => {});
const OECD_MIG_REF = "OECD (2026) International Migration Database: inflows of asylum seekers (B13) and inflows of foreign population (B11) by nationality, 1995–2025. OECD Data Explorer, SDMX API (sdmx.oecd.org, dataflow OECD.ELS.IMD DSD_MIG@DF_MIG). Available at: https://data-explorer.oecd.org/ (Accessed: 21 November 2026).";
function channelAsylumHtml() {
  const m = oecdMig, o = originData;
  if (!m) return "";
  const f = (v) => (v == null ? "–" : v.toLocaleString("en"));
  const Y = 2024;
  const codes = Object.keys(m.asylum_by.GBR).sort((a, b) => ((o && o[b] && o[b].arrivals_since2018) || 0) - ((o && o[a] && o[a].arrivals_since2018) || 0));
  const rows = codes.map((c) => {
    const uk = m.asylum_by.GBR[c][Y], fr = m.asylum_by.FRA[c][Y];
    const sh = uk != null && fr != null && uk + fr > 0 ? `${Math.round((100 * uk) / (uk + fr))}%` : "–";
    return `<tr><th>${m.names[c] || c}</th><td>${f(uk)}</td><td>${f(fr)}</td><td>${sh}</td></tr>`;
  }).join("");
  const last = (s) => Math.max(...Object.keys(s).map(Number));
  return `<h3 class="wp-h">Asylum claims in the UK and France, 1995–2025</h3>
    <div class="wp-grid">
      <section>
        <p class="fiche-text">People claiming asylum in each country every year. The UK received more claims until 2002; France has received more every year since 2003, and about three times as many in 2018 and 2019. The UK's claims tripled between 2020 and 2024, from 36,000 to 108,000, as small boat arrivals rose. Hover over the chart for each year.</p>
        <div class="nij-wrap tlc-wrap">${twoLineSvg("asy_ukfr", { a: m.asylum.GBR, b: m.asylum.FRA, natA: {}, natB: {} }, {
          x0: 1995, x1: 2025, xTicks: [2000, 2010, 2020], marks: [{ year: 2015 }, { year: 2018 }], yFmt: (v) => `${Math.round(v / 1000)}k`, fmt: (v) => v.toLocaleString("en"), la: "UK", lb: "France", na: "", nb: "",
          aria: `Asylum claims in the UK and France, 1995 to 2025: ${f(m.asylum.GBR[last(m.asylum.GBR)])} in the UK and ${f(m.asylum.FRA[last(m.asylum.FRA)])} in France in the latest year`,
        })}<div class="nij-tip" hidden></div></div>
        <p class="fiche-text"><span class="nij-key nij-p"></span>UK <span class="nij-key nij-c"></span>France · marked: 2015, port and tunnel fenced; 2018, small boats begin</p>
      </section>
      <section>
        <p class="fiche-text"><strong>Who claims where?</strong> For the nationalities that cross most by small boat, claims made in each country in ${Y}. Some groups claim almost only in the UK (Iranians, Vietnamese, Eritreans, Iraqis); others claim in large numbers in France too (Afghans, Sudanese, Somalis), and Turkish nationals claim more in France. A claim in France does not stop a later crossing, and the two counts are of different people.</p>
        <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Nationality</th><th>Claims in the UK</th><th>Claims in France</th><th>UK share</th></tr></thead><tbody>${rows}</tbody></table></div>
      </section>
    </div>
    <p class="cite">The UK counts everyone named on a claim, dependants included; France's count follows the EU definition of first-time applicants. Claims are counted where they are made, whatever the route of arrival. In-text: (OECD, 2026)</p>`;
}
function evrosAsylumHtml() {
  const m = oecdMig;
  if (!m) return "";
  const pts = Object.entries(m.asylum.GRC).map(([y, v]) => [Number(y), v / 1000]).sort((a, b) => a[0] - b[0]);
  const f = (v) => v.toLocaleString("en");
  const yrs = Object.keys(m.grc_top).map(Number).filter((y) => [2010, 2012, 2015, 2016, 2019, 2020, 2022, 2024, 2025].includes(y));
  const rows = yrs.map((y) => `<tr><th>${y}</th><td>${f(m.asylum.GRC[y])}</td><td>${m.grc_top[y].map(([c, v]) => `${m.names[c] || c} ${f(v)}`).join(", ")}</td></tr>`).join("");
  return `<details>
    <summary>Asylum claims in Greece, 1996–2025</summary>
    <p class="fiche-text">People claiming asylum in Greece each year, whatever their route; most come by sea to the Aegean islands, not over the Evros, so the fences are one influence among several. Claims stayed near 10,000 a year after the 2012 fence, even as crossings moved to the islands: in 2015 most of the people who arrived travelled on through the Balkans without claiming in Greece. They jumped to 50,000 in 2016, when the Balkan route closed and the EU–Turkey statement kept new arrivals on the islands, peaked at 75,000 in 2019, fell to 23,000 in 2021 after the border closure of March 2020, the pandemic and the extended fence, and rose again to 69,000 in 2024. Hover over the chart for each year.</p>
    <div class="nij-wrap mlc-wrap">${miniLineSvg("grc_asy", pts, { x0: 1995, x1: 2026, yMax: 80, yTicks: [0, 20, 40, 60, 80], yFmt: (v) => `${v}k`, xTicks: [2000, 2010, 2020], marks: [{ year: 2012 }, { year: 2020 }], gap: 2,
      aria: "Asylum claims in Greece by year, 1996 to 2025, peaking at about 75,000 in 2019",
      tip: (v) => `${f(Math.round(v * 1000))} claims` })}<div class="nij-tip" hidden></div></div>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Year</th><th>Claims</th><th>Largest nationalities</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="cite">In-text: (OECD, 2026)</p>
    <ol class="refs"><li>${OECD_MIG_REF}</li></ol>
  </details>`;
}
// Hadrian's Wall: residents within 50 km north and south (England) of the wall, census by census
let hadrianSummary = null;
fetch("data/hadrian-summary.json").then((r) => r.json()).then((d) => { hadrianSummary = d; }).catch(() => {});
let hadrianGridSummary = null;
fetch("data/hadrian-grid.json").then((r) => r.json()).then((d) => { hadrianGridSummary = d.summary; }).catch(() => {});
let hadrianBands = null;
fetch("data/hadrian-bands.json").then((r) => r.json()).then((d) => { hadrianBands = d; }).catch(() => {});
function hadrianBandsHtml() {
  const b = hadrianBands;
  if (!b) return "";
  const Y = HWG_YEARS;
  const ch = (a, z) => (a ? `${z >= a ? "+" : ""}${Math.round((100 * (z - a)) / a)}%` : "–");
  const rows = (side) => b.bands.map((band, i) => `<tr><th>${side === "north" ? "N" : "S"} · ${band}</th>${Y.map((y) => `<td>${b.sides[side][y][i].pop.toLocaleString("en")}</td>`).join("")}<td>${ch(b.sides[side]["1971"][i].pop, b.sides[side]["2011"][i].pop)}</td></tr>`).join("");
  return `<p class="fiche-text"><strong>Residents by distance from the wall</strong>, north (N) and south (S), 1971–2011. Most people on both sides live within 5 km of the line, around Newcastle and Carlisle, which grew up along it.</p>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Side · distance</th>${Y.map((y) => `<th>${y}</th>`).join("")}<th>1971–2011</th></tr></thead><tbody>${rows("north")}${rows("south")}</tbody></table></div>`;
}
let hadrianBirth = null;
fetch("data/hadrian-birthplace.json").then((r) => r.json()).then((d) => { hadrianBirth = d; }).catch(() => {});
const HADRIAN_BIRTH_REFS = [
  "Schürer, K. and Higgs, E. (2014) Integrated Census Microdata (I-CeM), 1851-1911 [data collection]. UK Data Service. SN: 7481, release of 22 July 2026. Extract for eight border counties (Accessed: 20 November 2026).",
  "UK Data Service (2025) Integrated Census Microdata (I-CeM), England and Wales, 1921 [data collection]. SN: 9280. Extract for four English border counties (Accessed: 20 November 2026).",
  "Office for National Statistics (2014) 2011 Census: MM01CUK_ALL Origin and destination of migrants by age by sex, merged local authority districts (UK). Nomis. Available at: https://www.nomisweb.co.uk/census/2011/mm01cuk_all (Accessed: 20 November 2026).",
  "Office for National Statistics (2023) Census 2021: country of birth (60 categories) by middle layer super output area. Create a custom dataset API. Available at: https://api.beta.ons.gov.uk/v1/population-types/UR/census-observations (Accessed: 20 November 2026).",
  "Office for National Statistics (2013) 2011 Census: KS204EW Country of birth by lower layer super output area. Nomis. Available at: https://www.nomisweb.co.uk/ (Accessed: 20 November 2026).",
  "Office for National Statistics (2003) 2001 Census: KS005 Country of birth by lower layer super output area. Nomis. Available at: https://www.nomisweb.co.uk/ (Accessed: 20 November 2026).",
  "National Records of Scotland (2024) Scotland's Census 2022: UV204b Country of birth by sex by age, output areas. Available at: https://www.scotlandscensus.gov.uk/documents/2022-output-area-data/ (Accessed: 20 November 2026).",
  "National Records of Scotland (2014) Scotland's Census 2011: KS204SC Country of birth, output areas. Available at: https://www.scotlandscensus.gov.uk/documents/2011-census-table-data-output-area-2011 (Accessed: 20 November 2026).",
  "General Register Office for Scotland (2003) Scotland's Census 2001: UV08 Country of birth, output areas. Available at: https://www.scotlandscensus.gov.uk/documents/2001-census-table-data-output-area (Accessed: 20 November 2026).",
  "National Records of Scotland (2025) Output area population-weighted centroids, censuses 2001, 2011 and 2022. Spatial Data Scotland map service, Open Government Licence. Available at: https://maps.gov.scot/server/rest/services/NRS/ (Accessed: 20 November 2026).",
];
function hadrianLongHtml(b) {
  const h = b.historic;
  if (!h) return "";
  const n = (o) => o.toLocaleString("en");
  const north = [...Object.entries(h.eng_in_scotland).map(([y, v]) => [Number(y), v.pct, v]), ...["2001", "2011", "2022"].map((y) => { const v = b.eng_in_scotland.all[y]; return [Number(y), v.eng_pct, { all: v.all, n: v.england }]; })];
  const south = [...Object.entries(h.scot_in_england_south).map(([y, v]) => [Number(y), v.pct, v]), ...["2001", "2011", "2021"].map((y) => { const v = b.scot_in_england.south.all[y]; return [Number(y), v.scot_pct, { all: v.all, n: v.scotland }]; })];
  const opt = (aria, who) => ({ x0: 1845, x1: 2026, yMax: 20, yTicks: [0, 5, 10, 15, 20], yFmt: (v) => `${v}%`, xTicks: [1851, 1901, 1951, 2001], gap: 25, aria, tip: (v, y, r) => `${v.toFixed(1)}% ${who}<br>${n(r.n)} of ${n(r.all)} residents` });
  return `<p class="fiche-text"><strong>Since 1851.</strong> In the Victorian censuses the two sides looked alike: about 4–5% of people north of the wall in Scotland were born in England, and about 3% of people south of it were born in Scotland, rising to 5–6% within 5 km of the line, around Newcastle and Carlisle. From 1881 to 1921 the share of Scots south of the wall fell at every census, and in 2021 it was half its 1881 level. North of the line the share born in England has risen from 4% to 19%. Hover over the charts for each census.</p>
    <p class="fiche-text"><strong>Born in England, living in Scotland within 50 km north of the wall</strong></p>
    <div class="nij-wrap mlc-wrap">${miniLineSvg("hw_eng_n", north, opt("Share of residents born in England, Scottish side of the wall within 50 km: 3.9% in 1851, 5.6% in 1901, 15.2% in 2001, 18.8% in 2022", "born in England"))}<div class="nij-tip" hidden></div></div>
    <p class="fiche-text"><strong>Born in Scotland, living in England within 50 km south of the wall</strong></p>
    <div class="nij-wrap mlc-wrap">${miniLineSvg("hw_sco_s", south, opt("Share of residents born in Scotland, English side south of the wall within 50 km: 2.6% in 1851, 3.2% in 1881, 1.4% in 1921, 1.8% in 2001, 1.6% in 2021", "born in Scotland"))}<div class="nij-tip" hidden></div></div>
    <p class="cite">Dashed lines join censuses with no figures between them: Scotland 1911–1991 and England 1931–1991 are not covered yet, and England 1871 is missing from I-CeM. ${h.note} In-text: (Schürer and Higgs, 2014; UK Data Service, 2025)</p>`;
}
function hadrianMovesHtml(b) {
  const m = b.moves_2011;
  if (!m) return "";
  const r = (x, n) => ((1000 * x) / n).toFixed(1);
  const row = (label, o, inLab, outLab) => `<tr><th>${label}</th><td>${o.in.toLocaleString("en")}</td><td>${o.out.toLocaleString("en")}</td><td>${r(o.in, o.pop)}</td><td>${r(o.out, o.pop)}</td></tr>`;
  return `<p class="fiche-text"><strong>Moves across the border in one year (2010–11)</strong>: people whose address a year before the 2011 census was on the other side. Near the line, people cross more often than in the two countries as a whole: the two Scottish border councils exchange people with England at 1.3 to 1.5 times Scotland's rate, and the English councils along the wall exchange people with Scotland at more than twice England's rate. In both places as many left as arrived, so the larger share of English-born people north of the wall built up over decades rather than from a one-way flow in that year. A quarter of the people who moved from England to the Scottish border councils came from the councils along the wall.</p>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Area</th><th>Arrived from the other country</th><th>Left for the other country</th><th>Arrived per 1,000 residents</th><th>Left per 1,000</th></tr></thead><tbody>
    ${row("Scottish border councils (Dumfries and Galloway, Scottish Borders)", m.north)}
    ${row("English councils along the wall", m.south)}
    <tr class="hist-nat"><th>All of Scotland</th><td>${m.scotland.in.toLocaleString("en")}</td><td>${m.scotland.out.toLocaleString("en")}</td><td>${r(m.scotland.in, m.scotland.pop)}</td><td>${r(m.scotland.out, m.scotland.pop)}</td></tr>
    <tr class="hist-nat"><th>All of England</th><td>${m.england.in.toLocaleString("en")}</td><td>${m.england.out.toLocaleString("en")}</td><td>${r(m.england.in, m.england.pop)}</td><td>${r(m.england.out, m.england.pop)}</td></tr>
    </tbody></table></div>
    <p class="cite">Whole council areas, so wider than the 50 km band. English councils: Carlisle, Allerdale, Copeland, Eden, Northumberland, Newcastle upon Tyne, North and South Tyneside, Gateshead, Sunderland and County Durham. Residents aged 1 and over. In-text: (Office for National Statistics, 2014)</p>`;
}
function hadrianBirthHtml() {
  const b = hadrianBirth;
  if (!b) return "";
  const pct = (v) => (v == null ? "–" : `${v.toFixed(1)}%`);
  const engYears = ["2001", "2011", "2021"], scoYears = ["2001", "2011", "2022"];
  const rowsS = ["all", ...b.bands].map((k) => `<tr><th>${k === "all" ? "All within 50 km" : k}</th>${engYears.map((y) => `<td>${pct(b.scot_in_england.south[k][y].scot_pct)}</td>`).join("")}<td>${b.scot_in_england.south[k]["2021"].scotland.toLocaleString("en")}</td></tr>`).join("");
  const rowsN = ["all", ...b.bands].map((k) => `<tr><th>${k === "all" ? "All within 50 km" : k}</th>${scoYears.map((y) => `<td>${pct(b.eng_in_scotland[k][y].eng_pct)}</td>`).join("")}<td>${b.eng_in_scotland[k]["2022"].england.toLocaleString("en")}</td></tr>`).join("");
  const nE = b.national.scot_in_england, nS = b.national.eng_in_scotland;
  const natS = `<tr class="hist-nat"><th>All of England</th>${engYears.map((y) => `<td>${pct(nE[y].pct)}</td>`).join("")}<td>${nE["2021"].scotland.toLocaleString("en")}</td></tr>`;
  const natN = `<tr class="hist-nat"><th>All of Scotland</th>${scoYears.map((y) => `<td>${pct(nS[y].pct)}</td>`).join("")}<td>${nS["2022"].england.toLocaleString("en")}</td></tr>`;
  const nn = b.scot_in_england.north.all;
  return `<details>
    <summary>Crossing the line: where people were born, 2001–2022</summary>
    <p class="fiche-text">The wall was built to control movement from the north. The census can only show where people were born, not when or why they moved. In numbers, the two groups are of similar size: about 29,000 people born in Scotland live within 50 km south of the wall, and about 23,500 born in England live within 50 km north of it in Scotland. But the south has fifteen times the people, so the north is far more shaped by arrivals from the other side. <strong>North of the wall in Scotland, about one resident in five was born in England</strong>: 15.2% in 2001, 18.8% in 2022, twice the rate for Scotland as a whole, and close to 30% between 5 and 20 km from the line. <strong>South of the wall, fewer than one in fifty was born in Scotland</strong> (1.8% in 2001, 1.6% in 2021). That is above the rate for England as a whole, and falling at both scales.</p>
    ${hadrianLongHtml(b)}
    <p class="fiche-text"><strong>Born in Scotland, living in England south of the wall</strong></p>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Distance from the wall</th>${engYears.map((y) => `<th>${y}</th>`).join("")}<th>People, 2021</th></tr></thead><tbody>${rowsS}${natS}</tbody></table></div>
    <p class="fiche-text"><strong>Born in England, living in Scotland north of the wall</strong></p>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Distance from the wall</th>${scoYears.map((y) => `<th>${y}</th>`).join("")}<th>People, 2022</th></tr></thead><tbody>${rowsN}${natN}</tbody></table></div>
    ${hadrianMovesHtml(b)}
    <p class="fiche-text">In the part of England north of the wall (Northumberland and North Tyneside), ${pct(nn["2001"].scot_pct)} of residents were born in Scotland in 2001 and ${pct(nn["2021"].scot_pct)} in 2021, reaching ${pct(b.scot_in_england.north["35–50 km"]["2001"].scot_pct)} in the band 35–50 km out, nearest the Scottish border.</p>
    <p class="cite">${b.note} Census birthplace counts everyone living there on census day, whatever their age or how long ago they moved; it is not a count of moves. Moves between censuses (origin–destination tables) and the 1851–1911 censuses would show movement directly; they are being requested from the UK Data Service. In-text: (Office for National Statistics, 2003; 2013; 2023; General Register Office for Scotland, 2003; National Records of Scotland, 2014; 2024; 2025)</p>
    <ol class="refs">${HADRIAN_BIRTH_REFS.map((r) => `<li>${r}</li>`).join("")}</ol>
  </details>`;
}
function hadrianGridHtml() {
  const s = hadrianGridSummary;
  if (!s) return "";
  const cell = (side, y, k) => { const v = s[side][y] && s[side][y][k]; return v == null ? "–" : k === "pop" ? v.toLocaleString("en") : `${v}%`; };
  const head = HWG_YEARS.map((y) => `<th>${y} N</th><th>${y} S</th>`).join("");
  const line = (label, k) => `<tr><th>${label}</th>${HWG_YEARS.map((y) => `<td>${cell("north", y, k)}</td><td>${cell("south", y, k)}</td>`).join("")}</tr>`;
  const rows = [line("Residents", "pop"), ...Object.entries(HWG_INDICATORS).filter(([k]) => k !== "pop").map(([k, ind]) => line(ind.label, k))].join("");
  return `<details>
    <summary>Either side of the wall, 1971–2011 (within 50 km)</summary>
    <p class="fiche-text">Residents of the 1 km squares within 50 km of the wall line, north (N) or south (S) of it. North of the wall this reaches into southern Scotland (Dumfries and Galloway, the Scottish Borders) as well as Northumberland and North Tyneside; south of it, Cumbria with its west coast, County Durham, Gateshead, South Tyneside and Sunderland. Beyond the wall's two ends, the side follows the Tyne to the sea in the east (North Shields and Tynemouth north, South Shields and Sunderland south) and the middle of the Solway Firth in the west (Annan and Dumfries north, the Cumbrian coast south). The censuses did not ask about religion before 2001 or about ethnicity before 1991, and have never asked about income.</p>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Census</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
    ${hadrianBandsHtml()}
    <button type="button" class="compare-btn compare-maps-btn" data-layer-compare="hw" data-play="hwg_pop">▶ Play the 1 km square maps over time, 1971–2011</button>
    <button type="button" class="compare-btn compare-maps-btn" data-layer-compare="hw" data-play="hwp_cross">▶ Play the parish maps over time, 1851–1921 (born across the border, Irish-born, density)</button>
    <p class="cite">The 1971 population counts people present on census night, later censuses usual residents. Each census's small areas were reallocated to 1 km squares by the PopChange project, so all years share the same squares. In-text: (Lloyd et al., 2017; 2018)</p>
    <ol class="refs">${POPCHANGE_REFS.map((r) => `<li>${r}</li>`).join("")}</ol>
  </details>`;
}
// East and West Berlin along the wall: before (1946–1961), during (1961–1989) and after (1990 to today)
let berlinSides = null;
fetch("data/berlin-sides.json").then((r) => r.json()).then((d) => { berlinSides = d; }).catch(() => {});
const BERLIN_REFS = {
  wall: "Forum für Geschichte und Gegenwart e.V. and Senatsverwaltung für Stadtentwicklung, Bauen und Wohnen Berlin (2025) Verlauf der Berliner Mauer, 1989 [WFS]. Geoportal Berlin, Datenlizenz Deutschland – Zero – Version 2.0. Available at: https://gdi.berlin.de/services/wfs/berlinermauer (Accessed: 21 November 2026).",
  ortsteile: "Senatsverwaltung für Stadtentwicklung, Bauen und Wohnen Berlin (2026) ALKIS Berlin Ortsteile [WFS]. Geoportal Berlin, Datenlizenz Deutschland – Zero – Version 2.0. Available at: https://gdi.berlin.de/services/wfs/alkis_ortsteile (Accessed: 21 November 2026). Used to place each area in former East or West Berlin.",
  lor: "Senatsverwaltung für Stadtentwicklung, Bauen und Wohnen Berlin (2021; 2019) Lebensweltlich orientierte Räume (LOR): Planungsräume und Bezirksregionen 2021 and 2019 [WFS]. Geoportal Berlin. Available at: https://gdi.berlin.de/services/wfs/lor_2021 (Accessed: 21 November 2026).",
  mss: "Senatsverwaltung für Stadtentwicklung, Bauen und Wohnen Berlin (2019; 2021; 2023; 2025) Monitoring Soziale Stadtentwicklung: Index-Indikatoren auf Planungsraum-Ebene, Berichte 2019, 2021, 2023 und 2025. Available at: https://www.berlin.de/sen/stadt/stadtdaten/stadtwissen/monitoring-soziale-stadtentwicklung/ (Accessed: 21 November 2026).",
  crime: "Polizei Berlin (2026) Kriminalitätsatlas Berlin: Fallzahlen und Häufigkeitszahlen 2016–2025 nach Bezirksregionen. CC BY-SA. Available at: https://daten.berlin.de/datensaetze/kriminalitatsatlas-berlin (Accessed: 21 November 2026).",
  gssa: "Senatsverwaltung für Wissenschaft, Gesundheit und Pflege Berlin (2022) Gesundheits- und Sozialstrukturatlas Berlin 2022: Indexwerte auf Ebene der Bezirksregionen. CC BY. Available at: https://daten.berlin.de/ (Accessed: 21 November 2026).",
  life: "Senatsverwaltung für Wissenschaft, Gesundheit und Pflege Berlin (2024) Antwort auf die Schriftliche Anfrage 19/20039: Lebenserwartung in Berlin. Abgeordnetenhaus Berlin, Drucksache 19/20039. Available at: https://pardok.parlament-berlin.de/starweb/adis/citat/VT/19/SchrAnfr/S19-20039.pdf (Accessed: 21 November 2026).",
  income: "Amt für Statistik Berlin-Brandenburg (2025) Statistischer Bericht A I 10 / A I 11 / A VI 2 – j/24: Ergebnisse des Mikrozensus im Land Berlin 2024 (Erstergebnis), table 7.5. Potsdam. Available at: https://download.statistik-berlin-brandenburg.de/e5a88f61949ce1dc/6541131bf63f/SB_A01-10-00_2024j01_BE.pdf (Accessed: 21 November 2026).",
  afs100: "Amt für Statistik Berlin-Brandenburg (2020) 100 Jahre Groß-Berlin. Potsdam. Available at: https://www.statistischebibliothek.de/mir/servlets/MCRFileNodeServlet/BBMonografie_derivate_00000068/100jahregrossberlin.pdf (Accessed: 21 November 2026).",
  refugees: "Rytlewski, R. and Opp de Hipt, M. (eds.) (1987) Die Deutsche Demokratische Republik in Zahlen 1945/1949–1980. Munich: Beck, p. 28; reproduced in German History in Documents and Images (GHI Washington), document 4080. Available at: https://germanhistorydocs.org/de/die-besatzungszeit-und-die-entstehung-zweier-staaten-1945-1961/ghdi:document-4080 (Accessed: 21 November 2026).",
  leaving: "Hertle, H.-H., Jarausch, K.H. and Kleßmann, C. (eds.) (2002) Mauerbau und Mauerfall: Ursachen – Verlauf – Auswirkungen. Berlin: Links, pp. 310–314; reproduced in German History in Documents and Images (GHI Washington), document 824. Available at: https://germanhistorydocs.org/de/zwei-deutsche-staaten-1961-1989/ghdi:document-824 (Accessed: 18 December 2026).",
  gdrYearbook: "Staatliche Zentralverwaltung für Statistik (1968; 1971; 1972; 1982; 1986; 1989) and Statistisches Amt der DDR (1990) Statistisches Jahrbuch der Deutschen Demokratischen Republik. Berlin: Staatsverlag and Rudolf Haufe Verlag: crime by district (1968; 1971, p. 480; 1990, p. 443), infant mortality by district (1972, p. 449; 1982, p. 353; 1986, p. 361; 1989, p. 367; 1990, p. 405), life expectancy by district (1990, p. 426). Scans: Universitätsbibliothek Mannheim, https://digi.bib.uni-mannheim.de/fileadmin/statjahrb/, and https://www.gvoon.de/ (Accessed: 18 December 2026).",
  neueJustiz: "Neue Justiz (1986) Hohe Kriminalitätszuwachsraten auch in Westberlin. Neue Justiz, 8/86, p. 326, table 6. Available at: https://www.gvoon.de/art/dokumente/1986/zeitschrift-neue-justiz-nj-ddr-1986/pdf/zeitschrift-neue-justiz-nj-ddr-1986-seite_326.pdf (Accessed: 18 December 2026).",
  pop: "Statistisches Landesamt Berlin (1946–1989) population counts and estimates for Berlin (West); Staatliche Zentralverwaltung für Statistik der DDR (1946–1989) Statistisches Jahrbuch der DDR, for Berlin (Ost); as tabulated in Wikipedia (n.d.) West-Berlin and Ost-Berlin. Available at: https://de.wikipedia.org/wiki/West-Berlin and https://de.wikipedia.org/wiki/Ost-Berlin (Accessed: 21 November 2026).",
};
function berlinSidesHtml() {
  const d = berlinSides;
  if (!d) return "";
  const f = (v) => (v == null ? "–" : v.toLocaleString("en"));
  const pct = (v) => (v == null ? "–" : `${v.toFixed(1)}%`);
  const chart = (id, a, b, opt) => `<div class="nij-wrap tlc-wrap">${twoLineSvg(id, { a, b, natA: {}, natB: {} }, { na: "", nb: "", la: "East", lb: "West", maxGap: 10, ...opt })}<div class="nij-tip" hidden></div></div>`;
  const ser = (fn) => ["East", "West"].map((sd) => Object.fromEntries(Object.keys(d.crime).map((y) => [y, fn(d.crime[y][sd])])));
  const mser = (k) => ["East", "West"].map((sd) => Object.fromEntries(Object.keys(d.mss).map((y) => [y, d.mss[y][sd].All[k]])));
  const [pe, pw] = [d.population.East, d.population.West];
  const ref = d.refugees;
  const lv = d.leaving, sum = (o) => Object.values(o).reduce((s, v) => s + v, 0);
  const fled = Object.fromEntries(Object.keys(lv.permit).map((y) => [y, lv.third[y] + lv.border[y]]));
  const wy = d.wall_years;
  const BANDS = ["Within 1 km of the wall", "1–3 km", "Over 3 km", "All"];
  const bandRows = BANDS.map((b) => `<tr${b === "All" ? ' class="hist-total"' : ""}><th>${b === "All" ? "Whole side" : b}</th>${["East", "West"].map((sd) => `<td>${pct(d.mss["2024"][sd][b].unemp)}</td><td>${pct(d.mss["2024"][sd][b].childpov)}</td><td>${f(d.crime["2025"][sd][b].kiez)}</td>`).join("")}</tr>`).join("");
  const mean = (y, bs, i) => (bs.reduce((s, b) => s + d.life[y][b][i], 0) / bs.length).toFixed(1);
  const lifeRows = Object.keys(d.life).map((y) => `<tr><th>${y}</th><td>${mean(y, d.east_districts, 0)}</td><td>${mean(y, d.west_districts, 0)}</td><td>${mean(y, d.east_districts, 1)}</td><td>${mean(y, d.west_districts, 1)}</td></tr>`).join("");
  const inc = d.income2024;
  const [ue, uw] = mser("unemp"), [ce, cw] = mser("childpov");
  const [ke, kw] = ser((r) => r.All.kiez), [ae, aw] = ser((r) => r.All.assault), [be, bw] = ser((r) => r.All.burglary);
  const near = (sd, k) => d.mss["2024"][sd]["Within 1 km of the wall"][k];
  return `<details>
    <summary>East and West Berlin along the wall: before, during and after</summary>
    <p class="fiche-text">The line is the front wall as it stood on aerial photographs of April 1989; 52.8 km of it ran between East and West Berlin, the rest between West Berlin and East Germany. After 1990 each of Berlin's 542 planning areas and 143 district regions still lies wholly on one side of the old line, so the two halves can be compared today. <span class="nij-key nij-p"></span>East <span class="nij-key nij-c"></span>West. Hover over the charts for each year.</p>
    ${playButtonHtml("be")}
    <p class="fiche-text"><strong>Before the wall, 1946–1961.</strong> People could still cross the sector boundary. West Berlin registered 316,000 people moving in from East Berlin between 1949 and 1961, and 75,000 moving the other way; in 1953, the year of the uprising, 270,000 people from the rest of East Germany moved to West Berlin (Amt für Statistik Berlin-Brandenburg, 2020). Most went on to West Germany: ${f(Object.values(ref).reduce((s, v) => s + v, 0) * 1000)} people fled East Germany for West Germany and West Berlin from 1949 to 1962, ${f(ref["1953"] * 1000)} in 1953 alone (Rytlewski and Opp de Hipt, 1987). East Berlin's population fell from ${f(pe["1950"])} in 1950 to ${f(pe["1961"])} in 1961, while West Berlin's rose to ${f(pw["1956"])} in 1956.</p>
    ${chart("be_pop", pe, pw, { x0: 1946, x1: 1990, xTicks: [1950, 1960, 1970, 1980, 1990], marks: [{ year: 1961 }, { year: 1989 }], yFmt: (v) => `${(v / 1e6).toFixed(1)}m`, fmt: (v) => v.toLocaleString("en"), aria: `Population of East and West Berlin, 1946 to 1989: ${f(pe["1989"])} and ${f(pw["1989"])} in 1989` })}
    <p class="cite">Population (censuses and official estimates, so the line jumps at the 1987 West Berlin census, which found 7% more people than estimated).</p>
    <div class="nij-wrap tlc-wrap">${twoLineSvg("be_ref", { a: Object.fromEntries(Object.entries(ref).map(([y, v]) => [y, v * 1000])), b: {}, natA: {}, natB: {} }, { x0: 1949, x1: 1962, xTicks: [1950, 1955, 1960], marks: [{ year: 1961 }], yFmt: (v) => `${Math.round(v / 1000)}k`, fmt: (v) => v.toLocaleString("en"), la: "Refugees from East Germany", lb: "", na: "", nb: "", aria: "Refugees from East Germany to West Germany and West Berlin each year, 1949 to 1962" })}<div class="nij-tip" hidden></div></div>
    <p class="cite">Refugees from East Germany (including East Berlin) to West Germany and West Berlin each year, 1949–1962: people who asked for recognition or emergency admission within six months of arriving.</p>
    <p class="fiche-text"><strong>The wall years, 1961–1989.</strong> Moving across was almost impossible. West Berlin still gained 116,000 people from East Germany between 1963 and 1988 on balance, about half of them from East Berlin, and in 1989 26,000 people moved from East to West Berlin (Amt für Statistik Berlin-Brandenburg, 2020). In West Berlin unemployment had reached almost 300,000 in 1950 after the blockade; once the wall cut off commuters from the East it fell below 10,000 from the mid-1960s to the early 1970s. East Berlin published no unemployment: work was a right and a duty.</p>
    <p class="fiche-text">Across East Germany as a whole, ${f(sum(lv.permit))} people left for the West with an exit permit between 1962 and 1988, and ${f(sum(fled))} fled. Most of those who fled went through other countries: the number who got over the border fortifications themselves fell from ${f(lv.border["1962"])} in 1962 to ${f(lv.border["1985"])} in 1985. West Germany also paid for the release of ${f(sum(lv.prisoners))} political prisoners between 1964 and 1989. In 1989, when the wall opened, ${f(lv.total["1989"])} people left (Hertle, Jarausch and Kleßmann, 2002).</p>
    <p class="cite"><span class="nij-key nij-p"></span>Left with an exit permit <span class="nij-key nij-c"></span>Fled</p>
    ${chart("be_leave", lv.permit, fled, { x0: 1962, x1: 1988, xTicks: [1965, 1970, 1975, 1980, 1985], yFmt: (v) => `${Math.round(v / 1000)}k`, fmt: (v) => v.toLocaleString("en"), la: "With an exit permit", lb: "Fled", aria: `People leaving East Germany for West Germany and West Berlin each year, 1962 to 1988: ${f(lv.permit["1988"])} with an exit permit and ${f(fled["1988"])} who fled in 1988` })}
    <p class="cite">People leaving East Germany (including East Berlin) for West Germany and West Berlin each year, 1962–1988, West German figures; not published for East Berlin alone in the sources checked. Fled: through third countries and similar routes, or over the border fortifications. 1989 is left off the chart because it would flatten every other year, and its split is not given.</p>
    <p class="fiche-text"><strong>Crime in the wall years.</strong> Recorded offences per 100,000 residents in East Berlin, as published by East Germany:</p>
    ${chart("be_crime_gdr", wy.crime_east, {}, { x0: 1960, x1: 1989, xTicks: [1960, 1965, 1970, 1975, 1980, 1985], marks: [{ year: 1961 }], yFmt: (v) => f(v), fmt: (v) => v.toLocaleString("en"), la: "East Berlin", lb: "", aria: `Recorded offences per 100,000 residents in East Berlin, 1960 to 1970 and 1985 to 1989: ${f(wy.crime_east["1960"])} in 1960 and ${f(wy.crime_east["1989"])} in 1989` })}
    <p class="cite">1971–1984: not found yet in the sources checked. West Berlin's police recorded ${f(wy.crime_west["1975"])} per 100,000 in 1975, ${f(wy.crime_west["1980"])} in 1980 and ${f(wy.crime_west["1985"])} in 1985, as quoted by an East German law journal that used them to criticise the West (Neue Justiz, 1986). Do not read the two as a like-for-like gap: each state defined and counted offences in its own way, and the East German figures could not be checked independently.</p>
    <p class="fiche-text"><strong>Health in the wall years.</strong> In 1988/89 life expectancy at birth in East Berlin was ${wy.life_east_1988_89.men.toFixed(1)} years for men and ${wy.life_east_1988_89.women.toFixed(1)} for women, against ${wy.life_gdr_1988_89.men.toFixed(1)} and ${wy.life_gdr_1988_89.women.toFixed(1)} in East Germany as a whole. Infant deaths per 1,000 live births:</p>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th></th>${Object.keys(wy.infant_east).map((y) => `<th>${y}</th>`).join("")}</tr></thead><tbody><tr><th>East Berlin</th>${Object.values(wy.infant_east).map((v) => `<td>${v.toFixed(1)}</td>`).join("")}</tr><tr><th>East Germany</th>${Object.values(wy.infant_gdr).map((v) => `<td>${v.toFixed(1)}</td>`).join("")}</tr></tbody></table></div>
    <p class="cite">1981 and 1985 are provisional. Matching West Berlin health figures, and income for either half, were not found yet in the sources checked. In-text: (Statistisches Jahrbuch der DDR, 1968–1990)</p>
    <p class="fiche-text"><strong>After the wall, 1990 to today.</strong> The gap now runs the other way along the old line. The East side of the former wall strip (Mitte, Prenzlauer Berg, Friedrichshain) is now better off on these measures than the West side (Wedding, Kreuzberg, northern Neukölln, Tiergarten, Moabit): within 1 km of the wall, ${pct(near("West", "unemp"))} of working-age residents in the West were unemployed and on basic income support in 2024, against ${pct(near("East", "unemp"))} in the East, and ${pct(near("West", "childpov"))} of children against ${pct(near("East", "childpov"))}. Further out the two sides are much closer.</p>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th rowspan="2">Distance from the wall</th><th colspan="3">East</th><th colspan="3">West</th></tr><tr><th>Unemployed (SGB II) 2024</th><th>Children on income support 2024</th><th>Neighbourhood crime per 100,000, 2025</th><th>Unemployed (SGB II) 2024</th><th>Children on income support 2024</th><th>Neighbourhood crime per 100,000, 2025</th></tr></thead><tbody>${bandRows}</tbody></table></div>
    <p class="fiche-text"><strong>Jobs and poverty</strong>, whole sides, 2018–2024: unemployed people on basic income support (SGB II), share of residents aged 15 to retirement age</p>
    ${chart("be_unemp", ue, uw, { x0: 2018, x1: 2024, xTicks: [2018, 2020, 2022, 2024], yFmt: (v) => `${v}%`, fmt: (v) => `${v.toFixed(1)}%`, aria: `Unemployment on basic income support, East and West Berlin, 2018 to 2024: ${ue["2024"]}% and ${uw["2024"]}% in 2024` })}
    <p class="fiche-text">Children under 15 in households on basic income support</p>
    ${chart("be_childpov", ce, cw, { x0: 2018, x1: 2024, xTicks: [2018, 2020, 2022, 2024], yFmt: (v) => `${v}%`, fmt: (v) => `${v.toFixed(1)}%`, aria: `Child poverty, East and West Berlin, 2018 to 2024: ${ce["2024"]}% and ${cw["2024"]}% in 2024` })}
    <p class="fiche-text"><strong>Income</strong>, 2024: in the four districts wholly in the former East, ${pct(inc.East.under1500)} of households had a net income under €1,500 a month and ${pct(inc.East.from4000)} €4,000 or more; in the six wholly in the former West, ${pct(inc.West.under1500)} and ${pct(inc.West.from4000)} (Amt für Statistik Berlin-Brandenburg, 2025). The two districts that straddle the line, Mitte and Friedrichshain-Kreuzberg, are left out.</p>
    <p class="fiche-text"><strong>Crime</strong>, whole sides, 2016–2025, per 100,000 residents, by where the offence happened. Neighbourhood offences (the police's "Kieztaten": street robbery, assault, burglary, vehicle and bicycle theft, arson, damage and graffiti):</p>
    ${chart("be_kiez", ke, kw, { x0: 2016, x1: 2025, xTicks: [2016, 2019, 2022, 2025], yFmt: (v) => f(v), fmt: (v) => v.toLocaleString("en"), aria: `Neighbourhood crime per 100,000 residents, East and West Berlin, 2016 to 2025: ${f(ke["2025"])} and ${f(kw["2025"])} in 2025` })}
    <p class="fiche-text">Assaults</p>
    ${chart("be_assault", ae, aw, { x0: 2016, x1: 2025, xTicks: [2016, 2019, 2022, 2025], yFmt: (v) => f(v), fmt: (v) => v.toLocaleString("en"), aria: `Assaults per 100,000 residents, East and West Berlin, 2016 to 2025: ${f(ae["2025"])} and ${f(aw["2025"])} in 2025` })}
    <p class="fiche-text">Home burglaries</p>
    ${chart("be_burglary", be, bw, { x0: 2016, x1: 2025, xTicks: [2016, 2019, 2022, 2025], yFmt: (v) => f(v), fmt: (v) => v.toLocaleString("en"), aria: `Home burglaries per 100,000 residents, East and West Berlin, 2016 to 2025: ${f(be["2025"])} and ${f(bw["2025"])} in 2025` })}
    <p class="fiche-text"><strong>Health.</strong> Life expectancy at birth, average of the districts wholly in the former East (${d.east_districts.join(", ")}) and wholly in the former West (${d.west_districts.join(", ")}); figures below district level are not published. On the city's health and social index (2022, data for 2019), the East scores better overall (${d.gssa.GESIx_2022.East} against ${d.gssa.GESIx_2022.West}; 0 is the city average, higher is better) but slightly worse on its health sub-index (${d.gssa.DIII_2022.East} against ${d.gssa.DIII_2022.West}).</p>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Years</th><th>Women, East</th><th>Women, West</th><th>Men, East</th><th>Men, West</th></tr></thead><tbody>${lifeRows}</tbody></table></div>
    <p class="cite">How to read it: unemployment here counts only people on basic income support (SGB II), not all unemployed. Crime counts offences where they happened, so rates are high where many people visit and few live. 2018 uses the planning areas of 2006–2020, later years those of 2021; both respect the old line. Distances are from each area to the nearest stretch of the wall between East and West Berlin. In-text: (Forum für Geschichte und Gegenwart and SenSBW, 2025; SenSBW, 2019–2025; Polizei Berlin, 2026; SenWGP, 2022; 2024; Amt für Statistik Berlin-Brandenburg, 2020; 2025; Rytlewski and Opp de Hipt, 1987; Hertle, Jarausch and Kleßmann, 2002)</p>
    <ol class="refs">${Object.values(BERLIN_REFS).map((r) => `<li>${r}</li>`).join("")}</ol>
  </details>`;
}
function hadrianSidesHtml() {
  if (!hadrianSummary) return "";
  const s = hadrianSummary;
  const cell = (side, y, k) => { const v = s[side][y] && s[side][y][k]; return v == null ? "–" : k === "pop" ? v.toLocaleString("en") : k === "income" ? `£${v.toLocaleString("en")}` : `${v}%`; };
  const sc = s.scotland || {};
  const scCell = (y, k) => { const v = sc[y] && sc[y][k]; return v == null ? "–" : k === "pop" ? v.toLocaleString("en") : `${v}%`; };
  const head = HW_YEARS.map((y) => `<th>${y} N England</th><th>${y === "2021" ? "2022" : y} N Scotland</th><th>${y} S</th>`).join("");
  const line = (label, k) => `<tr><th>${label}</th>${HW_YEARS.map((y) => `<td>${cell("north", y, k)}</td><td>${scCell(y, k)}</td><td>${cell("south", y, k)}</td>`).join("")}</tr>`;
  const rows = [line("Residents", "pop"), ...Object.entries(HW_INDICATORS).map(([k, ind]) => line(ind.label, k))].join("");
  const inc = HW_INCOME_YEARS.map((y) => `<tr><th>${y === "2023" ? "2022/23" : `${Number(y) - 1}/${y.slice(2)}`}</th><td>${cell("north", y, "income")}</td><td>${cell("south", y, "income")}</td></tr>`).join("");
  const c = s.crime;
  const cy = s.crime_years || {};
  const v = (x) => (x == null ? "–" : x);
  const crRows = Object.entries(HW_CRIME_YEARS).filter(([y]) => cy[y]).map(([y, fy]) => `<tr><th>${fy}</th><td>${v(cy[y].north && cy[y].north.crime_rate)}</td><td>${v(cy[y].south && cy[y].south.crime_rate)}</td><td>${v(cy[y].north && cy[y].north.simd_rate)}</td><td>${v(sc.crime && sc.crime[y] && sc.crime[y].simd_rate)}</td><td>${v(cy[y].south && cy[y].south.simd_rate)}</td></tr>`).join("")
    + (c ? `<tr><th>2025/26</th><td>${c.north.crime_rate}</td><td>${c.south.crime_rate}</td><td>–</td><td>–</td><td>–</td></tr>` : "");
  const cr = `<div class="hist-wrap"><table class="hist-table"><thead><tr><th rowspan="2">Crime per 1,000 residents</th><th colspan="2">All recorded crime (England)</th><th colspan="3">Violence, sexual offences, housebreaking, vandalism, drugs</th></tr><tr><th>N England</th><th>S</th><th>N England</th><th>N Scotland</th><th>S</th></tr></thead><tbody>${crRows}</tbody></table></div>
    ${c ? `<p class="fiche-text">October 2025 to September 2026 (England): violence and sexual offences north ${c.north.violent_rate}, south ${c.south.violent_rate}; anti-social behaviour north ${c.north.asb_rate}, south ${c.south.asb_rate} per 1,000.</p>` : ""}`;
  return `<details>
    <summary>Either side of the wall today, 2001–2026 (within 50 km)</summary>
    <p class="fiche-text">Residents of the small areas within 50 km of the wall line, north (N) or south (S) of it. North of the wall, England (Northumberland, North Tyneside, Newcastle's northern suburbs, Carlisle north of the Eden) and Scotland (southern Dumfries and Galloway and the Scottish Borders) are shown apart, so the wall line and the national border can be compared. Beyond the wall's two ends, the side follows the Tyne to the sea in the east and the middle of the Solway Firth in the west. ${s.note || ""}</p>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Census</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Household income after tax (equivalised, a year; England only)</th><th>North</th><th>South</th></tr></thead><tbody>${inc}</tbody></table></div>
    ${cr}
    <button type="button" class="compare-btn compare-maps-btn" data-layer-compare="hw">Compare neighbourhood maps side by side</button>
    <p class="cite">Shares are of all residents (households for housing). England: 2001 and 2011 are carried onto the 2021 small areas (LSOAs). Scotland: census output areas added up into 2011 data zones; its latest census was in 2022, not 2021. Income is averaged over areas weighted by their 2021 residents, in pounds of each year; no Scottish estimate on the same basis has been found yet. Crime: police.uk has no Scottish data, and Police Scotland publishes crime by small area only through the deprivation index (SIMD) for 2014/15 and 2017/18, for a set of crimes; the English figures beside it use the closest police.uk categories, which also count burglaries of shops and businesses. The wall has not been a border since Roman times: these figures describe the places on either side of it today. See the parish maps for 1851–1921 and the 1 km squares for 1971–2011.</p>
    <ol class="refs">${HADRIAN_REFS.map((r) => `<li>${r}</li>`).join("")}</ol>
  </details>`;
}
let belfastBands = null;
fetch("data/belfast-bands.json").then((r) => r.json()).then((d) => { belfastBands = d; }).catch(() => {});
function belfastBandsHtml() {
  const b = belfastBands;
  if (!b) return "";
  const Y = Object.keys(b.years);
  const f = (v, u = "%") => (v == null ? "–" : u ? `${v}${u}` : v.toLocaleString("en"));
  const table = (k, u, label) => `<tr class="hist-total"><th colspan="${Y.length + 1}">${label}</th></tr>` + b.bands.map((band, i) => `<tr><th>${band}</th>${Y.map((y) => `<td>${f(b.years[y][i][k], u)}</td>`).join("")}</tr>`).join("");
  return `<details>
    <summary>Did the walls freeze where people live? Belfast by distance from the walls, 1971–2021</summary>
    <p class="fiche-text">Residents grouped by how far they live from the nearest peace wall on the map. Between 1971 and 1991, the years of the Troubles and of most wall building, the population within 250 m of a wall halved (${f(b.years["1971"][0].pop, "")} to ${f(b.years["1991"][0].pop, "")}), while beyond 2 km it fell by about a sixth. Near the walls, the share of people living in places at least 90% one community rose from ${f(b.years["1971"][0].homog)} to ${f(b.years["1991"][0].homog)}. In 1971, two years after the first walls, people near them moved house more than anyone else (${f(b.years["1971"][0].moved_1yr)} in a year, against ${f(b.years["1971"][4].moved_1yr)} beyond 2 km); by 1981 and 1991 they moved the least: the areas emptied and then set.</p>
    <div class="hist-wrap"><table class="hist-table"><thead><tr><th>Distance from a wall</th>${Y.map((y) => `<th>${y}</th>`).join("")}</tr></thead><tbody>
      ${table("pop", "", "Residents")}
      ${table("homog", "%", "Living in places at least 90% Catholic or 90% Protestant")}
      ${table("cath_share", "%", "Catholic share (of Catholics and Protestants)")}
      ${table("male_unemp", "%", "Male unemployment")}
      ${table("moved_1yr", "%", "Moved home in the past year")}
    </tbody></table></div>
    <button type="button" class="compare-btn compare-maps-btn" data-layer-compare="ni" data-play="bw_cath_share">▶ Play the ward maps over time, 1971–2021</button>
    <p class="cite">How to read it: 1971–1991 use 100 m census squares, 2011 Small Areas (about 300 people) and 2021 Data Zones (about 450 people), each placed by its centre, so the "90% one community" share is measured on larger places from 2011 and is lower partly for that reason. Distance is to the walls on the map today; many were built after 1971. 1981 is understated in West Belfast (census boycott). Moving home in 1971–1991 counts moves within and into the district; 2021 also counts moves from outside Northern Ireland; the 2011 small-area tables do not include it. Squares withheld for confidentiality are left out (about 6% of residents). Only totals for each distance band are shown (UK Data Service End User Licence). In-text: (Shuttleworth and Lloyd, 2007; NISRA, 2013; 2023)</p>
  </details>`;
}
function belfast7101Html() {
  if (!belfastHistory || !belfastHistory.wards_2001) return "";
  const c = belfastHistory.city_2001;
  return `<details>
    <summary>Belfast by ward, 1971–2021 (after the walls)</summary>
    <p class="fiche-text">The same 51 wards (1993 boundaries, used for the 2001 and 2011 censuses) at each census, so areas can be compared through time. 1971, 1981 and 1991 are added up from 100 m census grid squares; 2001 and 2011 come from the census ward tables; 2021 is built from the 2021 data zones, each given to the ward that covers most of it (Cherryvalley, a small ward, gets none and is left blank). The peace walls multiplied from 1969 onwards. In bold: wards along the Falls–Shankill and North Belfast walls.</p>
    <label class="dep-toggle">Theme
      <select class="theme-select b7101-select">${Object.entries(B7101_THEMES).map(([k, t]) => `<option value="${k}">${t.label}</option>`).join("")}</select>
    </label>
    <button type="button" class="compare-btn compare-maps-btn" data-layer-compare="ni" data-play="bw_cath_share">▶ Play the ward maps over time, 1971–2021</button>
    <div class="hist-wrap"><table class="hist-table b7101-table">${belfast7101Table("cath_share")}</table></div>
    <p class="fiche-text">Segregation index, Catholics against Protestants (0 = evenly mixed, 1 = fully separate). Across wards: ${B7101_YEARS.map((y) => `${y}: ${c[y].dissimilarity_wards}`).join("; ")}. Across 100 m squares: ${["1971", "1981", "1991"].map((y) => `${y}: ${c[y].dissimilarity_100m}`).join("; ")} (no squares after 1991 in the dataset).</p>
    <p class="cite">How to read it: squares withheld for confidentiality are left out, so 1971–1991 figures cover about 94% of residents and population counts are slightly low. 1981 is the least reliable year: many people refused the census or the religion question (a boycott linked to the hunger strikes), especially in Catholic West Belfast, so 1981 population counts are understated there and more people left religion blank. Catholic shares leave out people who stated no religion, another religion or none, so they compare the two main communities. Moving home in 1971–1991 counts moves within and into the district (from age 1); 2001 also counts moves from outside the UK, so 2001 is higher partly by definition. Public renting is the Housing Executive only from 2001; 2001 and 2011 rooms include kitchens, so crowding is slightly lower by definition, and 2021 published rooms only in bands, so crowding is not shown for 2021. The 2011 ward tables do not include moves in the past year. Religion is the religion people belong to (not the one they were brought up in), as in earlier censuses. Unemployment for 2011 and 2021 counts men aged 16–74 and 16+ respectively, including full-time students looking for work. The censuses did not ask about income.</p>
    <p class="cite">In-text: (Shuttleworth and Lloyd, 2007; NISRA, 2004; 2013; 2023)</p>
    <ol class="refs">
      <li>Shuttleworth, I. and Lloyd, C.D. (2007) Linking Northern Ireland Census of Population Data, 1971-2001 [data collection]. UK Data Service. SN: 5672. doi:10.5255/UKDA-SN-5672-1. Used under the UK Data Service End User Licence; only ward totals and shares derived from it are shown here.</li>
      <li>Northern Ireland Statistics and Research Agency (2004) Census 2001 Key Statistics (KS01, KS07a, KS09b, KS17, KS18, KS19) and Migration table KS25, ward level. Available at: https://www.nisra.gov.uk/publications/2001-census-bulk-download-files (Accessed: 17 November 2026).</li>
      <li>Northern Ireland Statistics and Research Agency (2013) Census 2011 Key Statistics (KS101NI, KS211NI, KS402NI, KS405NI, KS602NI) and Quick Statistics (QS406NI), electoral wards. Available at: https://www.nisra.gov.uk/publications/2011-census-key-statistics-wards-and-small-areas-northern-ireland (Accessed: 19 November 2026).</li>
      <li>Northern Ireland Statistics and Research Agency (2023) Census 2021 Flexible Table Builder: religion, sex by economic activity, address one year ago, tenure and car or van availability, by Data Zone. Available at: https://build.nisra.gov.uk/ (Accessed: 19 November 2026).</li>
    </ol>
  </details>`;
}
function themePickerHtml(regions) {
  return regions.map((r) => `<label class="dep-toggle">${REGIONS[r].name}: show by area on the map
    <select class="theme-select" data-region="${r}">
      <option value="">None</option>
      ${Object.entries(THEMES).filter(([, th]) => th.region === r && !th.compareOnly).map(([k, th]) => `<option value="${k}"${activeThemes[r] === k ? " selected" : ""}>${th.label}</option>`).join("")}
    </select></label>`).join("") + `<button type="button" class="compare-btn" data-layer-compare="${regions[0]}">Compare neighbourhood maps side by side (2 to 4 maps)</button>`;
}

// Side-by-side maps: the same area shown two to four times, each with its own neighbourhood theme.
// The maps move together; hovering an area shows its value. Opened from the theme picker in a card.
const COMPARE_GROUPS = { ni: ["ni"], hw: ["hw"], us: ["us", "mx"], mx: ["us", "mx"], be: ["be"] };
const COMPARE_DEFAULTS = { be: ["be_unemp_2024", "be_childpov_2024", "bec_kiez_2025", "bec_assault_2025"], hw:["hwg_unemp_1971", "hwg_unemp_1981", "hwg_born_abroad_1971", "hwg_born_abroad_2011"], ni: ["community", "unemp", "income", "prof"], us: ["us_income", "mx_employed", "us_hisp", "mx_cath"] };
const THEME_REFS = { bep: () => [BERLIN_REFS.mss, BERLIN_REFS.lor, BERLIN_REFS.wall, BERLIN_REFS.ortsteile], bebzr: () => [BERLIN_REFS.crime, BERLIN_REFS.lor, BERLIN_REFS.wall, BERLIN_REFS.ortsteile], bwo: () => BELFAST_OLD_WARD_REFS, hwp: () => HADRIAN_PARISH_REFS, hwg: () => POPCHANGE_REFS, hw: () => HADRIAN_REFS, bw: () => BELFAST_WARD_REFS, sa: () => NISRA_SA_REFS, dz: () => NISRA_DZ_REFS, us: () => US_ACS_REFS, county: () => US_RELIGION_REFS, mxageb: () => [...MX_AGEB_REFS, ...MX_REFS] };
let layerCompare = null;
function themeValueText(th, v) {
  if (v == null) return "not available";
  if (th.field === "side_n") return v ? "north of the wall" : "south of the wall";
  if (th.unit === "category") return th.labels[v];
  if (th.unit === "£") return `£${Math.round(v).toLocaleString("en")}`;
  if (th.unit === "people") return `${Math.round(v).toLocaleString("en")} residents`;
  return th.field === "income" ? `$${Math.round(v).toLocaleString("en")}` : th.unit ? `${v} ${th.unit}` : `${v}%`;
}
function compareOptionsHtml(lc, key) {
  const opt = (k) => `<option value="${k}"${k === key ? " selected" : ""}>${COMPARE_GROUPS[lc.region].length > 1 ? `${REGIONS[THEMES[k].region].name} · ` : ""}${THEMES[k].label}</option>`;
  const plain = lc.keys.filter((k) => !THEMES[k].group);
  const groups = [...new Set(lc.keys.map((k) => THEMES[k].group).filter(Boolean))];
  return `<optgroup label="Latest figures (by small area)">${plain.map(opt).join("")}</optgroup>` +
    groups.map((g) => `<optgroup label="${g}">${lc.keys.filter((k) => THEMES[k].group === g).map(opt).join("")}</optgroup>`).join("");
}
function compareLegendHtml(th) {
  return `<div class="lc-legend">${themeLabels(th).map((l, i) => `<span><i style="background:${th.colors[i]}"></i>${l}</span>`).join("")}</div>`;
}
// Themes that form a time series (same indicator, several years), in year order: animated by the play button
function seriesKeys(series) {
  return Object.keys(THEMES).filter((k) => THEMES[k].series === series).sort((a, b) => themeYear(THEMES[a]) - themeYear(THEMES[b]));
}
function openLayerCompare(region, playSeries) {
  closeLayerCompare();
  const group = COMPARE_GROUPS[region];
  const keys = Object.keys(THEMES).filter((k) => group.includes(THEMES[k].region));
  const defaults = playSeries ? [seriesKeys(playSeries)[0]] : COMPARE_DEFAULTS[group[0]].filter((k) => keys.includes(k));
  const box = document.createElement("div");
  box.className = "layer-compare";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "Compare themes side by side");
  box.innerHTML = `<div class="lc-bar">
      <strong>Compare themes side by side</strong>
      <label>Maps <select class="lc-count">${[1, 2, 3, 4].map((n) => `<option${n === (playSeries ? 1 : 2) ? " selected" : ""}>${n}</option>`).join("")}</select></label>
      <span class="lc-hint">The maps move together. Hover or tap an area to read its value; the black lines are the walls. Layers with several years have a ▶ button: the colours fade from one census to the next, the year counts up, walls appear in the year they were built (walls with no known date are always shown), and walls already taken down show as dashed lines.</span>
      <button type="button" class="lc-close" aria-label="Close the side-by-side maps">×</button>
    </div>
    <div class="lc-grid"></div>
    <details class="lc-refs"><summary>References (Harvard)</summary><ol class="refs"></ol></details>`;
  document.body.appendChild(box);
  const centre = regionShown(group[0]) || (group[1] && regionShown(group[1])) ? { c: map.getCenter(), z: map.getZoom() } : null;
  // Walls in the area, drawn on every map for reference
  const area = REGIONS[group[0]].bounds;
  const walls = barriers.map((b) => b.feature).filter((f) => { try { return area.intersects(L.geoJSON(f).getBounds()); } catch { return false; } });
  layerCompare = { box, panels: [], region: group[0], keys, defaults, centre, walls, syncing: false };
  box.querySelector(".lc-close").addEventListener("click", closeLayerCompare);
  box.querySelector(".lc-count").addEventListener("change", (e) => setComparePanels(Number(e.target.value)));
  document.addEventListener("keydown", layerCompareKey);
  setComparePanels(playSeries ? 1 : 2);
  if (playSeries) togglePlay(layerCompare.panels[0]);
}
function layerCompareKey(e) {
  if (e.key === "Escape") closeLayerCompare();
}
function closeLayerCompare() {
  if (!layerCompare) return;
  layerCompare.panels.forEach((p) => { clearInterval(p.timer); p.map.remove(); });
  layerCompare.box.remove();
  document.removeEventListener("keydown", layerCompareKey);
  layerCompare = null;
}
function setComparePanels(n) {
  const lc = layerCompare;
  const grid = lc.box.querySelector(".lc-grid");
  const view = lc.panels.length ? { c: lc.panels[0].map.getCenter(), z: lc.panels[0].map.getZoom() } : lc.centre;
  const kept = lc.panels.map((p) => p.key);
  lc.panels.forEach((p) => { clearInterval(p.timer); p.map.remove(); });
  lc.panels = [];
  grid.innerHTML = "";
  grid.className = `lc-grid lc-${n}`;
  const used = [...kept];
  for (let i = 0; i < n; i++) {
    const key = kept[i] || lc.defaults.find((k) => !used.includes(k)) || lc.keys.find((k) => !used.includes(k)) || lc.keys[0];
    used.push(key);
    const cell = document.createElement("div");
    cell.className = "lc-panel";
    cell.innerHTML = `<div class="lc-head">
        <select class="lc-theme" aria-label="Theme for map ${i + 1}">${compareOptionsHtml(lc, key)}</select>
        <div class="lc-key"></div>
      </div>
      <div class="lc-map"></div>`;
    grid.appendChild(cell);
    const m = L.map(cell.querySelector(".lc-map"), { zoomControl: i === 0, attributionControl: i === n - 1, minZoom: 6 });
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}", { maxZoom: 16, attribution: "Tiles &copy; Esri" }).addTo(m);
    m.createPane("lcLabels");
    m.getPane("lcLabels").style.zIndex = 450;
    m.getPane("lcLabels").style.pointerEvents = "none";
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}", { maxZoom: 16, pane: "lcLabels" }).addTo(m);
    // Canvas: the fading playback recolours every area many times a second, which SVG cannot keep up with
    const panel = { map: m, key, cell, theme: L.layerGroup().addTo(m), renderer: L.canvas({ padding: 0.3 }) };
    m.createPane("lcWalls");
    m.getPane("lcWalls").style.zIndex = 440;
    m.getPane("lcWalls").style.pointerEvents = "none";
    panel.walls = L.geoJSON(lc.walls, { pane: "lcWalls", style: { color: "#111", weight: 3, opacity: 0.95 }, pointToLayer: (f, ll) => L.circleMarker(ll, { pane: "lcWalls", radius: 3, color: "#111", fillOpacity: 1 }), interactive: false }).addTo(m);
    if (view) m.setView(view.c, view.z);
    else m.fitBounds(REGIONS[lc.region].home);
    // Moving one map moves the others
    m.on("move", () => {
      if (lc.syncing) return;
      lc.syncing = true;
      lc.panels.forEach((p) => { if (p.map !== m) p.map.setView(m.getCenter(), m.getZoom(), { animate: false }); });
      lc.syncing = false;
    });
    cell.querySelector(".lc-theme").addEventListener("change", (e) => { stopPlay(panel); drawComparePanel(panel, e.target.value); });
    lc.panels.push(panel);
    drawComparePanel(panel, key);
  }
  setTimeout(() => lc.panels.forEach((p) => p.map.invalidateSize()), 0);
}
// Play over time: a continuous clock runs from the first census to the last. Between two censuses each area's colour
// fades from one census's class to the next (a visual blend, not an estimate), the year counter runs year by year,
// walls appear in the year they were built (walls with no known date are always shown), and walls already taken down show as dashed lines.
const yearNum = (y) => { const m = String(y).match(/\d{4}/g); return m ? Number(m[m.length - 1]) : null; };
const themeYear = (th) => (th.yearN != null ? th.yearN : yearNum(th.year));
const PLAY_MS_PER_GAP = 2600, PLAY_HOLD_MS = 700, PLAY_TICK = 50;
function mixHex(a, b, f) {
  const ok = (c) => /^#[0-9a-f]{6}$/i.test(c || "");
  if (!ok(a) || !ok(b)) return f < 0.5 ? a : b;
  const c = (h, i) => parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16);
  return `#${[0, 1, 2].map((i) => Math.round(c(a, i) + (c(b, i) - c(a, i)) * f).toString(16).padStart(2, "0")).join("")}`;
}
function setPanelWalls(panel, year) {
  if (!panel.walls) return;
  panel.walls.eachLayer((l) => {
    const p = l.feature.properties;
    const built = year == null || p.built == null || p.built <= year, gone = year != null && p.removed && p.removed <= year;
    // A wall already taken down stays visible as a faint dashed line, so the former line can be read on later maps
    if (built && gone) l.setStyle({ opacity: 0.55, fillOpacity: 0, dashArray: "4 4" });
    else l.setStyle({ opacity: built ? 0.95 : 0, fillOpacity: built ? 1 : 0, dashArray: null });
  });
}
function stopPlay(panel) {
  cancelAnimationFrame(panel.timer);
  panel.timer = null;
  const b = panel.cell.querySelector(".lc-play-btn");
  if (b) { b.textContent = "▶"; b.setAttribute("aria-label", "Play over time"); }
}
// Show a panel at a point in time t, counted in census gaps (0 = first census, 1 = second, 1.5 = halfway between them)
function setPanelTime(panel, series, t) {
  const keys = seriesKeys(series);
  const i = Math.min(Math.floor(t), keys.length - 1), f = Math.min(1, Math.max(0, t - i));
  const kA = keys[i], kB = keys[Math.min(i + 1, keys.length - 1)];
  if (panel.key !== kA) drawComparePanel(panel, kA, true);
  const thA = THEMES[kA], thB = THEMES[kB];
  const yA = themeYear(thA), yB = themeYear(thB);
  const year = Math.round(yA + (yB - yA) * f);
  recolourPanel(panel, kA, kB, f);
  const badge = panel.badge && panel.badge.getContainer();
  const kA_ = thA.kind || "census", kB_ = thB.kind || "census";
  const plural = { census: "censuses", survey: "surveys", estimate: "estimates", "police figures": "police figures" };
  const between = kA_ === kB_ ? `between the ${thA.year} and ${thB.year} ${plural[kA_]}` : `between the ${thA.year} ${kA_} and the ${thB.year} ${kB_}`;
  if (badge) badge.innerHTML = f > 0 && f < 1 ? `${year}<small>${between}</small>` : f >= 1 ? `${thB.year}<small>${kB_}</small>` : `${thA.year}<small>${kA_}</small>`;
  if (panel.wallYear !== year) { panel.wallYear = year; setPanelWalls(panel, year); }
  const slider = panel.cell.querySelector(".lc-slider");
  if (slider) slider.value = t;
}
// Fade between two censuses: each area's two colours are worked out once per gap, then only blended, and the canvas is
// redrawn once (restyling every area through Leaflet is too slow for thousands of areas)
function recolourPanel(panel, kA, kB, f) {
  if (!panel.geo) return;
  const thA = THEMES[kA], thB = THEMES[kB];
  if (!panel.mix || panel.mix.geo !== panel.geo || panel.mix.key !== `${kA}|${kB}`) {
    const rows = [];
    panel.geo.eachLayer((l) => { const p = l.feature.properties; rows.push([l, themeColor(thA, p[thA.field]), themeColor(thB, p[thB.field])]); });
    panel.mix = { geo: panel.geo, key: `${kA}|${kB}`, rows, step: null };
  }
  const step = kA === kB ? 0 : Math.round(f * 24) / 24;
  if (panel.mix.step === step) return;
  panel.mix.step = step;
  panel.mix.rows.forEach(([l, a, b]) => { l.options.fillColor = step > 0 ? mixHex(a, b, step) : a; });
  if (panel.renderer && panel.renderer._map) panel.renderer._redraw();
}
function togglePlay(panel) {
  if (panel.timer) { stopPlay(panel); return; }
  const series = THEMES[panel.key].series;
  const keys = seriesKeys(series);
  if (keys.length < 2) return;
  let t = keys.indexOf(panel.key);
  if (t >= keys.length - 1) t = 0;
  let hold = PLAY_HOLD_MS;
  setPanelTime(panel, series, t);
  // Driven by the screen refresh and the clock: on a slow machine frames are dropped, not queued up
  let last = performance.now();
  const step = (now) => {
    if (!panel.timer) return;
    const dt = Math.min(now - last, 400);
    last = now;
    if (hold > 0) hold -= dt;
    else {
      const next = Math.min(keys.length - 1, t + dt / PLAY_MS_PER_GAP);
      if (Math.floor(next) > Math.floor(t) || next === keys.length - 1) { t = Math.floor(next); hold = PLAY_HOLD_MS; } else t = next;
      setPanelTime(panel, series, t);
      if (t >= keys.length - 1) { stopPlay(panel); return; }
    }
    panel.timer = requestAnimationFrame(step);
  };
  panel.timer = requestAnimationFrame(step);
  const b = panel.cell.querySelector(".lc-play-btn");
  if (b) { b.textContent = "❚❚"; b.setAttribute("aria-label", "Pause"); }
}
function playControlsHtml(th) {
  const keys = th.series ? seriesKeys(th.series) : [];
  if (keys.length < 2) return "";
  const i = keys.indexOf(Object.keys(THEMES).find((k) => THEMES[k] === th));
  return `<div class="lc-play"><button type="button" class="lc-play-btn" aria-label="Play over time">▶</button>
    <input type="range" class="lc-slider" min="0" max="${keys.length - 1}" step="0.01" value="${i}" aria-label="Year">
    <span class="lc-years">${keys.map((k, j) => `<span${j === i ? ' class="on"' : ""}>${THEMES[k].year}</span>`).join("")}</span></div>`;
}
function drawComparePanel(panel, key, fromPlay) {
  const th = THEMES[key];
  const prev = panel.key && THEMES[panel.key];
  panel.key = key;
  const sel = panel.cell.querySelector(".lc-theme");
  if (sel && sel.value !== key) sel.value = key;
  const keyBox = panel.cell.querySelector(".lc-key");
  keyBox.innerHTML = `${playControlsHtml(th)}${compareLegendHtml(th)}<p class="lc-note">${th.note}${th.source ? ` (${th.source})` : ""}</p>`;
  const playBtn = keyBox.querySelector(".lc-play-btn");
  if (playBtn) {
    if (panel.timer) { playBtn.textContent = "❚❚"; playBtn.setAttribute("aria-label", "Pause"); }
    playBtn.addEventListener("click", () => togglePlay(panel));
    keyBox.querySelector(".lc-slider").addEventListener("input", (e) => { stopPlay(panel); setPanelTime(panel, th.series, Number(e.target.value)); });
  }
  // Year shown large on the map while a series is on screen
  if (!panel.badge) {
    panel.badge = L.control({ position: "topright" });
    panel.badge.onAdd = () => L.DomUtil.create("div", "lc-yearbadge");
    panel.badge.addTo(panel.map);
  }
  if (!fromPlay) panel.badge.getContainer().innerHTML = th.series ? `${th.year}<small>${th.kind || "census"}</small>` : "";
  panel.badge.getContainer().hidden = !th.series;
  if (!fromPlay) setPanelWalls(panel, th.series ? themeYear(th) : null);
  // Same areas as before (another year of the same data): recolour in place instead of redrawing
  if (prev && prev.src === th.src && th.src !== "mxageb" && panel.geo) {
    recolourPanel(panel, key, key, 0);
    compareRefs(panel);
    return;
  }
  panel.theme.clearLayers();
  panel.geo = null;
  const draw = (src, opacity) => loadThemeData(src).then((fc) => {
    if (panel.key !== key) return;
    const geo = L.geoJSON(fc, {
      renderer: panel.renderer,
      style: (f) => ({ fillColor: themeColor(th, f.properties[th.field]), fillOpacity: opacity, color: "#ffffff", weight: 0.4, opacity: 0.7 }),
      onEachFeature: (f, lyr) => lyr.bindTooltip(() => compareTip(THEMES[panel.key], f.properties), { sticky: true }),
    }).addTo(panel.theme);
    if (src === th.src) panel.geo = geo;
  });
  if (th.src === "mxageb") draw("mx", 0.4).then(() => draw("mxageb", 0.75));
  else draw(th.src, 0.65);
  compareRefs(panel);
}
function compareTip(th, p) {
  const name = p.name || (p.area ? String(p.area).replace(/_/g, " ") : "") || p.mun || "";
  return `${name ? `<strong>${name}</strong><br>` : ""}${th.label}: ${themeValueText(th, p[th.field])}`;
}
function compareRefs(panel) {
  // References for the themes on screen
  const lc = layerCompare;
  const refs = [...new Set(lc.panels.concat(lc.panels.includes(panel) ? [] : [panel]).flatMap((p) => [...THEME_REFS[THEMES[p.key].src](), ...(THEMES[p.key].unit === "per 1,000" && THEMES[p.key].src === "dz" ? POLICE_REFS : [])]))];
  lc.box.querySelector(".lc-refs ol").innerHTML = refs.map((r) => `<li>${r}</li>`).join("");
}
// Which themed region a city belongs to (US themes only cover the US side of the border)
function cityRegion(meta) {
  if (REGIONS.hw.bounds.contains([meta.lat, meta.lon]) && /United Kingdom/.test(meta.country || "")) return "hw";
  if (REGIONS.ni.bounds.contains([meta.lat, meta.lon]) && /United Kingdom|Ireland/.test(meta.country || "")) return "ni";
  if (REGIONS.us.bounds.contains([meta.lat, meta.lon]) && /United States/.test(meta.country || "")) return "us";
  if (REGIONS.mx.bounds.contains([meta.lat, meta.lon]) && /Mexico/.test(meta.country || "")) return "mx";
  return null;
}
const wallRegion = (p) => (/^Hadrian's Wall$/.test(p.name || "") ? ["hw"] : /^Berlin Wall/.test(p.name || "") ? ["be"] : /Northern Ireland/.test(p.countries || "") ? ["ni"] : /United States/.test(p.countries || "") && /Mexico/.test(p.countries || "") ? ["us", "mx"] : null);

// A prominent "play over time" button near the top of the cards whose census maps cover several years
const PLAY_BUTTONS = {
  hw: ["hw", "hwg_pop", "Play the census maps over time, 1971–2011"],
  hwp: ["hw", "hwp_cross", "Play the parish maps over time, 1851–1921"],
  belfast: ["ni", "bw_cath_share", "Play Belfast's census maps over time, 1971–2021"],
  us: ["us", "us_hisp", "Play the census tract maps over time, 1990–2024"],
  be: ["be", "bec_kiez", "Play the Berlin crime maps over time, 2016–2025"],
};
function playButtonHtml(key) {
  const b = PLAY_BUTTONS[key];
  if (!b || !Object.values(THEMES).some((t) => t.series === b[1])) return "";
  return `<button type="button" class="compare-btn play-time-btn" data-layer-compare="${b[0]}" data-play="${b[1]}">▶ ${b[2]}</button>`;
}
function popupHtml(p) {
  // Summary first; detail sections open with an arrow (native <details>)
  const or = (v, fallback = "Not documented") => (v ? v : fallback);
  const period = p.status
    ? (p.built == null ? p.status : `Started ${formatYear(p.built)} · ${p.status}`)
    : p.built == null
      ? "Date unknown"
      : `${formatYear(p.built)} – ${p.removed ? formatYear(p.removed) : "present"}`;
  const length = p.length_km ? `About ${p.length_km} km` : "Length not given";
  const row = (label, value) => `<dt>${label}</dt><dd>${value}</dd>`;
  const section = (title, rows, open = false) => `<details${open ? " open" : ""}>
      <summary>${title}</summary>
      <dl>${rows}</dl>
    </details>`;
  // A section with one item shows the text alone, without repeating the section title as a label
  const single = (title, text) => `<details>
      <summary>${title}</summary>
      <p class="fiche-text">${text}</p>
    </details>`;
  // Repeated values are shown once: same countries in "separates", same body as initiator and owner
  const same = (a, b) => {
    const n = (s) => String(s || "").toLowerCase().replace(/[–—-]/g, "/").replace(/[^a-z/]/g, "");
    return n(a) && (n(a) === n(b) || n(b).includes(n(a)));
  };
  const showSeparates = p.separates && p.separates !== "Not documented" && !same(p.separates, p.countries);
  const showOwner = p.owner && !same(p.owner, p.initiated_by);
  // Ballif & Rosière's category is shown apart from the physical type, and their article is then cited
  const cat = CATEGORY_LABELS[p.typology] || (p.typology ? p.typology : "");
  const sources = [...new Set([...(p.sources || []), ...(cat ? [BALLIF_ROSIERE] : [])])];
  const citeExtra = cat ? "(Ballif and Rosière, 2009)" : "";
  const refs = sources.length
    ? `<ol class="refs">${sources.map((r) => `<li>${r}</li>`).join("")}</ol>`
    : "Not documented";
  const citeParts = [...new Set([...(p.cite ? p.cite.split(/;\s*/) : []), citeExtra].map((s) => s.trim()).filter(Boolean))];
  const cite = citeParts.length ? `<p class="cite">In-text: ${citeParts.join("; ")}</p>` : "";
  const construction = [p.construction ? or(p.construction) : "", p.phases ? `Phases: ${p.phases}` : "", p.geometry_quality ? `Line on the map: ${p.geometry_quality}.` : ""]
    .filter(Boolean);
  return `<div class="fiche">
    <div class="fiche-title">${p.name}</div>
    ${wallRegion(p) ? `<button type="button" class="compare-btn compare-maps-btn" data-layer-compare="${wallRegion(p)[0]}">Compare neighbourhood maps side by side</button>` : ""}
    ${p.name === "Hadrian's Wall" ? playButtonHtml("hwp") : ""}
    ${playButtonHtml(p.name === "Hadrian's Wall" ? "hw" : /Northern Ireland \(Belfast|within Belfast/.test(p.countries || "") ? "belfast" : wallRegion(p) && wallRegion(p)[0] === "us" ? "us" : "")}
    <dl class="summary">
      ${row("Location", `${or(p.countries)}${showSeparates ? ` · separates ${p.separates}` : ""}`)}
      ${row("Type", or(TYPE_LABELS[p.type] || p.type))}
      ${cat ? row("Category", cat) : ""}
      ${row("Length", `${length}`)}
      ${row(p.status ? "Status" : "Years", period)}
      ${p.planned_start ? row("Planned start", p.planned_start) : ""}
      ${p.planned_purpose ? row("Stated purpose", or(p.purpose)) : ""}
      ${row(showOwner ? "Initiator and owner" : "Initiator", `${or(p.initiated_by)}${showOwner ? ` · owner: ${p.owner}` : ""}`)}
      ${row(p.planned_budget ? "Provisional budget" : "Cost", or(p.cost, "Unknown"))}
    </dl>
    ${section("Funding and budget", `${row("Funded by", or(p.funded_by))}${row("Maintenance and annual budget", or(p.maintenance_cost, "Unknown"))}`)}
    ${section("Security equipment and gates", `${row("Additional equipment", or(p.security_technology))}${row("Gates and crossing points", or(p.gates))}`)}
    ${single("Construction", construction.length ? construction.join("<br>") : "Not documented")}
    ${section("Purpose and status", `${row("Stated purpose", or(p.purpose))}${row("Status", `${p.status ? `${p.status}. ` : ""}${or(p.term_note, "No term or removal recorded")}`)}`)}
    ${wallRegion(p) ? single("Income, employment and population by neighbourhood", themePickerHtml(wallRegion(p))) : ""}
    ${wallRegion(p) && wallRegion(p).includes("us") && window.borderTimelineHtml ? single("Border over time", window.borderTimelineHtml()) : ""}
    ${wallRegion(p) && wallRegion(p).includes("us") ? usMexMigrationHtml() + oecdRegionsHtml("us") : ""}
    ${/Northern Ireland \(Belfast|within Belfast/.test(p.countries || "") ? belfastHistoryHtml() + belfast7101Html() + belfastBandsHtml() : ""}
    ${wallRegion(p) && wallRegion(p)[0] === "ni" ? niJobsHtml(/Belfast/.test(p.countries || "")) : ""}
    ${p.name === "Hadrian's Wall" ? hadrianSidesHtml() + hadrianGridHtml() + hadrianBirthHtml() + oecdRegionsHtml("hadrian") : ""}
    ${/Evros|Meriç/.test(p.name || "") ? evrosAsylumHtml() + oecdRegionsHtml("evros") : ""}
    ${p.name === "Berlin Wall" ? berlinSidesHtml() : ""}
    ${/^Calais port/.test(p.name || "") ? channelHtml() : ""}
    ${p.effectiveness ? single("Does it work? Stated aims and evidence", p.effectiveness) : ""}
    ${/Gaza/.test(p.countries || "") ? `<button type="button" class="compare-btn compare-maps-btn" data-show-crossings>Show the Gaza crossing points on the map</button>` : ""}
    ${p.note ? single("Notes", p.note) : ""}
    <details class="refs-box">
      <summary>References (Harvard)</summary>
      ${cite}
      ${refs}
    </details>
  </div>`;
}

function update() {
  const year = Number(yearInput.value);
  if (typeof refreshSettlements === "function") refreshSettlements();
  const query = searchInput.value.trim().toLowerCase();
  yearLabel.textContent = year;

  let count = 0;
  let km = 0;
  for (const b of barriers) {
    const p = b.feature.properties;
    // The border timeline draws the US–Mexico fence itself, year by year
    const hidden = window.timelineHidesUSMexico && /United States/.test(p.countries || "") && /Mexico/.test(p.countries || "");
    const standing = isStanding(p, year);
    const matches = !query || `${p.name} ${p.countries}`.toLowerCase().includes(query);

    if (standing && matches && !hidden) {
      barriersLayer.addLayer(b.layer);
      // Highlight barriers built in the selected year
      b.layer.setStyle({ weight: p.built === year ? 8 : 4 });
    } else {
      barriersLayer.removeLayer(b.layer);
    }
    // Unfinished walls are on the map and in the list, but not in the totals
    if (standing && p.built != null && !p.status) {
      count += 1;
      km += p.length_km || 0;
    }
    b.listItem.style.display = matches ? "" : "none";
    b.listItem.classList.toggle("hidden-by-year", !standing);
  }
  statCount.textContent = count;
  statKm.textContent = Math.round(km).toLocaleString("en");
}

fetch("data/barriers.geojson")
  .then((r) => r.json())
  .then((data) => {
    // Undated barriers go to the end of the list
    const yearKey = (f) => (f.properties.built == null ? Infinity : f.properties.built);
    const features = data.features.sort((a, b) => (yearKey(a) < yearKey(b) ? -1 : yearKey(a) > yearKey(b) ? 1 : 0));
    for (const feature of features) {
      const p = feature.properties;
      // Area-only barriers (no surveyed line) are a dot at their centre; surveyed ones are a line
      const areaOnly = /^(approximate|placeholder)/.test(p.geometry_quality || "");
      const cls = p.historical ? "historical" : constructionClass(p);
      const color = CONSTRUCTION_COLORS[cls];
      const casingColor = CASING_COLORS[cls];
      const cased = Boolean(casingColor);
      let layer;
      if (areaOnly) {
        const dot = p.status ? { radius: 8, color, weight: 2.5, fillColor: "#fff", fillOpacity: 1 } : dotStyle(color, 8);
        if (cased && !p.status) dot.color = color;
        const centre = L.geoJSON(feature).getBounds().getCenter();
        const parts = [L.circleMarker(centre, dot)];
        if (cased) parts.unshift(asCasing(L.circleMarker(centre, { radius: dot.radius, color: casingColor, weight: dot.weight + CASING_EXTRA, fill: false })));
        layer = L.featureGroup(parts);
      } else {
        const coords = feature.geometry.coordinates;
        if (feature.geometry.type === "MultiLineString" && coords.length > 1) {
          // Many pieces: keep each one, and show them by length as you zoom
          layer = L.featureGroup();
          layer.style = { color, weight: 4, dashArray: p.status ? dottedDash(cased) : null };
          layer.cased = cased;
          layer.casingColor = casingColor;
          layer.pieces = coords.map((c) => {
            const latlngs = c.map(([lon, lat]) => [lat, lon]);
            let km = 0;
            for (let i = 1; i < latlngs.length; i++) km += map.distance(latlngs[i - 1], latlngs[i]) / 1000;
            return { km, latlngs };
          });
          layer.connectors = connectorsFor(layer.pieces);
          refreshPieces(layer);
        } else {
          // A surveyed barrier is drawn as its line only; no extra dot
          // Planned or under-construction sections are dotted
          const style = { color, weight: 4, dashArray: p.status ? dottedDash(cased) : null };
          // Created first so it draws underneath: Leaflet orders a group's layers by creation
          const parts = cased ? [asCasing(L.geoJSON(feature, { style: { ...style, color: casingColor, weight: style.weight + CASING_EXTRA } }))] : [];
          parts.push(L.geoJSON(feature, { style }));
          layer = L.featureGroup(parts);
        }
      }
      layer.on("click", (e) => {
        L.DomEvent.stopPropagation(e);
        showInfoCard(popupHtml(p));
      });

      const listItem = document.createElement("li");
      const when = p.status ? (p.built != null ? `${formatYear(p.built)} · ${p.status}` : p.status) : p.built == null ? "date unknown" : formatYear(p.built);
      const plannedLines = p.planned_start ? `<small>Start: ${p.planned_start}</small><small>Budget: ${p.planned_budget}</small><small>Purpose: ${p.planned_purpose}</small>` : "";
      listItem.innerHTML = `${p.name}<small>${p.countries}${p.planned_start ? "" : ` · ${when}`}</small>${plannedLines}`;
      listItem.addEventListener("click", () => {
        if (!isStanding(p, Number(yearInput.value))) {
          yearInput.value = p.built != null ? p.built : yearInput.max;
          update();
        }
        // Card first: on phones it shrinks the map, and the fit is then made in the smaller map
        showInfoCard(popupHtml(p));
        map.fitBounds(layer.getBounds(), { maxZoom: 10, padding: [40, 40] });
        document.body.classList.remove("panel-open");
      });
      const ongoing = /^Under construction/.test(p.status || "");
      (p.abandoned ? droppedList : p.status && !ongoing ? plannedList : list).appendChild(listItem);

      barriers.push({ feature, layer, listItem });
    }
    update();
  });

// Timeline animation
let timer = null;
playButton.addEventListener("click", () => {
  if (timer) {
    clearInterval(timer);
    timer = null;
    playButton.textContent = "▶ Play";
    return;
  }
  if (Number(yearInput.value) >= Number(yearInput.max)) yearInput.value = yearInput.min;
  playButton.textContent = "❚❚ Pause";
  timer = setInterval(() => {
    const next = Number(yearInput.value) + 1;
    if (next > Number(yearInput.max)) {
      playButton.click();
      return;
    }
    yearInput.value = next;
    update();
  }, 250);
});

yearInput.addEventListener("input", update);
searchInput.addEventListener("input", update);

// Undo: back to the present year, no search, the whole world in view
document.getElementById("reset").addEventListener("click", () => {
  if (timer) playButton.click();
  yearInput.value = yearInput.max;
  searchInput.value = "";
  closeInfoCard();
  map.setView([30, 20], 3);
  update();
});

// Light and dark mode: starts from the system setting, then remembers the user's choice
const themeToggle = document.getElementById("theme-toggle");
function applyTheme(mode) {
  document.documentElement.dataset.theme = mode;
  // Night-time map: the land layer is recoloured here; terrain and satellite tiles are darkened in style.css
  applyLandStyle();
  themeToggle.setAttribute("aria-checked", String(mode === "dark"));
  themeToggle.querySelector(".thumb").textContent = mode === "dark" ? "☾" : "☀︎";
}
let savedTheme = null;
try {
  savedTheme = localStorage.getItem("theme");
} catch (e) {
  // Storage can be blocked; the system setting still applies
}
applyTheme(savedTheme || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
themeToggle.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(next);
  try {
    localStorage.setItem("theme", next);
  } catch (e) {
    // Choice applies for this visit only
  }
});
