import React, { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import {
  Plus,
  Trash2,
  Edit3,
  Download,
  FileSpreadsheet,
  Image as ImageIcon,
  Layers,
  GitBranch,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Move,
  Check,
  X,
  Upload,
  Target,
  Thermometer,
  Droplets,
  Sparkles,
  AlertCircle,
} from 'lucide-react';

// ============================================================================
// ASHRAE SI METRIC PSYCHROMETRIC ENGINE (101.325 kPa Sea Level)
// ============================================================================
const P_ATM = 101.325; // kPa
const T_MIN = -10;
const T_MAX = 55;
const W_MIN = 0.0;
const W_MAX = 0.033;

// Saturation vapor pressure p_ws in kPa (ASHRAE Fundamentals SI)
// Uses ice equations for T < 0°C, liquid water for T >= 0°C
function satVaporPressure(tC) {
  const T = tC + 273.15;
  let lnP;
  if (tC < 0) {
    lnP =
      -5.6745359e3 / T +
      6.3925247 -
      9.677843e-3 * T +
      6.2215701e-7 * T * T +
      2.0747825e-9 * T * T * T -
      9.484024e-13 * T * T * T * T +
      4.1635019 * Math.log(T);
  } else {
    lnP =
      -5.8002206e3 / T +
      1.3914993 -
      4.8640239e-2 * T +
      4.1764768e-5 * T * T -
      1.4452093e-8 * T * T * T +
      6.5459673 * Math.log(T);
  }
  return Math.exp(lnP) / 1000.0; // Pa -> kPa
}

function humidityRatioFromPv(pv) {
  if (pv <= 0) return 0;
  if (pv >= P_ATM * 0.99) return 1.0;
  return (0.621945 * pv) / (P_ATM - pv);
}

function satHumidityRatio(tC) {
  return humidityRatioFromPv(satVaporPressure(tC));
}

function vaporPressureFromW(W) {
  if (W <= 0) return 0;
  return (W * P_ATM) / (0.621945 + W);
}

function enthalpyFromTW(tC, W) {
  return 1.006 * tC + W * (2501.0 + 1.86 * tC);
}

function specificVolumeFromTW(tC, W) {
  return (0.287042 * (tC + 273.15) * (1.0 + 1.607858 * W)) / P_ATM;
}

function wFromTAndV(tC, v) {
  const factor = (v * P_ATM) / (0.287042 * (tC + 273.15));
  return (factor - 1.0) / 1.607858;
}

function wFromTAndH(tC, h) {
  return (h - 1.006 * tC) / (2501.0 + 1.86 * tC);
}

function wFromTAndTwb(tC, twb) {
  const wsWb = satHumidityRatio(twb);
  if (twb >= 0) {
    return (
      ((2501.0 - 2.326 * twb) * wsWb - 1.006 * (tC - twb)) /
      (2501.0 + 1.86 * tC - 4.186 * twb)
    );
  }
  return (
    ((2830.0 - 0.24 * twb) * wsWb - 1.006 * (tC - twb)) /
    (2830.0 + 1.86 * tC - 2.1 * twb)
  );
}

function dewPointFromW(W) {
  if (W <= 1e-7) return -60.0;
  const pvTarget = vaporPressureFromW(W);
  let lo = -60.0;
  let hi = 70.0;
  for (let i = 0; i < 42; i++) {
    const mid = 0.5 * (lo + hi);
    if (satVaporPressure(mid) < pvTarget) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

function wetBulbFromTW(tC, W) {
  const ws = satHumidityRatio(tC);
  if (W >= ws - 1e-7) return tC;
  const tdp = dewPointFromW(W);
  let lo = Math.max(-50.0, tdp - 1.0);
  let hi = tC;
  for (let i = 0; i < 42; i++) {
    const mid = 0.5 * (lo + hi);
    const wCalc = wFromTAndTwb(tC, mid);
    if (wCalc < W) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

function computeStateFromTW(tDb, W) {
  if (!Number.isFinite(tDb) || !Number.isFinite(W)) return null;
  const ws = satHumidityRatio(tDb);
  const clampedW = Math.max(0, Math.min(W, ws));
  const pv = vaporPressureFromW(clampedW);
  const pws = satVaporPressure(tDb);
  const rh = Math.max(0, Math.min(100, (pv / pws) * 100));
  const tdp = dewPointFromW(clampedW);
  const twb = wetBulbFromTW(tDb, clampedW);
  const h = enthalpyFromTW(tDb, clampedW);
  const v = specificVolumeFromTW(tDb, clampedW);
  return {
    tDb,
    W: clampedW,
    rh,
    twb,
    tdp,
    h,
    v,
  };
}

function computeStateFromInputs(mode, tDb, val2) {
  if (!Number.isFinite(tDb) || !Number.isFinite(val2)) {
    return { error: 'Enter valid numeric values.' };
  }
  if (tDb < T_MIN || tDb > T_MAX) {
    return { error: `Dry bulb must be between ${T_MIN}°C and ${T_MAX}°C.` };
  }
  const ws = satHumidityRatio(tDb);
  let W = 0;

  if (mode === 'rh') {
    if (val2 < 0 || val2 > 100) {
      return { error: 'Relative humidity must be between 0% and 100%.' };
    }
    const pv = (val2 / 100) * satVaporPressure(tDb);
    W = humidityRatioFromPv(pv);
  } else if (mode === 'twb') {
    if (val2 > tDb + 0.001) {
      return { error: 'Wet bulb temperature cannot exceed dry bulb temperature.' };
    }
    W = wFromTAndTwb(tDb, val2);
    if (W < -1e-5) {
      return { error: 'Wet bulb is too low for this dry bulb (below 0% RH).' };
    }
    W = Math.max(0, W);
  } else if (mode === 'w') {
    if (val2 < 0 || val2 > W_MAX) {
      return { error: `Moisture content must be between 0 and ${W_MAX} kg/kg.` };
    }
    if (val2 > ws + 1e-5) {
      return {
        error: `Moisture content exceeds saturation (${ws.toFixed(4)} kg/kg at ${tDb.toFixed(1)}°C).`,
      };
    }
    W = Math.min(val2, ws);
  } else if (mode === 'tdp') {
    if (val2 > tDb + 0.001) {
      return { error: 'Dew point temperature cannot exceed dry bulb temperature.' };
    }
    W = satHumidityRatio(val2);
  } else if (mode === 'h') {
    W = wFromTAndH(tDb, val2);
    if (W < -1e-5) {
      return { error: 'Enthalpy is below the dry air limit (0% RH) for this temperature.' };
    }
    if (W > ws + 1e-5) {
      const hSat = enthalpyFromTW(tDb, ws);
      return {
        error: `Enthalpy exceeds saturation (${hSat.toFixed(1)} kJ/kg at ${tDb.toFixed(1)}°C).`,
      };
    }
    W = Math.max(0, Math.min(W, ws));
  }

  if (W > W_MAX + 1e-5) {
    return {
      error: `Resulting moisture content (${W.toFixed(4)} kg/kg) exceeds chart top (${W_MAX} kg/kg).`,
    };
  }
  return { state: computeStateFromTW(tDb, Math.min(W, W_MAX)) };
}

function solveSatTForEnthalpy(hTarget) {
  let lo = -20;
  let hi = 55;
  for (let i = 0; i < 40; i++) {
    const mid = 0.5 * (lo + hi);
    const hMid = enthalpyFromTW(mid, satHumidityRatio(mid));
    if (hMid < hTarget) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

function solveSatTForW(wTarget) {
  let lo = -20;
  let hi = 55;
  for (let i = 0; i < 40; i++) {
    const mid = 0.5 * (lo + hi);
    if (satHumidityRatio(mid) < wTarget) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

// ============================================================================
// CHART GEOMETRY & CONSTANTS
// ============================================================================
const VB_W = 1220;
const VB_H = 820;
const MARGIN = { top: 82, right: 128, bottom: 72, left: 90 };
const PLOT_W = VB_W - MARGIN.left - MARGIN.right;
const PLOT_H = VB_H - MARGIN.top - MARGIN.bottom;

const tToX = (t) => MARGIN.left + ((t - T_MIN) / (T_MAX - T_MIN)) * PLOT_W;
const wToY = (w) => MARGIN.top + PLOT_H - ((w - W_MIN) / (W_MAX - W_MIN)) * PLOT_H;
const xToT = (x) => T_MIN + ((x - MARGIN.left) / PLOT_W) * (T_MAX - T_MIN);
const yToW = (y) => W_MIN + ((MARGIN.top + PLOT_H - y) / PLOT_H) * (W_MAX - W_MIN);

const POINT_COLORS = [
  '#dc2626', // red
  '#2563eb', // blue
  '#059669', // emerald
  '#7c3aed', // violet
  '#d97706', // amber
  '#0891b2', // cyan
  '#db2777', // pink
  '#4f46e5', // indigo
];

const INITIAL_POINTS = [
  { id: 'pt-1', name: 'Outdoor Air (OA)', color: '#dc2626', ...computeStateFromTW(36, 0.015) },
  { id: 'pt-2', name: 'Return Air (RA)', color: '#2563eb', ...computeStateFromTW(24, 0.0093) },
  { id: 'pt-3', name: 'Mixed Air (MA)', color: '#d97706', ...computeStateFromTW(27.6, 0.011) },
  { id: 'pt-4', name: 'Supply Air (SA)', color: '#059669', ...computeStateFromTW(13.5, 0.0086) },
];

const INITIAL_PROCESSES = [
  { id: 'proc-1', fromId: 'pt-1', toId: 'pt-2', label: 'OA / RA Mixing Line', color: '#64748b', dashed: true },
  { id: 'proc-2', fromId: 'pt-3', toId: 'pt-4', label: 'Cooling & Dehumidification', color: '#0284c7', dashed: false },
];

const SHF_TICKS = [1.0, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5, 0.45, 0.4, 0.36];
const SHF_REF_T = 24.0;
const SHF_REF_W = satHumidityRatio(SHF_REF_T) * 0.5; // ~0.00931 kg/kg (Carrier reference)

// Solve 2D affine mapping from 3 calibration points: (px, py) <-> (tDb, W)
function solveAffine(calPts) {
  if (!calPts || calPts.length !== 3) return null;
  const [p0, p1, p2] = calPts;
  // Solve [px0 py0 1; px1 py1 1; px2 py2 1] * [a b c]^T = [t0 t1 t2]^T
  const det =
    p0.px * (p1.py - p2.py) -
    p0.py * (p1.px - p2.px) +
    (p1.px * p2.py - p2.px * p1.py);
  if (Math.abs(det) < 1e-6) return null;

  const solve3 = (v0, v1, v2) => {
    const a =
      (v0 * (p1.py - p2.py) - p0.py * (v1 - v2) + (v1 * p2.py - v2 * p1.py)) / det;
    const b =
      (p0.px * (v1 - v2) - v0 * (p1.px - p2.px) + (p1.px * v2 - p2.px * v1)) / det;
    const c =
      (p0.px * (p1.py * v2 - p2.py * v1) -
        p0.py * (p1.px * v2 - p2.px * v1) +
        v0 * (p1.px * p2.py - p2.px * p1.py)) /
      det;
    return [a, b, c];
  };

  const [aT, bT, cT] = solve3(p0.t, p1.t, p2.t);
  const [aW, bW, cW] = solve3(p0.w, p1.w, p2.w);

  // Inverse: (t, w) -> (px, py)
  const detInv = aT * bW - bT * aW;
  if (Math.abs(detInv) < 1e-12) return null;

  return {
    pxToTW: (px, py) => ({
      t: aT * px + bT * py + cT,
      w: aW * px + bW * py + cW,
    }),
    twToPx: (t, w) => {
      const dt = t - cT;
      const dw = w - cW;
      return {
        x: (bW * dt - bT * dw) / detInv,
        y: (-aW * dt + aT * dw) / detInv,
      };
    },
  };
}

// ============================================================================
// MAIN APPLICATION
// ============================================================================
export default function App() {
  // Core state
  const [points, setPoints] = useState(INITIAL_POINTS);
  const [processes, setProcesses] = useState(INITIAL_PROCESSES);
  const [selectedPointId, setSelectedPointId] = useState(null);

  // UI layout state
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState('add'); // 'add' | 'process' | 'layers' | 'overlay'
  const [bottomOpen, setBottomOpen] = useState(true);
  const [bottomTab, setBottomTab] = useState('points'); // 'points' | 'processes'
  const [interactionMode, setInteractionMode] = useState('plot'); // 'plot' | 'pan'
  const [toast, setToast] = useState(null);

  // Chart visibility layers
  const [layers, setLayers] = useState({
    grid: true,
    rh: true,
    wetBulb: true,
    enthalpy: true,
    specificVolume: true,
    shfScale: true,
    processLabels: true,
    pointLabels: true,
  });

  // Zoom & Pan (in SVG viewBox units)
  const [view, setView] = useState({ zoom: 1, panX: 0, panY: 0 });
  const dragRef = useRef({ active: false, startX: 0, startY: 0, startPanX: 0, startPanY: 0, moved: false });
  const svgRef = useRef(null);

  // Hover state
  const [hoverInfo, setHoverInfo] = useState(null);

  // Manual Point Entry / Edit state
  const [editingId, setEditingId] = useState(null);
  const [formName, setFormName] = useState('');
  const [formColor, setFormColor] = useState(POINT_COLORS[4]);
  const [inputMode, setInputMode] = useState('rh'); // 'rh' | 'twb' | 'w' | 'tdp' | 'h'
  const [valTdb, setValTdb] = useState('25');
  const [valSecond, setValSecond] = useState('50');
  const [formError, setFormError] = useState('');

  // Process creation state
  const [procFrom, setProcFrom] = useState('pt-1');
  const [procTo, setProcTo] = useState('pt-4');
  const [procLabel, setProcLabel] = useState('Cooling & Dehumidification');
  const [procColor, setProcColor] = useState('#0284c7');
  const [procDashed, setProcDashed] = useState(false);

  // Optional Uploaded Carrier Image Overlay + 3-Point Calibration
  const [overlayEnabled, setOverlayEnabled] = useState(false);
  const [overlayImg, setOverlayImg] = useState(null);
  const [overlayOpacity, setOverlayOpacity] = useState(0.85);
  const [calStep, setCalStep] = useState(null); // null | 0 | 1 | 2
  const [calPoints, setCalPoints] = useState([
    { px: tToX(-10), py: wToY(0), t: -10, w: 0.0, label: 'Origin (-10°C, 0.000)' },
    { px: tToX(55), py: wToY(0), t: 55, w: 0.0, label: 'Bottom-Right (55°C, 0.000)' },
    { px: tToX(55), py: wToY(0.033), t: 55, w: 0.033, label: 'Top-Right (55°C, 0.033)' },
  ]);
  const [calReady, setCalReady] = useState(false);

  const showToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  }, []);

  // Affine mapper when overlay + 3-point calibration is active
  const affineMap = useMemo(() => {
    if (!overlayEnabled || !overlayImg || !calReady) return null;
    return solveAffine(calPoints);
  }, [overlayEnabled, overlayImg, calReady, calPoints]);

  const mapTWToXY = useCallback(
    (t, w) => {
      if (affineMap) return affineMap.twToPx(t, w);
      return { x: tToX(t), y: wToY(w) };
    },
    [affineMap]
  );

  const mapXYToTW = useCallback(
    (x, y) => {
      if (affineMap) return affineMap.pxToTW(x, y);
      return { t: xToT(x), w: yToW(y) };
    },
    [affineMap]
  );

  // ============================================================================
  // PRECOMPUTED PSYCHROMETRIC CHART GEOMETRY (MEMOIZED)
  // ============================================================================
  const chartGeometry = useMemo(() => {
    // 1. Saturation curve points & clip polygon
    const satPts = [];
    const tSatTop = solveSatTForW(W_MAX); // ~33.3°C where Ws = 0.033
    const steps = 160;
    for (let i = 0; i <= steps; i++) {
      const t = T_MIN + (i / steps) * (tSatTop - T_MIN);
      const w = Math.min(W_MAX, satHumidityRatio(t));
      satPts.push({ t, w, x: tToX(t), y: wToY(w) });
    }
    const satPath = satPts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`)
      .join(' ');

    const clipPath =
      satPath +
      ` L${tToX(T_MAX).toFixed(2)},${wToY(W_MAX).toFixed(2)}` +
      ` L${tToX(T_MAX).toFixed(2)},${wToY(W_MIN).toFixed(2)}` +
      ` L${tToX(T_MIN).toFixed(2)},${wToY(W_MIN).toFixed(2)} Z`;

    // 2. Relative humidity curves (10% to 90%)
    const rhCurves = [];
    for (let rh = 10; rh <= 90; rh += 10) {
      const pts = [];
      for (let t = T_MIN; t <= T_MAX + 0.001; t += 0.5) {
        const pv = (rh / 100) * satVaporPressure(t);
        const w = humidityRatioFromPv(pv);
        if (w <= W_MAX + 0.0005) {
          pts.push({ t, w: Math.min(w, W_MAX), x: tToX(t), y: wToY(Math.min(w, W_MAX)) });
        }
      }
      if (pts.length > 2) {
        const d = pts
          .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(2)},${p.y.toFixed(2)}`)
          .join(' ');
        // Place label along a clean diagonal band across the chart
        const labelIdx = Math.min(pts.length - 4, Math.floor(pts.length * (0.72 - (rh - 10) * 0.0025)));
        const pLabel = pts[Math.max(4, labelIdx)];
        const pNext = pts[Math.min(pts.length - 1, Math.max(4, labelIdx) + 2)];
        const angle = (Math.atan2(pNext.y - pLabel.y, pNext.x - pLabel.x) * 180) / Math.PI;
        rhCurves.push({ rh, d, labelX: pLabel.x, labelY: pLabel.y, angle });
      }
    }

    // 3. Dry Bulb gridlines (-10 to 55 every 1°C)
    const dbLines = [];
    for (let t = T_MIN; t <= T_MAX; t += 1) {
      const wTop = Math.min(W_MAX, satHumidityRatio(t));
      dbLines.push({
        t,
        major: t % 5 === 0,
        x: tToX(t),
        y1: wToY(0),
        y2: wToY(wTop),
      });
    }

    // 4. Moisture Content gridlines (0.000 to 0.033 every 0.001)
    const wLines = [];
    for (let i = 0; i <= 33; i++) {
      const w = i * 0.001;
      const tLeft = w <= satHumidityRatio(T_MIN) ? T_MIN : solveSatTForW(w);
      wLines.push({
        w,
        major: i % 5 === 0,
        x1: tToX(Math.max(T_MIN, tLeft)),
        x2: tToX(T_MAX),
        y: wToY(w),
      });
    }

    // 5. Wet Bulb / Saturation Temperature lines (-10°C to 33°C)
    const wbLines = [];
    for (let twb = -10; twb <= 33; twb += 1) {
      const ws = satHumidityRatio(twb);
      if (ws > W_MAX) continue;
      const major = twb % 5 === 0;
      const pts = [];
      for (let t = twb; t <= T_MAX; t += 1) {
        const w = wFromTAndTwb(t, twb);
        if (w < 0) {
          // Interpolate exact crossing at w=0
          const prevT = t - 1;
          const prevW = wFromTAndTwb(prevT, twb);
          if (prevW > 0) {
            const frac = prevW / (prevW - w);
            const tZero = prevT + frac;
            pts.push({ x: tToX(tZero), y: wToY(0) });
          }
          break;
        }
        pts.push({ x: tToX(t), y: wToY(w) });
      }
      if (pts.length >= 2) {
        const d = pts
          .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
          .join(' ');
        wbLines.push({
          twb,
          major,
          d,
          xSat: tToX(twb),
          ySat: wToY(ws),
        });
      }
    }

    // 6. Constant Enthalpy lines & angled Carrier-style scale
    const hLines = [];
    const hScaleTicks = [];
    const hOffsetX = -56;
    const hOffsetY = -28;
    for (let h = -10; h <= 145; h += 5) {
      const major = h % 10 === 0 || h % 5 === 0;
      // Start point: either on saturation curve or top border W = W_MAX
      const tAtTop = (h - 2501 * W_MAX) / (1.006 + 1.86 * W_MAX);
      const tSat = solveSatTForEnthalpy(h);
      const wSat = satHumidityRatio(tSat);

      let tStart, wStart;
      let onTopBorder = false;
      if (wSat <= W_MAX && tSat >= T_MIN) {
        tStart = tSat;
        wStart = wSat;
      } else if (tAtTop >= tSatTop && tAtTop <= T_MAX) {
        tStart = tAtTop;
        wStart = W_MAX;
        onTopBorder = true;
      } else if (tSat < T_MIN) {
        tStart = T_MIN;
        wStart = wFromTAndH(T_MIN, h);
        if (wStart < 0 || wStart > satHumidityRatio(T_MIN)) continue;
      } else {
        continue;
      }

      // End point: either at W=0 or T=T_MAX
      const tAtZero = h / 1.006;
      let tEnd, wEnd;
      if (tAtZero <= T_MAX) {
        tEnd = tAtZero;
        wEnd = 0;
      } else {
        tEnd = T_MAX;
        wEnd = wFromTAndH(T_MAX, h);
        if (wEnd < 0) continue;
      }

      const x1 = tToX(tStart);
      const y1 = wToY(wStart);
      const x2 = tToX(tEnd);
      const y2 = wToY(wEnd);

      hLines.push({ h, major, x1, y1, x2, y2 });

      // Angled enthalpy scale along saturation boundary (for h = -10 to 115) & top scale (120 to 145)
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;

      if (!onTopBorder && h >= -10 && h <= 115 && tSat >= T_MIN) {
        const ext = 38;
        const sx = x1 - ux * ext;
        const sy = y1 - uy * ext;
        hScaleTicks.push({
          h,
          x1,
          y1,
          sx,
          sy,
          lx: sx - ux * 13,
          ly: sy - uy * 13,
          angle: (Math.atan2(uy, ux) * 180) / Math.PI,
          isTop: false,
        });
      } else if (onTopBorder && h >= 120 && h <= 145) {
        const sx = x1 - ux * 18;
        const sy = y1 - uy * 18;
        hScaleTicks.push({
          h,
          x1,
          y1,
          sx,
          sy,
          lx: sx - ux * 11,
          ly: sy - uy * 11,
          angle: 0,
          isTop: true,
        });
      }
    }

    // Build enthalpy outer scale ruler polyline connecting non-top ticks
    const satScaleTicks = hScaleTicks.filter((tk) => !tk.isTop);
    const enthalpyRulerPath =
      satScaleTicks.length > 1
        ? satScaleTicks
            .map((tk, idx) => `${idx === 0 ? 'M' : 'L'}${tk.sx.toFixed(1)},${tk.sy.toFixed(1)}`)
            .join(' ')
        : '';

    // 7. Constant Specific Volume lines (0.75, 0.80, 0.85, 0.90, 0.95 m³/kg)
    const vValues = [0.75, 0.8, 0.85, 0.9, 0.95];
    const vLines = [];
    for (const v of vValues) {
      const pts = [];
      for (let t = T_MIN; t <= T_MAX; t += 0.25) {
        const w = wFromTAndV(t, v);
        if (w >= -0.0002 && w <= W_MAX + 0.0005) {
          const ws = satHumidityRatio(t);
          if (w <= ws + 0.0005) {
            pts.push({ t, w: Math.max(0, Math.min(w, ws, W_MAX)) });
          }
        }
      }
      if (pts.length >= 2) {
        const d = pts
          .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${tToX(p.t).toFixed(1)},${wToY(p.w).toFixed(1)}`)
          .join(' ');
        const bottomPt = pts[pts.length - 1];
        const midPt = pts[Math.floor(pts.length * 0.45)];
        vLines.push({
          v,
          d,
          labelX: tToX(bottomPt.t),
          labelY: wToY(bottomPt.w),
          midX: tToX(midPt.t),
          midY: wToY(midPt.w),
        });
      }
    }

    // 8. Sensible Heat Factor (SHF) scale along far right (0.36 to 1.00)
    const shfItems = SHF_TICKS.map((shf) => {
      const dT = T_MAX - SHF_REF_T;
      const cpm = 1.006 + 1.86 * SHF_REF_W;
      const dW = shf >= 0.9999 ? 0 : ((cpm * dT) / 2501.0) * (1.0 / shf - 1.0);
      const wAtRight = Math.min(W_MAX, SHF_REF_W + dW);
      return {
        shf,
        y: wToY(wAtRight),
      };
    });

    return {
      satPath,
      clipPath,
      rhCurves,
      dbLines,
      wLines,
      wbLines,
      hLines,
      hScaleTicks,
      enthalpyRulerPath,
      vLines,
      shfItems,
      tSatTop,
    };
  }, []);

  // ============================================================================
  // LIVE PREVIEW FOR MANUAL ENTRY FORM
  // ============================================================================
  const formPreview = useMemo(() => {
    const t = parseFloat(valTdb);
    const v2 = parseFloat(valSecond);
    if (!Number.isFinite(t) || !Number.isFinite(v2)) return null;
    return computeStateFromInputs(inputMode, t, v2);
  }, [inputMode, valTdb, valSecond]);

  // ============================================================================
  // POINT & PROCESS HANDLERS
  // ============================================================================
  const handleAddOrSavePoint = (e) => {
    e.preventDefault();
    const t = parseFloat(valTdb);
    const v2 = parseFloat(valSecond);
    const res = computeStateFromInputs(inputMode, t, v2);
    if (res.error) {
      setFormError(res.error);
      return;
    }
    setFormError('');
    const defaultName = `State ${points.length + 1}`;
    const finalName = formName.trim() || defaultName;

    if (editingId) {
      setPoints((prev) =>
        prev.map((p) =>
          p.id === editingId ? { ...p, name: finalName, color: formColor, ...res.state } : p
        )
      );
      setEditingId(null);
      setFormName('');
      showToast(`Updated "${finalName}"`);
    } else {
      const newId = `pt-${Date.now()}`;
      setPoints((prev) => [...prev, { id: newId, name: finalName, color: formColor, ...res.state }]);
      setSelectedPointId(newId);
      setFormName('');
      setFormColor(POINT_COLORS[(points.length + 1) % POINT_COLORS.length]);
      showToast(`Plotted "${finalName}"`);
    }
  };

  const handleStartEdit = (pt) => {
    setEditingId(pt.id);
    setFormName(pt.name);
    setFormColor(pt.color);
    setInputMode('rh');
    setValTdb(pt.tDb.toFixed(2));
    setValSecond(pt.rh.toFixed(1));
    setFormError('');
    setSidebarOpen(true);
    setSidebarTab('add');
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setFormName('');
    setFormError('');
  };

  const handleDeletePoint = (id) => {
    setPoints((prev) => prev.filter((p) => p.id !== id));
    setProcesses((prev) => prev.filter((pr) => pr.fromId !== id && pr.toId !== id));
    if (selectedPointId === id) setSelectedPointId(null);
    if (editingId === id) setEditingId(null);
    showToast('Point removed');
  };

  const handleAddProcess = (e) => {
    e.preventDefault();
    if (!procFrom || !procTo || procFrom === procTo) {
      showToast('Select two different state points.');
      return;
    }
    const newProc = {
      id: `proc-${Date.now()}`,
      fromId: procFrom,
      toId: procTo,
      label: procLabel.trim() || 'HVAC Process',
      color: procColor,
      dashed: procDashed,
    };
    setProcesses((prev) => [...prev, newProc]);
    setBottomOpen(true);
    setBottomTab('processes');
    showToast(`Added process "${newProc.label}"`);
  };

  const handleDeleteProcess = (id) => {
    setProcesses((prev) => prev.filter((pr) => pr.id !== id));
    showToast('Process removed');
  };

  const handleResetSample = () => {
    setPoints(INITIAL_POINTS);
    setProcesses(INITIAL_PROCESSES);
    setSelectedPointId(null);
    setEditingId(null);
    showToast('Loaded sample HVAC cooling cycle');
  };

  const handleClearAll = () => {
    setPoints([]);
    setProcesses([]);
    setSelectedPointId(null);
    setEditingId(null);
    showToast('Cleared all points and processes');
  };

  // ============================================================================
  // SVG COORDINATE CONVERSION, ZOOM, PAN & CLICK-TO-PLOT
  // ============================================================================
  const clientToSvg = useCallback(
    (clientX, clientY) => {
      const svg = svgRef.current;
      if (!svg) return null;
      const rect = svg.getBoundingClientRect();
      const vbW = VB_W / view.zoom;
      const vbH = VB_H / view.zoom;
      const vbX = view.panX;
      const vbY = view.panY;

      // Account for preserveAspectRatio="xMidYMid meet"
      const scaleX = rect.width / vbW;
      const scaleY = rect.height / vbH;
      const scale = Math.min(scaleX, scaleY);
      const renderedW = vbW * scale;
      const renderedH = vbH * scale;
      const offsetX = rect.left + (rect.width - renderedW) / 2;
      const offsetY = rect.top + (rect.height - renderedH) / 2;

      const x = vbX + (clientX - offsetX) / scale;
      const y = vbY + (clientY - offsetY) / scale;
      return { x, y };
    },
    [view]
  );

  const handleWheel = useCallback((e) => {
    e.preventDefault();
    const svg = svgRef.current;
    if (!svg) return;
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setView((prev) => {
      const nextZoom = Math.max(1, Math.min(6, prev.zoom * factor));
      if (nextZoom === prev.zoom) return prev;
      const rect = svg.getBoundingClientRect();
      const curVbW = VB_W / prev.zoom;
      const curVbH = VB_H / prev.zoom;
      const scale = Math.min(rect.width / curVbW, rect.height / curVbH);
      const offsetX = rect.left + (rect.width - curVbW * scale) / 2;
      const offsetY = rect.top + (rect.height - curVbH * scale) / 2;
      const mx = prev.panX + (e.clientX - offsetX) / scale;
      const my = prev.panY + (e.clientY - offsetY) / scale;

      const nextVbW = VB_W / nextZoom;
      const nextVbH = VB_H / nextZoom;
      let nextPanX = mx - ((mx - prev.panX) / curVbW) * nextVbW;
      let nextPanY = my - ((my - prev.panY) / curVbH) * nextVbH;
      nextPanX = Math.max(-80, Math.min(VB_W - nextVbW + 80, nextPanX));
      nextPanY = Math.max(-80, Math.min(VB_H - nextVbH + 80, nextPanY));
      return { zoom: nextZoom, panX: nextPanX, panY: nextPanY };
    });
  }, []);

  const handleMouseDown = (e) => {
    if (e.button !== 0) return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      startPanX: view.panX,
      startPanY: view.panY,
      moved: false,
    };
  };

  const handleMouseMove = (e) => {
    const pt = clientToSvg(e.clientX, e.clientY);
    if (dragRef.current.active) {
      const dxPx = e.clientX - dragRef.current.startX;
      const dyPx = e.clientY - dragRef.current.startY;
      if (Math.hypot(dxPx, dyPx) > 4) {
        dragRef.current.moved = true;
      }
      if (dragRef.current.moved && (interactionMode === 'pan' || view.zoom > 1)) {
        const svg = svgRef.current;
        if (svg) {
          const rect = svg.getBoundingClientRect();
          const vbW = VB_W / view.zoom;
          const vbH = VB_H / view.zoom;
          const scale = Math.min(rect.width / vbW, rect.height / vbH);
          const nextPanX = Math.max(
            -80,
            Math.min(VB_W - vbW + 80, dragRef.current.startPanX - dxPx / scale)
          );
          const nextPanY = Math.max(
            -80,
            Math.min(VB_H - vbH + 80, dragRef.current.startPanY - dyPx / scale)
          );
          setView((prev) => ({ ...prev, panX: nextPanX, panY: nextPanY }));
        }
      }
    }

    if (!pt) {
      setHoverInfo(null);
      return;
    }

    const { t, w } = mapXYToTW(pt.x, pt.y);
    const ws = satHumidityRatio(t);
    if (t >= T_MIN && t <= T_MAX && w >= W_MIN && w <= W_MAX && w <= ws + 0.00015) {
      const state = computeStateFromTW(t, Math.min(w, ws));
      setHoverInfo({ ...state, svgX: pt.x, svgY: pt.y });
    } else {
      setHoverInfo(null);
    }
  };

  const handleMouseUp = (e) => {
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    dragRef.current.moved = false;
    if (wasMoved) return;

    const pt = clientToSvg(e.clientX, e.clientY);
    if (!pt) return;

    // Handle 3-Point Calibration click if active
    if (overlayEnabled && overlayImg && calStep !== null) {
      setCalPoints((prev) =>
        prev.map((cp, idx) => (idx === calStep ? { ...cp, px: pt.x, py: pt.y } : cp))
      );
      if (calStep < 2) {
        setCalStep(calStep + 1);
      } else {
        setCalStep(null);
        setCalReady(true);
        showToast('3-point calibration complete!');
      }
      return;
    }

    // Click-to-Plot
    if (interactionMode !== 'plot') return;
    const { t, w } = mapXYToTW(pt.x, pt.y);
    const ws = satHumidityRatio(t);
    if (t >= T_MIN && t <= T_MAX && w >= W_MIN && w <= W_MAX && w <= ws + 0.00015) {
      const state = computeStateFromTW(t, Math.min(w, ws));
      const newId = `pt-${Date.now()}`;
      const newName = `Point ${points.length + 1}`;
      const newColor = POINT_COLORS[points.length % POINT_COLORS.length];
      setPoints((prev) => [...prev, { id: newId, name: newName, color: newColor, ...state }]);
      setSelectedPointId(newId);
      showToast(`Plotted ${newName} (${state.tDb.toFixed(1)}°C, ${state.rh.toFixed(0)}% RH)`);
    }
  };

  const zoomBy = (factor) => {
    setView((prev) => {
      const nextZoom = Math.max(1, Math.min(6, prev.zoom * factor));
      const curVbW = VB_W / prev.zoom;
      const curVbH = VB_H / prev.zoom;
      const nextVbW = VB_W / nextZoom;
      const nextVbH = VB_H / nextZoom;
      const cx = prev.panX + curVbW / 2;
      const cy = prev.panY + curVbH / 2;
      return {
        zoom: nextZoom,
        panX: Math.max(-40, Math.min(VB_W - nextVbW + 40, cx - nextVbW / 2)),
        panY: Math.max(-40, Math.min(VB_H - nextVbH + 40, cy - nextVbH / 2)),
      };
    });
  };

  const resetView = () => setView({ zoom: 1, panX: 0, panY: 0 });

  // ============================================================================
  // PROCESS DELTA CALCULATIONS
  // ============================================================================
  const computedProcesses = useMemo(() => {
    const ptMap = new Map(points.map((p) => [p.id, p]));
    return processes
      .map((pr) => {
        const from = ptMap.get(pr.fromId);
        const to = ptMap.get(pr.toId);
        if (!from || !to) return null;
        const dT = to.tDb - from.tDb;
        const dW = to.W - from.W;
        const dH = to.h - from.h;
        const wAvg = 0.5 * (from.W + to.W);
        const dHs = (1.006 + 1.86 * wAvg) * dT;
        const shf = Math.abs(dH) > 1e-5 ? dHs / dH : null;
        return { ...pr, from, to, dT, dW, dH, dHs, shf };
      })
      .filter(Boolean);
  }, [points, processes]);

  // ============================================================================
  // EXPORT HANDLERS (SVG, HIGH-RES PNG, CSV)
  // ============================================================================
  const exportSVG = () => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const clone = svgEl.cloneNode(true);
    clone.setAttribute('viewBox', `0 0 ${VB_W} ${VB_H}`);
    clone.setAttribute('width', String(VB_W));
    clone.setAttribute('height', String(VB_H));
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    // Remove hover crosshair overlay from export
    clone.querySelectorAll('[data-export-ignore="true"]').forEach((n) => n.remove());
    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(clone);
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'psychrometric-chart-si.svg';
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported SVG chart');
  };

  const exportPNG = () => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const clone = svgEl.cloneNode(true);
    clone.setAttribute('viewBox', `0 0 ${VB_W} ${VB_H}`);
    clone.setAttribute('width', String(VB_W));
    clone.setAttribute('height', String(VB_H));
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.querySelectorAll('[data-export-ignore="true"]').forEach((n) => n.remove());
    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(clone);
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    const img = new window.Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = VB_W * scale;
      canvas.height = VB_H * scale;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, VB_W, VB_H);
      URL.revokeObjectURL(url);
      const pngUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = pngUrl;
      a.download = 'psychrometric-chart-si-hd.png';
      a.click();
      showToast('Exported 2× High-Res PNG');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      showToast('PNG export failed');
    };
    img.src = url;
  };

  const exportCSV = () => {
    const headers = [
      'Point Name',
      'Dry Bulb (°C)',
      'Wet Bulb (°C)',
      'Dew Point (°C)',
      'Relative Humidity (%)',
      'Moisture Content (kg/kg)',
      'Enthalpy (kJ/kg)',
      'Specific Volume (m³/kg)',
    ];
    const rows = points.map((p) => [
      `"${p.name.replace(/"/g, '""')}"`,
      p.tDb.toFixed(2),
      p.twb.toFixed(2),
      p.tdp.toFixed(2),
      p.rh.toFixed(2),
      p.W.toFixed(5),
      p.h.toFixed(2),
      p.v.toFixed(4),
    ]);

    let csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');

    if (computedProcesses.length > 0) {
      csv += '\n\nProcess,From,To,Delta T (°C),Delta W (kg/kg),Delta h (kJ/kg),SHF\n';
      csv += computedProcesses
        .map((pr) =>
          [
            `"${pr.label.replace(/"/g, '""')}"`,
            `"${pr.from.name.replace(/"/g, '""')}"`,
            `"${pr.to.name.replace(/"/g, '""')}"`,
            pr.dT.toFixed(2),
            pr.dW.toFixed(5),
            pr.dH.toFixed(2),
            pr.shf !== null ? pr.shf.toFixed(3) : 'N/A',
          ].join(',')
        )
        .join('\n');
    }

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'psychrometric-state-points.csv';
    a.click();
    URL.revokeObjectURL(url);
    showToast('Downloaded CSV data');
  };

  // Handle overlay image file upload
  const handleOverlayUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      setOverlayImg(ev.target.result);
      setOverlayEnabled(true);
      setCalReady(false);
      setCalStep(0);
      showToast('Image loaded — click Point 1 on the chart to calibrate');
    };
    reader.readAsDataURL(file);
  };

  // Keep process dropdown defaults valid when points change
  useEffect(() => {
    if (points.length >= 2) {
      if (!points.some((p) => p.id === procFrom)) setProcFrom(points[0].id);
      if (!points.some((p) => p.id === procTo)) setProcTo(points[points.length - 1].id);
    }
  }, [points, procFrom, procTo]);

  const secondInputMeta = {
    rh: { label: 'Relative Humidity (%)', min: 0, max: 100, step: 0.5, unit: '%', placeholder: 'e.g. 50' },
    twb: { label: 'Wet Bulb Temp (°C)', min: -20, max: 55, step: 0.1, unit: '°C', placeholder: 'e.g. 18.0' },
    w: { label: 'Moisture Content (kg/kg)', min: 0, max: 0.033, step: 0.0005, unit: 'kg/kg', placeholder: 'e.g. 0.0100' },
    tdp: { label: 'Dew Point Temp (°C)', min: -40, max: 35, step: 0.1, unit: '°C', placeholder: 'e.g. 14.0' },
    h: { label: 'Enthalpy (kJ/kg)', min: -10, max: 145, step: 0.5, unit: 'kJ/kg', placeholder: 'e.g. 50.0' },
  }[inputMode];

  const vbW = VB_W / view.zoom;
  const vbH = VB_H / view.zoom;

  return (
    <div className="flex flex-col h-screen w-full bg-slate-100 text-slate-800 font-sans overflow-hidden select-none">
      {/* TOP TOOLBAR */}
      <header className="flex items-center justify-between px-3 sm:px-4 h-12 bg-slate-900 text-white border-b border-slate-800 shrink-0 gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            onClick={() => setSidebarOpen((o) => !o)}
            className="p-1.5 rounded-md hover:bg-slate-800 text-slate-300 hover:text-white transition"
            title={sidebarOpen ? 'Collapse Sidebar' : 'Expand Sidebar'}
          >
            {sidebarOpen ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
          </button>
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-md bg-sky-500/20 border border-sky-400/40 flex items-center justify-center shrink-0">
              <Thermometer className="w-4 h-4 text-sky-400" />
            </div>
            <div className="truncate">
              <h1 className="text-sm font-semibold tracking-tight leading-none truncate">
                SI Psychrometric Chart Analyzer
              </h1>
              <p className="text-[11px] text-slate-400 leading-tight hidden sm:block">
                Carrier Normal Temperatures · Sea Level 101.325 kPa
              </p>
            </div>
          </div>
        </div>

        {/* Interaction & Zoom Controls */}
        <div className="flex items-center gap-1.5">
          <div className="hidden md:flex items-center bg-slate-800 rounded-md p-0.5 border border-slate-700">
            <button
              onClick={() => setInteractionMode('plot')}
              className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition ${
                interactionMode === 'plot'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
              title="Click chart to plot point"
            >
              <Crosshair className="w-3.5 h-3.5" />
              Plot
            </button>
            <button
              onClick={() => setInteractionMode('pan')}
              className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition ${
                interactionMode === 'pan'
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
              title="Drag to pan chart"
            >
              <Move className="w-3.5 h-3.5" />
              Pan
            </button>
          </div>

          <div className="flex items-center bg-slate-800 rounded-md border border-slate-700">
            <button
              onClick={() => zoomBy(1.25)}
              className="p-1.5 hover:bg-slate-700 rounded-l-md text-slate-300 hover:text-white transition"
              title="Zoom In"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <span className="px-1.5 text-[11px] font-mono text-slate-300 min-w-[38px] text-center">
              {Math.round(view.zoom * 100)}%
            </span>
            <button
              onClick={() => zoomBy(0.8)}
              className="p-1.5 hover:bg-slate-700 text-slate-300 hover:text-white transition"
              title="Zoom Out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={resetView}
              className="p-1.5 hover:bg-slate-700 rounded-r-md text-slate-300 hover:text-white transition border-l border-slate-700"
              title="Reset Zoom & Pan"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Exports */}
          <div className="flex items-center gap-1 ml-1">
            <button
              onClick={exportPNG}
              className="flex items-center gap-1 px-2 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition"
              title="Export High-Res PNG"
            >
              <ImageIcon className="w-3.5 h-3.5 text-sky-400" />
              <span className="hidden lg:inline">PNG</span>
            </button>
            <button
              onClick={exportSVG}
              className="flex items-center gap-1 px-2 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 transition"
              title="Export Vector SVG"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden lg:inline">SVG</span>
            </button>
            <button
              onClick={exportCSV}
              className="flex items-center gap-1 px-2 py-1.5 rounded-md bg-sky-600 hover:bg-sky-500 text-xs font-medium text-white transition"
              title="Download CSV Table"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">CSV</span>
            </button>
          </div>
        </div>
      </header>

      {/* BODY: SIDEBAR + MAIN AREA */}
      <div className="flex flex-1 min-h-0 overflow-hidden relative">
        {/* LEFT COLLAPSIBLE SIDEBAR */}
        {sidebarOpen && (
          <aside className="w-72 sm:w-80 bg-white border-r border-slate-200 flex flex-col shrink-0 z-20 shadow-sm overflow-hidden">
            {/* Sidebar Tabs */}
            <div className="grid grid-cols-4 border-b border-slate-200 bg-slate-50 shrink-0">
              {[
                { id: 'add', label: 'Point', icon: Plus },
                { id: 'process', label: 'Process', icon: GitBranch },
                { id: 'layers', label: 'Layers', icon: Layers },
                { id: 'overlay', label: 'Overlay', icon: Target },
              ].map((t) => {
                const Icon = t.icon;
                const active = sidebarTab === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => setSidebarTab(t.id)}
                    className={`flex flex-col items-center justify-center py-2 text-[11px] font-medium border-b-2 transition ${
                      active
                        ? 'border-sky-600 text-sky-700 bg-white'
                        : 'border-transparent text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 mb-0.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            {/* Sidebar Content */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
              {/* TAB 1: ADD / EDIT POINT */}
              {sidebarTab === 'add' && (
                <form onSubmit={handleAddOrSavePoint} className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      {editingId ? 'Edit State Point' : 'Manual State Entry'}
                    </h2>
                    {editingId && (
                      <button
                        type="button"
                        onClick={handleCancelEdit}
                        className="text-xs text-slate-500 hover:text-slate-800 flex items-center gap-0.5"
                      >
                        <X className="w-3 h-3" /> Cancel
                      </button>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Point Name
                    </label>
                    <input
                      type="text"
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      placeholder="e.g. Outdoor Air, Coil Leaving"
                      className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Marker Color
                    </label>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {POINT_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setFormColor(c)}
                          className={`w-6 h-6 rounded-full border-2 transition ${
                            formColor === c ? 'border-slate-900 scale-110' : 'border-white shadow-sm'
                          }`}
                          style={{ backgroundColor: c }}
                          title={c}
                        />
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Input Property Pair
                    </label>
                    <select
                      value={inputMode}
                      onChange={(e) => {
                        const next = e.target.value;
                        setInputMode(next);
                        setFormError('');
                        if (next === 'rh') setValSecond('50');
                        else if (next === 'twb') setValSecond('18');
                        else if (next === 'w') setValSecond('0.010');
                        else if (next === 'tdp') setValSecond('14');
                        else if (next === 'h') setValSecond('50');
                      }}
                      className="w-full px-2.5 py-1.5 text-xs font-medium border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                    >
                      <option value="rh">Dry Bulb (°C) + Relative Humidity (%)</option>
                      <option value="twb">Dry Bulb (°C) + Wet Bulb (°C)</option>
                      <option value="w">Dry Bulb (°C) + Moisture Content (kg/kg)</option>
                      <option value="tdp">Dry Bulb (°C) + Dew Point (°C)</option>
                      <option value="h">Dry Bulb (°C) + Enthalpy (kJ/kg)</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        Dry Bulb (°C)
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min={T_MIN}
                        max={T_MAX}
                        value={valTdb}
                        onChange={(e) => {
                          setValTdb(e.target.value);
                          setFormError('');
                        }}
                        className="w-full px-2.5 py-1.5 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1 truncate">
                        {secondInputMeta.label}
                      </label>
                      <input
                        type="number"
                        step={secondInputMeta.step}
                        min={secondInputMeta.min}
                        max={secondInputMeta.max}
                        value={valSecond}
                        onChange={(e) => {
                          setValSecond(e.target.value);
                          setFormError('');
                        }}
                        placeholder={secondInputMeta.placeholder}
                        className="w-full px-2.5 py-1.5 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
                        required
                      />
                    </div>
                  </div>

                  {/* Live Calculated Preview */}
                  {formPreview?.state && (
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-[11px] space-y-1">
                      <div className="font-semibold text-slate-600 flex items-center gap-1 mb-1">
                        <Droplets className="w-3 h-3 text-sky-600" /> Calculated Preview
                      </div>
                      <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono text-slate-700">
                        <span>RH: {formPreview.state.rh.toFixed(1)}%</span>
                        <span>W: {formPreview.state.W.toFixed(4)}</span>
                        <span>Twb: {formPreview.state.twb.toFixed(1)}°C</span>
                        <span>Tdp: {formPreview.state.tdp.toFixed(1)}°C</span>
                        <span>h: {formPreview.state.h.toFixed(1)} kJ/kg</span>
                        <span>v: {formPreview.state.v.toFixed(3)} m³/kg</span>
                      </div>
                    </div>
                  )}

                  {(formError || formPreview?.error) && (
                    <div className="flex items-start gap-1.5 p-2 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-xs">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{formError || formPreview?.error}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    className="w-full py-2 px-3 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm transition"
                  >
                    {editingId ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                    {editingId ? 'Save State Point' : 'Plot State Point'}
                  </button>

                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={handleResetSample}
                      className="flex-1 py-1.5 px-2 rounded border border-slate-200 hover:bg-slate-50 text-[11px] font-medium text-slate-600 flex items-center justify-center gap-1"
                    >
                      <Sparkles className="w-3 h-3 text-amber-500" /> Sample Cycle
                    </button>
                    <button
                      type="button"
                      onClick={handleClearAll}
                      className="py-1.5 px-2.5 rounded border border-slate-200 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 text-[11px] font-medium text-slate-600 transition"
                    >
                      Clear All
                    </button>
                  </div>
                </form>
              )}

              {/* TAB 2: HVAC PROCESS LINES */}
              {sidebarTab === 'process' && (
                <div className="space-y-4">
                  <form onSubmit={handleAddProcess} className="space-y-3">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Connect State Points
                    </h2>

                    {points.length < 2 ? (
                      <p className="text-xs text-slate-500 bg-slate-50 p-2.5 rounded border border-slate-200">
                        Plot at least 2 state points to connect an HVAC process arrow.
                      </p>
                    ) : (
                      <>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              From Point
                            </label>
                            <select
                              value={procFrom}
                              onChange={(e) => setProcFrom(e.target.value)}
                              className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                            >
                              {points.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 mb-1">
                              To Point
                            </label>
                            <select
                              value={procTo}
                              onChange={(e) => setProcTo(e.target.value)}
                              className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                            >
                              {points.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Process Name
                          </label>
                          <input
                            type="text"
                            value={procLabel}
                            onChange={(e) => setProcLabel(e.target.value)}
                            placeholder="e.g. Cooling Coil, Sensible Heating"
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                          />
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            {['#0284c7', '#dc2626', '#059669', '#7c3aed', '#64748b'].map((c) => (
                              <button
                                key={c}
                                type="button"
                                onClick={() => setProcColor(c)}
                                className={`w-5 h-5 rounded-full border-2 ${
                                  procColor === c ? 'border-slate-900 scale-110' : 'border-white'
                                }`}
                                style={{ backgroundColor: c }}
                              />
                            ))}
                          </div>
                          <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={procDashed}
                              onChange={(e) => setProcDashed(e.target.checked)}
                              className="rounded text-sky-600"
                            />
                            Dashed
                          </label>
                        </div>

                        <button
                          type="submit"
                          className="w-full py-2 px-3 rounded-md bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition"
                        >
                          <GitBranch className="w-3.5 h-3.5" /> Add Process Arrow
                        </button>
                      </>
                    )}
                  </form>

                  {/* Active Process Cards */}
                  <div className="space-y-2 pt-2 border-t border-slate-200">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Active Processes ({computedProcesses.length})
                    </h3>
                    {computedProcesses.length === 0 ? (
                      <p className="text-xs text-slate-400 italic">No process lines yet.</p>
                    ) : (
                      computedProcesses.map((pr) => (
                        <div
                          key={pr.id}
                          className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: pr.color }}
                              />
                              <span className="text-xs font-semibold text-slate-800 truncate">
                                {pr.label}
                              </span>
                            </div>
                            <button
                              onClick={() => handleDeleteProcess(pr.id)}
                              className="text-slate-400 hover:text-rose-600 p-0.5"
                              title="Delete process"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {pr.from.name} → {pr.to.name}
                          </div>
                          <div className="grid grid-cols-2 gap-1 text-[11px] font-mono bg-white p-1.5 rounded border border-slate-200/70">
                            <span>ΔT: {pr.dT >= 0 ? '+' : ''}{pr.dT.toFixed(1)} °C</span>
                            <span>ΔW: {pr.dW >= 0 ? '+' : ''}{(pr.dW * 1000).toFixed(2)} g/kg</span>
                            <span>Δh: {pr.dH >= 0 ? '+' : ''}{pr.dH.toFixed(1)} kJ/kg</span>
                            <span className="font-semibold text-sky-700">
                              SHF: {pr.shf !== null ? pr.shf.toFixed(2) : '—'}
                            </span>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* TAB 3: CHART LAYERS */}
              {sidebarTab === 'layers' && (
                <div className="space-y-3">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Chart Curves & Annotations
                  </h2>
                  <div className="space-y-1.5">
                    {[
                      { key: 'grid', label: 'Dry Bulb & Moisture Grid', color: '#0d9488' },
                      { key: 'rh', label: 'Relative Humidity (10–100%)', color: '#0284c7' },
                      { key: 'wetBulb', label: 'Wet Bulb / Saturation Lines', color: '#0f766e' },
                      { key: 'enthalpy', label: 'Constant Enthalpy & Scale', color: '#334155' },
                      { key: 'specificVolume', label: 'Specific Volume (0.75–0.95)', color: '#c2410c' },
                      { key: 'shfScale', label: 'SHF Scale (0.36–1.00)', color: '#475569' },
                      { key: 'pointLabels', label: 'Plotted Point Callouts', color: '#dc2626' },
                      { key: 'processLabels', label: 'Process Delta Badges', color: '#0284c7' },
                    ].map((item) => (
                      <label
                        key={item.key}
                        className="flex items-center justify-between p-2 rounded-md border border-slate-200 hover:bg-slate-50 cursor-pointer transition"
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-sm"
                            style={{ backgroundColor: item.color }}
                          />
                          <span className="text-xs font-medium text-slate-700">{item.label}</span>
                        </div>
                        <input
                          type="checkbox"
                          checked={layers[item.key]}
                          onChange={(e) =>
                            setLayers((prev) => ({ ...prev, [item.key]: e.target.checked }))
                          }
                          className="rounded text-sky-600 focus:ring-sky-500"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {/* TAB 4: OPTIONAL CARRIER IMAGE OVERLAY & 3-POINT CALIBRATION */}
              {sidebarTab === 'overlay' && (
                <div className="space-y-3">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Custom Chart Image Overlay
                  </h2>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Optionally upload a PNG/JPG of your Carrier chart and click 3 reference points
                    to align pixel coordinates to Dry Bulb (-10 to 55°C) and Moisture Content
                    (0.000 to 0.033 kg/kg).
                  </p>

                  <label className="flex items-center justify-center gap-2 w-full py-2 px-3 rounded-md border-2 border-dashed border-slate-300 hover:border-sky-500 hover:bg-sky-50/50 text-xs font-medium text-slate-600 cursor-pointer transition">
                    <Upload className="w-4 h-4 text-sky-600" />
                    <span>{overlayImg ? 'Replace Chart Image' : 'Upload Carrier Image (PNG/JPG)'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleOverlayUpload}
                      className="hidden"
                    />
                  </label>

                  {overlayImg && (
                    <div className="space-y-3 pt-1">
                      <label className="flex items-center justify-between text-xs font-medium text-slate-700">
                        <span>Show Image Background</span>
                        <input
                          type="checkbox"
                          checked={overlayEnabled}
                          onChange={(e) => setOverlayEnabled(e.target.checked)}
                          className="rounded text-sky-600"
                        />
                      </label>

                      <div>
                        <div className="flex justify-between text-[11px] text-slate-600 mb-1">
                          <span>Image Opacity</span>
                          <span className="font-mono">{Math.round(overlayOpacity * 100)}%</span>
                        </div>
                        <input
                          type="range"
                          min="0.15"
                          max="1"
                          step="0.05"
                          value={overlayOpacity}
                          onChange={(e) => setOverlayOpacity(parseFloat(e.target.value))}
                          className="w-full accent-sky-600"
                        />
                      </div>

                      <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-slate-700">
                            3-Point Calibration
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setCalReady(false);
                              setCalStep(0);
                              setOverlayEnabled(true);
                            }}
                            className="text-[11px] font-medium text-sky-600 hover:underline"
                          >
                            {calStep !== null ? 'Restart' : 'Start Calibration'}
                          </button>
                        </div>

                        {calPoints.map((cp, idx) => (
                          <div
                            key={idx}
                            className={`p-1.5 rounded text-[11px] border ${
                              calStep === idx
                                ? 'bg-amber-50 border-amber-400 text-amber-900 font-semibold'
                                : 'bg-white border-slate-200 text-slate-600'
                            }`}
                          >
                            <div className="flex items-center justify-between mb-1">
                              <span>Point {idx + 1}: {cp.label}</span>
                              {calStep === idx && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-200 text-amber-900">
                                  Click Chart
                                </span>
                              )}
                            </div>
                            <div className="grid grid-cols-2 gap-1.5">
                              <input
                                type="number"
                                step="1"
                                value={cp.t}
                                onChange={(e) => {
                                  const v = parseFloat(e.target.value);
                                  if (Number.isFinite(v)) {
                                    setCalPoints((prev) =>
                                      prev.map((item, i) => (i === idx ? { ...item, t: v } : item))
                                    );
                                  }
                                }}
                                className="px-1.5 py-0.5 border border-slate-300 rounded font-mono text-[11px]"
                                title="Dry Bulb (°C)"
                              />
                              <input
                                type="number"
                                step="0.001"
                                value={cp.w}
                                onChange={(e) => {
                                  const v = parseFloat(e.target.value);
                                  if (Number.isFinite(v)) {
                                    setCalPoints((prev) =>
                                      prev.map((item, i) => (i === idx ? { ...item, w: v } : item))
                                    );
                                  }
                                }}
                                className="px-1.5 py-0.5 border border-slate-300 rounded font-mono text-[11px]"
                                title="Moisture Content (kg/kg)"
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </aside>
        )}

        {/* RIGHT COLUMN: CHART VIEWPORT + BOTTOM TABLE */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {/* CHART CANVAS VIEWPORT */}
          <div className="flex-1 relative bg-white overflow-hidden min-h-[260px]">
            {/* Calibration Banner */}
            {overlayEnabled && overlayImg && calStep !== null && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-full bg-amber-500 text-white text-xs font-semibold shadow-lg flex items-center gap-2">
                <Target className="w-4 h-4" />
                Click calibration Point {calStep + 1} ({calPoints[calStep].t}°C,{' '}
                {calPoints[calStep].w.toFixed(3)} kg/kg) on your uploaded chart
              </div>
            )}

            {/* Floating Live Readout Pill (Top-Left) */}
            <div className="absolute top-2.5 left-3 z-10 pointer-events-none">
              {hoverInfo ? (
                <div className="bg-slate-900/90 backdrop-blur-sm text-white px-3 py-2 rounded-lg shadow-md border border-slate-700 text-[11px] font-mono grid grid-cols-3 gap-x-3 gap-y-0.5">
                  <div>
                    <span className="text-slate-400">Tdb </span>
                    <span className="font-semibold text-sky-300">{hoverInfo.tDb.toFixed(1)}°C</span>
                  </div>
                  <div>
                    <span className="text-slate-400">W </span>
                    <span className="font-semibold text-emerald-300">{hoverInfo.W.toFixed(4)}</span>
                  </div>
                  <div>
                    <span className="text-slate-400">RH </span>
                    <span className="font-semibold text-amber-300">{hoverInfo.rh.toFixed(1)}%</span>
                  </div>
                  <div>
                    <span className="text-slate-400">Twb </span>
                    <span>{hoverInfo.twb.toFixed(1)}°C</span>
                  </div>
                  <div>
                    <span className="text-slate-400">Tdp </span>
                    <span>{hoverInfo.tdp.toFixed(1)}°C</span>
                  </div>
                  <div>
                    <span className="text-slate-400">h </span>
                    <span>{hoverInfo.h.toFixed(1)} kJ/kg</span>
                  </div>
                </div>
              ) : (
                <div className="bg-white/90 backdrop-blur-sm text-slate-500 px-2.5 py-1 rounded-md border border-slate-200 text-[11px]">
                  {interactionMode === 'plot'
                    ? 'Hover to inspect · Click inside chart to plot · Scroll to zoom'
                    : 'Drag to pan · Scroll to zoom'}
                </div>
              )}
            </div>

            {/* MAIN SVG PSYCHROMETRIC CHART */}
            <svg
              ref={svgRef}
              viewBox={`${view.panX} ${view.panY} ${vbW} ${vbH}`}
              preserveAspectRatio="xMidYMid meet"
              onWheel={handleWheel}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={() => {
                dragRef.current.active = false;
                setHoverInfo(null);
              }}
              className={`w-full h-full block ${
                calStep !== null
                  ? 'cursor-crosshair'
                  : interactionMode === 'pan'
                  ? 'cursor-grab active:cursor-grabbing'
                  : 'cursor-crosshair'
              }`}
            >
              <defs>
                <clipPath id="psychro-clip">
                  <path d={chartGeometry.clipPath} />
                </clipPath>
                {/* Dynamic arrow markers for each process color */}
                {Array.from(new Set(computedProcesses.map((p) => p.color))).map((col) => (
                  <marker
                    key={col}
                    id={`arrow-${col.replace('#', '')}`}
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill={col} />
                  </marker>
                ))}
              </defs>

              {/* Paper background */}
              <rect x="0" y="0" width={VB_W} height={VB_H} fill="#ffffff" />

              {/* Optional Uploaded Carrier Chart Background Image */}
              {overlayEnabled && overlayImg && (
                <image
                  href={overlayImg}
                  x="0"
                  y="0"
                  width={VB_W}
                  height={VB_H}
                  preserveAspectRatio="xMidYMid meet"
                  opacity={overlayOpacity}
                />
              )}

              {/* PROGRAMMATIC CARRIER SI PSYCHROMETRIC CHART */}
              {!(overlayEnabled && overlayImg && calReady) && (
                <g>
                  {/* Title Block (Top-Left, Carrier-inspired clean engineering typography) */}
                  <g transform="translate(88, 92)">
                    <rect
                      x="0"
                      y="-24"
                      width="116"
                      height="26"
                      rx="13"
                      fill="#0284c7"
                      opacity="0.12"
                    />
                    <text
                      x="58"
                      y="-7"
                      textAnchor="middle"
                      fontSize="13"
                      fontWeight="800"
                      letterSpacing="1.2"
                      fill="#0369a1"
                    >
                      SI METRIC
                    </text>
                    <text x="0" y="24" fontSize="22" fontWeight="800" fill="#0f172a">
                      PSYCHROMETRIC CHART
                    </text>
                    <text x="0" y="44" fontSize="13" fontWeight="600" fill="#334155">
                      NORMAL TEMPERATURES · SEA LEVEL
                    </text>
                    <text x="0" y="61" fontSize="11.5" fill="#64748b">
                      Barometric Pressure 101.325 kPa (ASHRAE Standard)
                    </text>
                    <text x="0" y="77" fontSize="10" fill="#94a3b8">
                      Below 0°C, properties are calculated over ice
                    </text>
                  </g>

                  {/* Soft interior fill */}
                  <path d={chartGeometry.clipPath} fill="#f8fafc" />

                  {/* CLIPPED INTERIOR CURVES & GRIDS */}
                  <g clipPath="url(#psychro-clip)">
                    {/* Dry Bulb & Moisture Content Grid */}
                    {layers.grid && (
                      <g>
                        {chartGeometry.dbLines.map((l) => (
                          <line
                            key={`db-${l.t}`}
                            x1={l.x}
                            y1={l.y1}
                            x2={l.x}
                            y2={l.y2}
                            stroke={l.major ? '#0d9488' : '#99f6e4'}
                            strokeWidth={l.major ? 0.9 : 0.5}
                            opacity={l.major ? 0.65 : 0.75}
                          />
                        ))}
                        {chartGeometry.wLines.map((l, idx) => (
                          <line
                            key={`w-${idx}`}
                            x1={l.x1}
                            y1={l.y}
                            x2={l.x2}
                            y2={l.y}
                            stroke={l.major ? '#0d9488' : '#99f6e4'}
                            strokeWidth={l.major ? 0.9 : 0.5}
                            opacity={l.major ? 0.65 : 0.75}
                          />
                        ))}
                      </g>
                    )}

                    {/* Constant Enthalpy Lines */}
                    {layers.enthalpy && (
                      <g>
                        {chartGeometry.hLines.map((l) => (
                          <line
                            key={`h-${l.h}`}
                            x1={l.x1}
                            y1={l.y1}
                            x2={l.x2}
                            y2={l.y2}
                            stroke="#475569"
                            strokeWidth={l.h % 10 === 0 ? 0.85 : 0.45}
                            opacity={l.h % 10 === 0 ? 0.55 : 0.3}
                          />
                        ))}
                      </g>
                    )}

                    {/* Wet Bulb Temperature Lines */}
                    {layers.wetBulb && (
                      <g>
                        {chartGeometry.wbLines.map((l) => (
                          <path
                            key={`wb-${l.twb}`}
                            d={l.d}
                            fill="none"
                            stroke={l.major ? '#0f766e' : '#5eead4'}
                            strokeWidth={l.major ? 1.0 : 0.45}
                            strokeDasharray={l.major ? 'none' : '2,2'}
                            opacity={l.major ? 0.72 : 0.5}
                          />
                        ))}
                      </g>
                    )}

                    {/* Constant Specific Volume Lines (0.75 - 0.95 m³/kg) */}
                    {layers.specificVolume && (
                      <g>
                        {chartGeometry.vLines.map((l) => (
                          <g key={`v-${l.v}`}>
                            <path
                              d={l.d}
                              fill="none"
                              stroke="#ea580c"
                              strokeWidth="1.25"
                              strokeDasharray="6,3"
                              opacity="0.75"
                            />
                            <text
                              x={l.midX + 4}
                              y={l.midY - 4}
                              fontSize="10"
                              fontWeight="700"
                              fill="#c2410c"
                              transform={`rotate(-72, ${l.midX + 4}, ${l.midY - 4})`}
                            >
                              {l.v.toFixed(2)} m³/kg
                            </text>
                          </g>
                        ))}
                      </g>
                    )}

                    {/* Relative Humidity Curves (10% to 90%) */}
                    {layers.rh && (
                      <g>
                        {chartGeometry.rhCurves.map((c) => (
                          <g key={`rh-${c.rh}`}>
                            <path
                              d={c.d}
                              fill="none"
                              stroke="#0284c7"
                              strokeWidth={c.rh === 50 ? 1.45 : 1.05}
                              opacity="0.82"
                            />
                            <text
                              x={c.labelX}
                              y={c.labelY - 3}
                              fontSize="9.5"
                              fontWeight="700"
                              fill="#0369a1"
                              textAnchor="middle"
                              transform={`rotate(${c.angle.toFixed(1)}, ${c.labelX}, ${c.labelY - 3})`}
                            >
                              {c.rh}%
                            </text>
                          </g>
                        ))}
                      </g>
                    )}

                    {/* SHF Reference Pivot Bullseye (24°C, 50% RH) */}
                    {layers.shfScale && (
                      <g opacity="0.7">
                        <circle
                          cx={tToX(SHF_REF_T)}
                          cy={wToY(SHF_REF_W)}
                          r="6"
                          fill="none"
                          stroke="#334155"
                          strokeWidth="1.1"
                        />
                        <circle cx={tToX(SHF_REF_T)} cy={wToY(SHF_REF_W)} r="2" fill="#334155" />
                      </g>
                    )}
                  </g>

                  {/* OUTER BOUNDARY (Saturation Curve + Right + Bottom + Top Segment) */}
                  <path
                    d={chartGeometry.clipPath}
                    fill="none"
                    stroke="#0f172a"
                    strokeWidth="1.6"
                  />
                  {layers.rh && (
                    <path
                      d={chartGeometry.satPath}
                      fill="none"
                      stroke="#0369a1"
                      strokeWidth="2.1"
                    />
                  )}

                  {/* WET BULB LABELS ALONG SATURATION CURVE */}
                  {layers.wetBulb && (
                    <g>
                      {chartGeometry.wbLines
                        .filter((l) => l.major && l.twb >= -5 && l.twb <= 30)
                        .map((l) => (
                          <text
                            key={`wbl-${l.twb}`}
                            x={l.xSat - 6}
                            y={l.ySat - 5}
                            textAnchor="end"
                            fontSize="10"
                            fontWeight="700"
                            fill="#0f766e"
                          >
                            {l.twb}°
                          </text>
                        ))}
                      <text
                        x={tToX(5)}
                        y={wToY(satHumidityRatio(5)) - 22}
                        fontSize="10.5"
                        fontWeight="700"
                        fill="#0f766e"
                        transform={`rotate(-25, ${tToX(5)}, ${wToY(satHumidityRatio(5)) - 22})`}
                      >
                        Wet Bulb / Saturation Temp °C
                      </text>
                    </g>
                  )}

                  {/* ANGLED ENTHALPY SCALE ALONG SATURATION BOUNDARY */}
                  {layers.enthalpy && (
                    <g>
                      <path
                        d={chartGeometry.enthalpyRulerPath}
                        fill="none"
                        stroke="#334155"
                        strokeWidth="1.2"
                      />
                      {chartGeometry.hScaleTicks.map((tk) => (
                        <g key={`htk-${tk.h}`}>
                          <line
                            x1={tk.x1}
                            y1={tk.y1}
                            x2={tk.sx}
                            y2={tk.sy}
                            stroke="#64748b"
                            strokeWidth="0.7"
                            strokeDasharray="2,2"
                          />
                          <circle cx={tk.sx} cy={tk.sy} r="1.5" fill="#334155" />
                          <text
                            x={tk.lx}
                            y={tk.ly + 3}
                            textAnchor="middle"
                            fontSize="9.5"
                            fontWeight="700"
                            fill="#1e293b"
                          >
                            {tk.h}
                          </text>
                        </g>
                      ))}
                      <text
                        x={tToX(16) - 64}
                        y={wToY(satHumidityRatio(16)) - 76}
                        fontSize="11"
                        fontWeight="700"
                        fill="#334155"
                        transform={`rotate(-54, ${tToX(16) - 64}, ${
                          wToY(satHumidityRatio(16)) - 76
                        })`}
                      >
                        Enthalpy at Saturation (kJ/kg Dry Air)
                      </text>
                    </g>
                  )}

                  {/* X-AXIS: DRY BULB TEMPERATURE (-10 to 55°C) */}
                  <g>
                    {chartGeometry.dbLines
                      .filter((l) => l.major)
                      .map((l) => (
                        <g key={`xl-${l.t}`}>
                          <line
                            x1={l.x}
                            y1={wToY(0)}
                            x2={l.x}
                            y2={wToY(0) + 6}
                            stroke="#0f172a"
                            strokeWidth="1.2"
                          />
                          <text
                            x={l.x}
                            y={wToY(0) + 19}
                            textAnchor="middle"
                            fontSize="11"
                            fontWeight="700"
                            fill="#0f172a"
                          >
                            {l.t}
                          </text>
                        </g>
                      ))}
                    <text
                      x={MARGIN.left + PLOT_W / 2}
                      y={wToY(0) + 42}
                      textAnchor="middle"
                      fontSize="12.5"
                      fontWeight="700"
                      fill="#0f172a"
                    >
                      Dry Bulb Temperature (°C)
                    </text>

                    {/* Specific volume bottom axis markers */}
                    {layers.specificVolume &&
                      chartGeometry.vLines
                        .filter((v) => v.v <= 0.9)
                        .map((v) => (
                          <text
                            key={`vb-${v.v}`}
                            x={v.labelX}
                            y={wToY(0) + 56}
                            textAnchor="middle"
                            fontSize="10"
                            fontWeight="700"
                            fill="#c2410c"
                          >
                            {v.v.toFixed(2)} m³/kg
                          </text>
                        ))}
                  </g>

                  {/* Y-AXIS (RIGHT): MOISTURE CONTENT (0.000 to 0.033 kg/kg) */}
                  <g>
                    {chartGeometry.wLines.map((l, idx) => (
                      <g key={`yl-${idx}`}>
                        <line
                          x1={tToX(T_MAX)}
                          y1={l.y}
                          x2={tToX(T_MAX) + (l.major ? 6 : 3.5)}
                          y2={l.y}
                          stroke="#0f172a"
                          strokeWidth={l.major ? 1.1 : 0.7}
                        />
                        <text
                          x={tToX(T_MAX) + 9}
                          y={l.y + 3.2}
                          fontSize={l.major ? '10' : '8.8'}
                          fontWeight={l.major ? '700' : '500'}
                          fill="#0f172a"
                        >
                          {l.w.toFixed(3)}
                        </text>
                      </g>
                    ))}
                    <text
                      x={tToX(T_MAX) + 52}
                      y={MARGIN.top + PLOT_H / 2}
                      textAnchor="middle"
                      fontSize="11.5"
                      fontWeight="700"
                      fill="#0f172a"
                      transform={`rotate(-90, ${tToX(T_MAX) + 52}, ${MARGIN.top + PLOT_H / 2})`}
                    >
                      Moisture Content (kg/kg Dry Air)
                    </text>
                  </g>

                  {/* FAR-RIGHT SENSIBLE HEAT FACTOR (SHF) SCALE (0.36 to 1.00) */}
                  {layers.shfScale && (
                    <g>
                      <line
                        x1={tToX(T_MAX) + 74}
                        y1={chartGeometry.shfItems[chartGeometry.shfItems.length - 1].y}
                        x2={tToX(T_MAX) + 74}
                        y2={chartGeometry.shfItems[0].y}
                        stroke="#334155"
                        strokeWidth="1.2"
                      />
                      {chartGeometry.shfItems.map((it) => (
                        <g key={`shf-${it.shf}`}>
                          <line
                            x1={tToX(T_MAX) + 74}
                            y1={it.y}
                            x2={tToX(T_MAX) + 80}
                            y2={it.y}
                            stroke="#334155"
                            strokeWidth="1"
                          />
                          <text
                            x={tToX(T_MAX) + 84}
                            y={it.y + 3.2}
                            fontSize="9.5"
                            fontWeight="600"
                            fill="#334155"
                          >
                            {it.shf.toFixed(2)}
                          </text>
                        </g>
                      ))}
                      <text
                        x={tToX(T_MAX) + 114}
                        y={MARGIN.top + PLOT_H * 0.44}
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight="700"
                        fill="#334155"
                        transform={`rotate(-90, ${tToX(T_MAX) + 114}, ${
                          MARGIN.top + PLOT_H * 0.44
                        })`}
                      >
                        Sensible Heat Factor (SHF)
                      </text>
                    </g>
                  )}
                </g>
              )}

              {/* CALIBRATION MARKERS WHEN OVERLAY MODE IS ACTIVE */}
              {overlayEnabled && overlayImg && calStep !== null && (
                <g data-export-ignore="true">
                  {calPoints.map((cp, idx) => (
                    <g key={`cal-${idx}`}>
                      <circle
                        cx={cp.px}
                        cy={cp.py}
                        r="7"
                        fill={calStep === idx ? '#f59e0b' : '#0284c7'}
                        opacity="0.85"
                        stroke="#ffffff"
                        strokeWidth="2"
                      />
                      <text
                        x={cp.px + 10}
                        y={cp.py + 4}
                        fontSize="11"
                        fontWeight="700"
                        fill="#0f172a"
                      >
                        C{idx + 1} ({cp.t}°C, {cp.w.toFixed(3)})
                      </text>
                    </g>
                  ))}
                </g>
              )}

              {/* HVAC PROCESS LINES & ARROWS */}
              <g>
                {computedProcesses.map((pr) => {
                  const p1 = mapTWToXY(pr.from.tDb, pr.from.W);
                  const p2 = mapTWToXY(pr.to.tDb, pr.to.W);
                  const midX = (p1.x + p2.x) / 2;
                  const midY = (p1.y + p2.y) / 2;
                  // Shorten slightly so arrowhead stops cleanly at point border
                  const dx = p2.x - p1.x;
                  const dy = p2.y - p1.y;
                  const len = Math.hypot(dx, dy) || 1;
                  const x2Trim = p2.x - (dx / len) * 9;
                  const y2Trim = p2.y - (dy / len) * 9;

                  return (
                    <g key={pr.id}>
                      <line
                        x1={p1.x}
                        y1={p1.y}
                        x2={x2Trim}
                        y2={y2Trim}
                        stroke={pr.color}
                        strokeWidth="2.6"
                        strokeDasharray={pr.dashed ? '6,4' : 'none'}
                        markerEnd={`url(#arrow-${pr.color.replace('#', '')})`}
                      />
                      {layers.processLabels && len > 45 && (
                        <g transform={`translate(${midX}, ${midY - 12})`}>
                          <rect
                            x="-56"
                            y="-11"
                            width="112"
                            height="20"
                            rx="5"
                            fill="#ffffff"
                            stroke={pr.color}
                            strokeWidth="1"
                            opacity="0.95"
                          />
                          <text
                            x="0"
                            y="2.5"
                            textAnchor="middle"
                            fontSize="9.5"
                            fontWeight="700"
                            fill={pr.color}
                          >
                            Δh {pr.dH >= 0 ? '+' : ''}
                            {pr.dH.toFixed(1)} · SHF {pr.shf !== null ? pr.shf.toFixed(2) : '—'}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>

              {/* LIVE HOVER CROSSHAIRS (Ignored in SVG/PNG Export) */}
              {hoverInfo && (
                <g data-export-ignore="true" pointerEvents="none">
                  <line
                    x1={hoverInfo.svgX}
                    y1={MARGIN.top}
                    x2={hoverInfo.svgX}
                    y2={wToY(0)}
                    stroke="#0284c7"
                    strokeWidth="1"
                    strokeDasharray="4,3"
                    opacity="0.75"
                  />
                  <line
                    x1={MARGIN.left}
                    y1={hoverInfo.svgY}
                    x2={tToX(T_MAX)}
                    y2={hoverInfo.svgY}
                    stroke="#0284c7"
                    strokeWidth="1"
                    strokeDasharray="4,3"
                    opacity="0.75"
                  />
                  <circle
                    cx={hoverInfo.svgX}
                    cy={hoverInfo.svgY}
                    r="4.5"
                    fill="#0284c7"
                    stroke="#ffffff"
                    strokeWidth="1.5"
                  />
                </g>
              )}

              {/* PLOTTED STATE POINTS */}
              <g>
                {points.map((pt) => {
                  const pos = mapTWToXY(pt.tDb, pt.W);
                  const isSel = selectedPointId === pt.id;
                  return (
                    <g
                      key={pt.id}
                      className="cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedPointId(pt.id);
                      }}
                    >
                      {isSel && (
                        <circle
                          cx={pos.x}
                          cy={pos.y}
                          r="11"
                          fill={pt.color}
                          opacity="0.22"
                        />
                      )}
                      <circle
                        cx={pos.x}
                        cy={pos.y}
                        r={isSel ? 6.5 : 5.5}
                        fill={pt.color}
                        stroke="#ffffff"
                        strokeWidth="2"
                      />
                      {layers.pointLabels && (
                        <g transform={`translate(${pos.x + 9}, ${pos.y - 8})`}>
                          <rect
                            x="-2"
                            y="-11"
                            width={Math.max(46, pt.name.length * 6.4 + 10)}
                            height="16"
                            rx="4"
                            fill="#ffffff"
                            stroke={pt.color}
                            strokeWidth="1"
                            opacity="0.93"
                          />
                          <text
                            x="3"
                            y="0.5"
                            fontSize="10"
                            fontWeight="700"
                            fill="#0f172a"
                          >
                            {pt.name}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>
            </svg>
          </div>

          {/* BOTTOM PANEL: STATE POINTS & PROCESSES TABLE */}
          <section className="bg-white border-t border-slate-200 shrink-0 flex flex-col">
            <div className="flex items-center justify-between px-3 py-1.5 bg-slate-50 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setBottomTab('points');
                    setBottomOpen(true);
                  }}
                  className={`px-2.5 py-1 rounded text-xs font-semibold transition ${
                    bottomTab === 'points'
                      ? 'bg-white text-sky-700 shadow-sm border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  State Points ({points.length})
                </button>
                <button
                  onClick={() => {
                    setBottomTab('processes');
                    setBottomOpen(true);
                  }}
                  className={`px-2.5 py-1 rounded text-xs font-semibold transition ${
                    bottomTab === 'processes'
                      ? 'bg-white text-sky-700 shadow-sm border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  HVAC Processes ({computedProcesses.length})
                </button>
              </div>
              <button
                onClick={() => setBottomOpen((o) => !o)}
                className="p-1 rounded hover:bg-slate-200 text-slate-500 transition"
                title={bottomOpen ? 'Collapse Table' : 'Expand Table'}
              >
                {bottomOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
              </button>
            </div>

            {bottomOpen && (
              <div className="max-h-48 overflow-auto">
                {bottomTab === 'points' ? (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 sticky top-0 text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3 font-semibold">Point</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Dry Bulb (°C)</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Wet Bulb (°C)</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Dew Point (°C)</th>
                        <th className="py-2 px-2.5 font-semibold text-right">RH (%)</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Moisture (kg/kg)</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Enthalpy (kJ/kg)</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Sp. Vol (m³/kg)</th>
                        <th className="py-2 px-3 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {points.length === 0 ? (
                        <tr>
                          <td colSpan="9" className="py-6 text-center text-slate-400">
                            No state points plotted. Click anywhere on the chart or use the sidebar
                            to add a point.
                          </td>
                        </tr>
                      ) : (
                        points.map((pt) => {
                          const isSel = selectedPointId === pt.id;
                          return (
                            <tr
                              key={pt.id}
                              onClick={() => setSelectedPointId(pt.id)}
                              className={`cursor-pointer transition ${
                                isSel ? 'bg-sky-50/80' : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="py-2 px-3 font-medium text-slate-800 whitespace-nowrap">
                                <div className="flex items-center gap-2">
                                  <span
                                    className="w-2.5 h-2.5 rounded-full shrink-0"
                                    style={{ backgroundColor: pt.color }}
                                  />
                                  <span>{pt.name}</span>
                                </div>
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono">{pt.tDb.toFixed(2)}</td>
                              <td className="py-2 px-2.5 text-right font-mono">{pt.twb.toFixed(2)}</td>
                              <td className="py-2 px-2.5 text-right font-mono">{pt.tdp.toFixed(2)}</td>
                              <td className="py-2 px-2.5 text-right font-mono">{pt.rh.toFixed(1)}</td>
                              <td className="py-2 px-2.5 text-right font-mono">{pt.W.toFixed(5)}</td>
                              <td className="py-2 px-2.5 text-right font-mono">{pt.h.toFixed(2)}</td>
                              <td className="py-2 px-2.5 text-right font-mono">{pt.v.toFixed(4)}</td>
                              <td className="py-2 px-3 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleStartEdit(pt);
                                    }}
                                    className="p-1 rounded hover:bg-sky-100 text-slate-500 hover:text-sky-700 transition"
                                    title="Edit point"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeletePoint(pt.id);
                                    }}
                                    className="p-1 rounded hover:bg-rose-100 text-slate-500 hover:text-rose-600 transition"
                                    title="Delete point"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 sticky top-0 text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3 font-semibold">Process</th>
                        <th className="py-2 px-2.5 font-semibold">Path</th>
                        <th className="py-2 px-2.5 font-semibold text-right">ΔT (°C)</th>
                        <th className="py-2 px-2.5 font-semibold text-right">ΔW (kg/kg)</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Δh (kJ/kg)</th>
                        <th className="py-2 px-2.5 font-semibold text-right">Δh Sensible</th>
                        <th className="py-2 px-2.5 font-semibold text-right">SHF</th>
                        <th className="py-2 px-3 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {computedProcesses.length === 0 ? (
                        <tr>
                          <td colSpan="8" className="py-6 text-center text-slate-400">
                            No HVAC processes defined. Open the Process tab in the sidebar to
                            connect two points.
                          </td>
                        </tr>
                      ) : (
                        computedProcesses.map((pr) => (
                          <tr key={pr.id} className="hover:bg-slate-50">
                            <td className="py-2 px-3 font-medium text-slate-800 whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: pr.color }}
                                />
                                {pr.label}
                              </div>
                            </td>
                            <td className="py-2 px-2.5 text-slate-600 whitespace-nowrap">
                              {pr.from.name} → {pr.to.name}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono">
                              {pr.dT >= 0 ? '+' : ''}
                              {pr.dT.toFixed(2)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono">
                              {pr.dW >= 0 ? '+' : ''}
                              {pr.dW.toFixed(5)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono">
                              {pr.dH >= 0 ? '+' : ''}
                              {pr.dH.toFixed(2)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono">
                              {pr.dHs >= 0 ? '+' : ''}
                              {pr.dHs.toFixed(2)}
                            </td>
                            <td className="py-2 px-2.5 text-right font-mono font-semibold text-sky-700">
                              {pr.shf !== null ? pr.shf.toFixed(3) : '—'}
                            </td>
                            <td className="py-2 px-3 text-right">
                              <button
                                onClick={() => handleDeleteProcess(pr.id)}
                                className="p-1 rounded hover:bg-rose-100 text-slate-500 hover:text-rose-600 transition"
                                title="Delete process"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </section>
        </main>
      </div>

      {/* TOAST NOTIFICATION */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 bg-slate-900 text-white text-xs font-medium px-3.5 py-2 rounded-lg shadow-lg border border-slate-700 animate-fade-in">
          {toast}
        </div>
      )}
    </div>
  );
}