(() => {
  'use strict';

  const STORAGE_KEY = 'body_autopilot_v2';
  const TRAIN_STORAGE_KEY = 'body_autopilot_train_v1';
  const TEMPLATE_STORAGE_KEY = 'body_autopilot_templates_v1';
  const CLOUD_API_URL = '/api/state';
  const MMC_CONFIG_DEBOUNCE_MS = 400;
  const KCAL_PER_KG = 7700;

  const DEFAULT_MMC_CONFIG = Object.freeze({
    kStrict: 2.5,
    maxExceedPct: 20,
    maxLogJerk: 0.45,
    phaseOrder: 'con_first',
    velocityThreshold: 0.7,
    velocitySensitivity: 1,
    restLightStyle: 'resting_dim',
  });

  const SCHEDULE_LABELS = {
    immediate: '儲存時立即計算',
    daily_22: '每日 22:00 自動整理',
    every_3_days: '每 3 天自動整理',
    weekly_sun: '每週日 21:00 自動整理',
    manual_only: '僅手動整理',
  };

  const AI_DEFAULTS = {
    demo: {
      label: '本機字典',
      baseUrl: '',
      model: 'local-taiwan-food-parser',
    },
    gemini: {
      label: 'Gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-2.5-flash',
    },
    openai: {
      label: 'OpenAI-Compatible',
      baseUrl: 'http://127.0.0.1:8080/v1',
      model: 'gpt-4o-mini',
    },
  };

  // Common Taiwanese外食/超商 dictionary (kcal, protein g)
  const TAIWAN_FOOD_DB = [
    { keys: ['雞腿便當', '滷雞腿便當', '炸雞腿便當'], name: '雞腿便當', kcal: 820, protein: 34, hasRice: true },
    { keys: ['排骨便當'], name: '排骨便當', kcal: 840, protein: 32, hasRice: true },
    { keys: ['雞胸便當', '水煮餐', '健康餐盒', '舒肥便當'], name: '健康減脂餐盒', kcal: 560, protein: 38, hasRice: true },
    { keys: ['控肉便當', '焢肉便當'], name: '控肉便當', kcal: 910, protein: 28, hasRice: true },
    { keys: ['鯖魚便當', '鮭魚便當', '魚排便當'], name: '魚排便當', kcal: 690, protein: 35, hasRice: true },
    { keys: ['滷肉飯', '魯肉飯'], name: '滷肉飯', kcal: 460, protein: 14, hasRice: true },
    { keys: ['雞肉飯'], name: '嘉義雞肉飯', kcal: 420, protein: 20, hasRice: true },
    { keys: ['牛肉麵'], name: '紅燒牛肉麵', kcal: 680, protein: 34 },
    { keys: ['乾麵', '麻醬麵', '陽春麵'], name: '麵食', kcal: 450, protein: 13 },
    { keys: ['水餃'], name: '水餃 (10顆)', kcal: 560, protein: 22 },
    { keys: ['鍋貼'], name: '鍋貼 (10顆)', kcal: 720, protein: 22 },
    { keys: ['石頭火鍋', '火鍋', '涮涮鍋'], name: '個人火鍋', kcal: 780, protein: 46 },
    { keys: ['牛肉盤', '梅花豬', '肉盤'], name: '火鍋肉盤', kcal: 340, protein: 28 },
    { keys: ['菜盤', '綜合蔬菜'], name: '蔬菜盤', kcal: 140, protein: 6 },
    { keys: ['冬粉'], name: '冬粉', kcal: 140, protein: 0 },
    { keys: ['舒肥雞胸肉', '雞胸肉', '嫩雞胸'], name: '舒肥雞胸肉', kcal: 135, protein: 26 },
    { keys: ['茶葉蛋', '水煮蛋', '溫泉蛋', '荷包蛋', '蛋'], name: '蛋', kcal: 75, protein: 7 },
    { keys: ['無糖豆漿', '黑豆漿'], name: '無糖豆漿', kcal: 130, protein: 14 },
    { keys: ['豆漿'], name: '微糖豆漿', kcal: 185, protein: 13 },
    { keys: ['無糖拿鐵', '冰拿鐵', '熱拿鐵', '拿鐵'], name: '無糖拿鐵', kcal: 145, protein: 8 },
    { keys: ['美式咖啡', '黑咖啡', '無糖綠', '無糖烏龍', '無糖茶'], name: '無糖茶／黑咖啡', kcal: 5, protein: 0 },
    { keys: ['珍奶', '珍珠奶茶', '波霸奶茶'], name: '珍珠奶茶', kcal: 520, protein: 6 },
    { keys: ['奶茶', '鮮奶茶'], name: '鮮奶茶', kcal: 240, protein: 6 },
    { keys: ['乳清蛋白', '高蛋白', '乳清'], name: '乳清蛋白飲', kcal: 125, protein: 24 },
    { keys: ['蛋白棒'], name: '蛋白棒', kcal: 210, protein: 20 },
    { keys: ['地瓜', '烤地瓜'], name: '烤地瓜', kcal: 170, protein: 2 },
    { keys: ['御飯糰', '三角飯糰', '飯糰'], name: '三角飯糰', kcal: 215, protein: 6 },
    { keys: ['雞肉沙拉', '凱薩沙拉', '沙拉'], name: '雞肉沙拉', kcal: 240, protein: 21 },
    { keys: ['燕麥片', '麥片', '優格', '希臘優格'], name: '希臘優格／燕麥', kcal: 180, protein: 14 },
    { keys: ['吐司', '蛋餅'], name: '蛋餅／吐司', kcal: 310, protein: 11 },
    { keys: ['鐵板麵'], name: '早餐鐵板麵', kcal: 540, protein: 14 },
    { keys: ['大麥克', '漢堡'], name: '漢堡', kcal: 530, protein: 25 },
    { keys: ['鹽酥雞', '鹹酥雞', '雞排'], name: '炸雞排／鹽酥雞', kcal: 610, protein: 32 },
    { keys: ['滷味'], name: '加熱滷味', kcal: 520, protein: 28 },
    { keys: ['白飯', '飯'], name: '白飯', kcal: 280, protein: 5, hasRice: true },
    { keys: ['芭樂', '蘋果', '香蕉', '水果'], name: '水果一份', kcal: 85, protein: 1 },
  ];

  // ---------- Date & Math Utilities ----------
  function getLocalDateKey(offsetDays = 0) {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function formatShortDate(dateKey) {
    const [, m, d] = dateKey.split('-');
    return `${Number(m)}/${Number(d)}`;
  }

  function formatTimestamp(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${m}/${day} ${hh}:${mm}`;
  }

  function clamp(num, min, max) {
    return Math.min(max, Math.max(min, num));
  }

  function roundTo(num, step) {
    return Math.round(num / step) * step;
  }

  function createId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function sanitizeMmcConfig(raw, base = DEFAULT_MMC_CONFIG) {
    const fallback = base && typeof base === 'object' ? base : DEFAULT_MMC_CONFIG;
    const src = raw && typeof raw === 'object' ? raw : {};
    const numOr = (val, min, max, fb) => {
      if (val === null || val === undefined || val === '' || typeof val === 'boolean') return fb;
      const n = Number(val);
      if (!Number.isFinite(n)) return fb;
      return clamp(n, min, max);
    };
    const kStrict = Math.round(numOr(src.kStrict, 1.5, 4.0, fallback.kStrict) * 100) / 100;
    const maxExceedPct = Math.round(numOr(src.maxExceedPct, 10, 40, fallback.maxExceedPct));
    const maxLogJerk = Math.round(numOr(src.maxLogJerk, 0.15, 1.0, fallback.maxLogJerk) * 100) / 100;
    const phaseOrder = src.phaseOrder === 'ecc_first' || src.phaseOrder === 'con_first'
      ? src.phaseOrder
      : (fallback.phaseOrder === 'ecc_first' ? 'ecc_first' : 'con_first');
    // Velocity threshold (m/s) replaced the legacy accelThreshold (m/s²): the units
    // are incompatible, so stored legacy values are intentionally NOT reused.
    const fbVel = Number.isFinite(Number(fallback.velocityThreshold))
      ? clamp(Number(fallback.velocityThreshold), 0.1, 1.5)
      : DEFAULT_MMC_CONFIG.velocityThreshold;
    const velocityThreshold = Math.round(numOr(src.velocityThreshold, 0.1, 1.5, fbVel) * 20) / 20;
    const rawSens = Number(src.velocitySensitivity);
    const velocitySensitivity = Number.isFinite(rawSens)
      ? Math.round(clamp(rawSens, 1, 5))
      : (Number.isFinite(Number(fallback.velocitySensitivity))
        ? Math.round(clamp(Number(fallback.velocitySensitivity), 1, 5))
        : DEFAULT_MMC_CONFIG.velocitySensitivity);
    const restLightStyle = src.restLightStyle === 'resting_off' || src.restLightStyle === 'resting_dim'
      ? src.restLightStyle
      : (fallback.restLightStyle === 'resting_off' ? 'resting_off' : 'resting_dim');
    return { kStrict, maxExceedPct, maxLogJerk, phaseOrder, velocityThreshold, velocitySensitivity, restLightStyle };
  }

  function sanitizeTemplates(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { barpath: null, mmc: null };
    }
    return {
      barpath: raw.barpath && typeof raw.barpath === 'object' && !Array.isArray(raw.barpath) ? raw.barpath : null,
      mmc: raw.mmc && typeof raw.mmc === 'object' && !Array.isArray(raw.mmc) ? raw.mmc : null,
    };
  }

  function isDefaultMmcConfig(cfg) {
    const c = sanitizeMmcConfig(cfg);
    return (
      c.kStrict === DEFAULT_MMC_CONFIG.kStrict &&
      c.maxExceedPct === DEFAULT_MMC_CONFIG.maxExceedPct &&
      c.maxLogJerk === DEFAULT_MMC_CONFIG.maxLogJerk &&
      c.phaseOrder === DEFAULT_MMC_CONFIG.phaseOrder &&
      c.velocityThreshold === DEFAULT_MMC_CONFIG.velocityThreshold &&
      c.velocitySensitivity === DEFAULT_MMC_CONFIG.velocitySensitivity &&
      c.restLightStyle === DEFAULT_MMC_CONFIG.restLightStyle
    );
  }

  // ---------- Default & Seed Dataset ----------
  function createDefaultSettings() {
    return {
      heightCm: 175,
      targetWeeklyLossKg: 0.4,
      weeklyKcalBudget: 13300,
      dailyProteinFloor: 130,
      weeklyTrainingTarget: 3,
      dailyStepTarget: 8000,
      scheduleCadence: 'immediate',
      aiProvider: 'demo',
      aiBaseUrl: AI_DEFAULTS.demo.baseUrl,
      aiModel: AI_DEFAULTS.demo.model,
      aiApiKey: '',
      aiTemperature: 0.2,
      mmcConfig: { ...DEFAULT_MMC_CONFIG },
    };
  }

  function createDemoState(existingSettings = null) {
    const todayKey = getLocalDateKey(0);
    // Realistic BMI ~25 (175cm, 76.7kg -> ~75.5kg over 21 days with realistic water fluctuations)
    const seedSeries = [
      { offset: -20, weight: 76.7, kcal: 1940, protein: 132, trained: true, stepsMet: true, meal: '健康餐盒、無糖豆漿' },
      { offset: -19, weight: 76.5, kcal: 1860, protein: 136, trained: false, stepsMet: true, meal: '雞腿便當飯吃一半、茶葉蛋兩顆' },
      { offset: -18, weight: 76.8, kcal: 2150, protein: 124, trained: false, stepsMet: false, meal: '紅燒牛肉麵、滷味小菜' },
      { offset: -17, weight: 76.4, kcal: 1820, protein: 141, trained: true, stepsMet: true, meal: '舒肥雞胸肉、地瓜、乳清蛋白' },
      { offset: -16, weight: 76.2, kcal: 1880, protein: 134, trained: false, stepsMet: true, meal: '魚排便當、無糖拿鐵' },
      { offset: -15, weight: 76.3, kcal: 1790, protein: 138, trained: true, stepsMet: true, meal: '7-11 雞胸沙拉、無糖豆漿' },
      { offset: -14, weight: 76.1, kcal: 2040, protein: 128, trained: false, stepsMet: true, meal: '聚餐鍋物、蔬菜盤' },
      { offset: -13, weight: 76.4, kcal: 1850, protein: 135, trained: true, stepsMet: true, meal: '健康減脂餐盒、茶葉蛋兩顆' },
      { offset: -12, weight: 76.0, kcal: 1890, protein: 133, trained: false, stepsMet: true, meal: '雞腿便當飯吃一半、無糖綠' },
      { offset: -11, weight: 75.9, kcal: 1840, protein: 142, trained: true, stepsMet: true, meal: '舒肥雞胸肉、乳清蛋白、三角飯糰' },
      { offset: -10, weight: 76.1, kcal: 1960, protein: 131, trained: false, stepsMet: false, meal: '加熱滷味、無糖豆漿' },
      { offset: -9, weight: 75.8, kcal: 1830, protein: 137, trained: false, stepsMet: true, meal: '魚排便當、無糖拿鐵' },
      { offset: -8, weight: 75.7, kcal: 1910, protein: 134, trained: true, stepsMet: true, meal: '雞肉飯、舒肥雞胸肉、茶葉蛋' },
      { offset: -7, weight: 75.9, kcal: 2120, protein: 126, trained: false, stepsMet: true, meal: '石頭火鍋聚餐、冬粉、蔬菜盤' },
      { offset: -6, weight: 76.1, kcal: 1780, protein: 139, trained: true, stepsMet: true, meal: '7-11 舒肥雞胸肉、地瓜、無糖豆漿' },
      { offset: -5, weight: 75.7, kcal: 1860, protein: 136, trained: false, stepsMet: true, meal: '健康減脂餐盒、無糖拿鐵' },
      { offset: -4, weight: 75.5, kcal: 1890, protein: 132, trained: true, stepsMet: true, meal: '雞腿便當飯吃一半、茶葉蛋兩顆' },
      { offset: -3, weight: 75.6, kcal: 1930, protein: 135, trained: false, stepsMet: true, meal: '加熱滷味、乳清蛋白' },
      { offset: -2, weight: 75.4, kcal: 1840, protein: 140, trained: false, stepsMet: true, meal: '魚排便當、無糖豆漿' },
      { offset: -1, weight: 75.7, kcal: 2180, protein: 129, trained: false, stepsMet: false, meal: '石頭火鍋（牛肉盤、菜盤、冬粉）' },
      { offset: 0, weight: 75.5, kcal: 410, protein: 35, trained: true, stepsMet: true, meal: '早上蛋餅、無糖豆漿' },
    ];

    const dailyLogs = {};
    const entries = [];

    for (const item of seedSeries) {
      const dateKey = getLocalDateKey(item.offset);
      dailyLogs[dateKey] = {
        date: dateKey,
        weightKg: item.weight,
        trained: item.trained,
        stepsMet: item.stepsMet,
      };
      entries.push({
        id: createId('ent'),
        date: dateKey,
        name: item.meal,
        kcal: item.kcal,
        protein: item.protein,
        sourceText: item.meal,
        createdAt: `${dateKey}T12:30:00`,
      });
    }

    // Already processed today's sample meals so initial load has zero pending clutter
    entries.push(
      {
        id: createId('ent'),
        date: todayKey,
        name: '雞腿便當飯吃一半、茶葉蛋兩顆、無糖拿鐵',
        kcal: 935,
        protein: 54,
        sourceText: '中午雞腿便當飯吃一半、茶葉蛋兩顆、無糖拿鐵',
        createdAt: `${todayKey}T12:45:00`,
      },
      {
        id: createId('ent'),
        date: todayKey,
        name: '7-11 舒肥雞胸肉、無糖豆漿',
        kcal: 265,
        protein: 40,
        sourceText: '練後 7-11 舒肥雞胸肉＋無糖豆漿，今天有重訓',
        createdAt: `${todayKey}T18:20:00`,
      }
    );

    const analysisHistory = [
      {
        id: createId('rev'),
        createdAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 7).toISOString(),
        trendDeltaKg: -0.45,
        avgDailyKcal: 1924,
        estimatedTdee: 2418,
        recommendedWeeklyBudget: 13650,
        summary: '上週 7 日移動平均體重變化 -0.45 kg，平均每日攝取 1,924 kcal，估算每日 TDEE 約 2,418 kcal。蛋白質達標 5/7 天。',
      },
    ];

    return {
      isDemoData: true,
      updatedAt: null,
      settings: existingSettings
        ? { ...existingSettings, mmcConfig: sanitizeMmcConfig(existingSettings.mmcConfig) }
        : createDefaultSettings(),
      scheduler: {
        lastAutoRunAt: new Date().toISOString(),
      },
      dailyLogs,
      entries,
      pendingUploads: [],
      analysisHistory,
    };
  }

  function createBlankState(existingSettings = null) {
    const settings = existingSettings
      ? { ...existingSettings, mmcConfig: sanitizeMmcConfig(existingSettings.mmcConfig) }
      : createDefaultSettings();
    return {
      isDemoData: false,
      updatedAt: null,
      settings,
      scheduler: {
        lastAutoRunAt: new Date().toISOString(),
      },
      dailyLogs: {},
      entries: [],
      pendingUploads: [],
      analysisHistory: [],
    };
  }

  function normalizeLoadedState(parsed) {
    if (!parsed || typeof parsed !== 'object' || !parsed.settings) {
      return createBlankState();
    }
    if (!parsed.scheduler || !parsed.scheduler.lastAutoRunAt) {
      parsed.scheduler = { lastAutoRunAt: new Date().toISOString() };
    }
    if (!SCHEDULE_LABELS[parsed.settings.scheduleCadence]) {
      parsed.settings.scheduleCadence = 'immediate';
    }
    parsed.settings.mmcConfig = sanitizeMmcConfig(parsed.settings.mmcConfig);
    if (!Array.isArray(parsed.pendingUploads)) parsed.pendingUploads = [];
    if (!Array.isArray(parsed.entries)) parsed.entries = [];
    if (!Array.isArray(parsed.analysisHistory)) parsed.analysisHistory = [];
    if (!parsed.dailyLogs || typeof parsed.dailyLogs !== 'object') parsed.dailyLogs = {};
    if (typeof parsed.updatedAt !== 'string') parsed.updatedAt = null;
    if (typeof parsed.isDemoData !== 'boolean') {
      const hasSeedEntry = parsed.entries.some(
        (e) => e && (e.name === '早上蛋餅、無糖豆漿' || e.sourceText === '早上蛋餅、無糖豆漿')
      );
      const hasSeedAnalysis = Boolean(
        parsed.analysisHistory[0]?.summary?.startsWith('上週 7 日移動平均體重變化 -0.45 kg')
      );
      parsed.isDemoData = Boolean(hasSeedEntry && hasSeedAnalysis);
    }
    return parsed;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createBlankState();
      return normalizeLoadedState(JSON.parse(raw));
    } catch {
      return createBlankState();
    }
  }

  function saveState(options = {}) {
    try {
      if (!options.skipTimestamp) {
        state.updatedAt = new Date().toISOString();
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      if (!options.skipCloud) {
        scheduleCloudSync();
      }
    } catch {
      showToast('本機儲存空間已滿，請刪除部分圖片或匯出備份。');
    }
  }

  // ---------- Calculations: Weekly Budget, EMA & TDEE ----------
  function getCurrentWeekDates() {
    // 7-day rolling window ending today (or Mon-Sun; rolling 7 days works smoothly every day of week)
    const dates = [];
    for (let i = -6; i <= 0; i += 1) {
      dates.push(getLocalDateKey(i));
    }
    return dates;
  }

  function getCycleWindowDates() {
    // Current 7-day cycle anchored on Monday so "remaining days" feels intuitive like a weekly budget
    const now = new Date();
    now.setHours(12, 0, 0, 0);
    const jsDay = now.getDay(); // 0=Sun..6=Sat
    const mondayOffset = jsDay === 0 ? -6 : 1 - jsDay;
    const dates = [];
    for (let i = 0; i < 7; i += 1) {
      dates.push(getLocalDateKey(mondayOffset + i));
    }
    const todayKey = getLocalDateKey(0);
    const todayIdx = dates.indexOf(todayKey);
    return {
      dates,
      elapsedDates: dates.slice(0, todayIdx + 1),
      remainingDaysCount: Math.max(1, 7 - todayIdx),
      todayKey,
    };
  }

  function computeDailySummaryMap() {
    const dateSet = new Set([
      ...Object.keys(state.dailyLogs),
      ...state.entries.map((e) => e.date),
      getLocalDateKey(0),
    ]);
    const sortedDates = Array.from(dateSet).sort();

    // Compute 7-day EMA (alpha = 0.25) across sorted dates that have or carry weight
    const alpha = 0.25;
    let ema = null;
    const rows = [];

    for (const date of sortedDates) {
      const log = state.dailyLogs[date] || {};
      const dayEntries = state.entries.filter((e) => e.date === date);
      const kcal = dayEntries.reduce((sum, e) => sum + Number(e.kcal || 0), 0);
      const protein = dayEntries.reduce((sum, e) => sum + Number(e.protein || 0), 0);
      const weightKg = typeof log.weightKg === 'number' && !Number.isNaN(log.weightKg) ? log.weightKg : null;

      if (weightKg !== null) {
        ema = ema === null ? weightKg : alpha * weightKg + (1 - alpha) * ema;
      }

      rows.push({
        date,
        weightKg,
        emaWeight: ema !== null ? Number(ema.toFixed(2)) : null,
        kcal: Math.round(kcal),
        protein: Math.round(protein),
        trained: Boolean(log.trained),
        stepsMet: Boolean(log.stepsMet),
      });
    }

    return rows;
  }

  function computeWeeklyStatus(summaryRows) {
    const cycle = getCycleWindowDates();
    const rowByDate = new Map(summaryRows.map((r) => [r.date, r]));
    const weeklyBudget = Number(state.settings.weeklyKcalBudget) || 13300;
    const proteinFloor = Number(state.settings.dailyProteinFloor) || 130;

    let consumedBeforeToday = 0;
    let consumedTotal = 0;
    let trainingCount = 0;
    let stepsCount = 0;

    for (const d of cycle.elapsedDates) {
      const row = rowByDate.get(d);
      if (!row) continue;
      consumedTotal += row.kcal;
      if (d !== cycle.todayKey) consumedBeforeToday += row.kcal;
      if (row.trained) trainingCount += 1;
      if (row.stepsMet) stepsCount += 1;
    }

    const todayRow = rowByDate.get(cycle.todayKey) || { kcal: 0, protein: 0, trained: false, stepsMet: false };
    const remainingWeekly = weeklyBudget - consumedTotal;
    const budgetEnteringToday = weeklyBudget - consumedBeforeToday;
    const todayAllowance = Math.max(0, Math.round((budgetEnteringToday) / cycle.remainingDaysCount));
    const dailyTargetAvg = Math.round(weeklyBudget / 7);

    const remainingAfterToday = Math.max(1, cycle.remainingDaysCount - 1);
    const rebalancedFutureDaily = Math.max(0, Math.round(remainingWeekly / remainingAfterToday));

    return {
      cycle,
      weeklyBudget,
      proteinFloor,
      consumedTotal,
      remainingWeekly,
      remainingDaysCount: cycle.remainingDaysCount,
      todayAllowance,
      dailyTargetAvg,
      rebalancedFutureDaily,
      todayKcal: todayRow.kcal,
      todayProtein: todayRow.protein,
      todayTrained: todayRow.trained,
      todayStepsMet: todayRow.stepsMet,
      trainingCount,
      stepsCount,
    };
  }

  function computeJudgeMetrics(summaryRows) {
    const recent7Dates = getCurrentWeekDates();
    const rowByDate = new Map(summaryRows.map((r) => [r.date, r]));
    const recentRows = recent7Dates.map((d) => rowByDate.get(d)).filter(Boolean);

    const intakeDays = recentRows.filter((r) => r.kcal > 0);
    const avgIntake = intakeDays.length
      ? Math.round(intakeDays.reduce((s, r) => s + r.kcal, 0) / intakeDays.length)
      : Math.round(state.settings.weeklyKcalBudget / 7);

    const emaPoints = summaryRows.filter((r) => r.emaWeight !== null);
    let trendDeltaKg = 0;
    let daysSpan = 7;

    if (emaPoints.length >= 2) {
      const endPt = emaPoints[emaPoints.length - 1];
      const lookbackIdx = Math.max(0, emaPoints.length - 8);
      const startPt = emaPoints[lookbackIdx];
      trendDeltaKg = Number((endPt.emaWeight - startPt.emaWeight).toFixed(2));
      const diffMs = new Date(endPt.date) - new Date(startPt.date);
      daysSpan = Math.max(1, Math.round(diffMs / 86400000));
    }

    // Real TDEE = Avg Intake - (TrendDeltaKg * 7700 / DaysSpan)
    const rawTdee = Math.round(avgIntake - (trendDeltaKg * KCAL_PER_KG) / daysSpan);
    const estimatedTdee = clamp(rawTdee, 1400, 4200);
    const targetDailyDeficit = Math.round((state.settings.targetWeeklyLossKg * KCAL_PER_KG) / 7);
    const recommendedDaily = clamp(roundTo(estimatedTdee - targetDailyDeficit, 25), 1400, 3200);
    const recommendedWeeklyBudget = recommendedDaily * 7;

    const proteinHits = recentRows.filter((r) => r.protein >= state.settings.dailyProteinFloor).length;
    const trainingHits = recentRows.filter((r) => r.trained).length;

    return {
      trendDeltaKg,
      avgIntake,
      estimatedTdee,
      recommendedDaily,
      recommendedWeeklyBudget,
      proteinHits,
      trainingHits,
      daysSpan,
    };
  }

  // ---------- Parsing Engine (Demo Taiwan Parser + Real LLM APIs) ----------
  function extractQuantityMultiplier(segment) {
    const cnMap = { '一': 1, '兩': 2, '二': 2, '三': 3, '四': 4, '五': 5 };
    let mult = 1;
    if (/半|一半|吃一半|半份|半碗/.test(segment)) {
      mult *= 0.65; // e.g., 便當飯吃一半 roughly trims ~30-35% of total bento kcal
    }
    const digitMatch = segment.match(/(\d+(?:\.\d+)?)\s*(顆|份|條|杯|瓶|罐|片|個|塊)/);
    if (digitMatch) {
      mult *= Number(digitMatch[1]);
    } else {
      const cnMatch = segment.match(/([一兩二三四五])\s*(顆|份|條|杯|瓶|罐|片|個|塊)/);
      if (cnMatch && cnMap[cnMatch[1]]) {
        mult *= cnMap[cnMatch[1]];
      }
    }
    return mult;
  }

  function extractWeightFromText(text) {
    const m = text.match(/(?:體重|weight|重)\s*[:：]?\s*(\d{2,3}(?:\.\d{1,2})?)/i)
      || text.match(/(\d{2,3}(?:\.\d{1,2})?)\s*(?:kg|公斤)/i);
    if (!m) return null;
    const val = Number(m[1]);
    return val >= 35 && val <= 200 ? Number(val.toFixed(1)) : null;
  }

  function parseRawUploadDemo(rawText) {
    const clean = (rawText || '').trim();
    const detectedWeight = extractWeightFromText(clean);
    const detectedTrained = /(重訓|健身|深蹲|臥推|硬舉|練背|練腿|練胸)/.test(clean);
    const detectedSteps = /(步數|萬步|快走|散步|走路)/.test(clean);

    // Strip weight/activity phrases before splitting foods
    const stripped = clean
      .replace(/(?:今天|早起)?(?:體重|weight)\s*[:：]?\s*\d{2,3}(?:\.\d{1,2})?\s*(?:kg|公斤)?/gi, '')
      .replace(/(?:今天)?(?:有去?|去)?(?:重訓|健身房?|步數達標)/g, '');

    const parts = stripped
      .split(/[、,，+＋\n;；]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);

    const items = [];
    for (const part of parts) {
      // Pick the longest matching keyword so "乳清蛋白" beats "蛋" and "無糖豆漿" beats "豆漿"
      let bestMatch = null;
      for (const food of TAIWAN_FOOD_DB) {
        for (const key of food.keys) {
          if (part.includes(key) && (!bestMatch || key.length > bestMatch.hitKey.length)) {
            bestMatch = { food, hitKey: key };
          }
        }
      }

      if (bestMatch) {
        const { food } = bestMatch;
        let mult = extractQuantityMultiplier(part);
        if (food.hasRice && /飯吃一半|少飯|半飯/.test(part)) {
          mult = 0.78; // Bento with half rice trims ~180 kcal
        }
        if (/去皮/.test(part)) {
          mult *= 0.85;
        }
        items.push({
          name: part,
          kcal: Math.round(food.kcal * mult),
          protein: Math.round(food.protein * (food.hasRice && /飯吃一半|少飯/.test(part) ? 0.95 : mult)),
        });
      } else if (!/^\d+(?:\.\d+)?$/.test(part)) {
        // Fallback neutral estimate for unknown food text
        items.push({
          name: part,
          kcal: 320,
          protein: 14,
        });
      }
    }

    return {
      weightKg: detectedWeight,
      trained: detectedTrained,
      stepsMet: detectedSteps,
      items,
    };
  }

  function buildEffectiveAiPreview() {
    const s = state.settings;
    if (s.aiProvider === 'demo') {
      return {
        provider: 'demo',
        mode: 'local-taiwan-food-parser',
        note: '本機字典即時解析，無外部 API 呼叫',
      };
    }
    if (s.aiProvider === 'gemini') {
      return {
        provider: 'gemini',
        endpoint: `${s.aiBaseUrl || AI_DEFAULTS.gemini.baseUrl}/models/${s.aiModel || AI_DEFAULTS.gemini.model}:generateContent`,
        generationConfig: {
          temperature: Number(s.aiTemperature),
          responseMimeType: 'application/json',
        },
      };
    }
    return {
      provider: 'openai-compatible',
      endpoint: `${(s.aiBaseUrl || AI_DEFAULTS.openai.baseUrl).replace(/\/$/, '')}/chat/completions`,
      payload: {
        model: s.aiModel || AI_DEFAULTS.openai.model,
        temperature: Number(s.aiTemperature),
        response_format: { type: 'json_object' },
      },
    };
  }

  async function callLlmJson(promptText, imageDataUrl = null) {
    const s = state.settings;
    if (s.aiProvider === 'gemini') {
      if (!s.aiApiKey) throw new Error('請先在設定頁填入 Gemini API Key');
      const model = s.aiModel || AI_DEFAULTS.gemini.model;
      const base = (s.aiBaseUrl || AI_DEFAULTS.gemini.baseUrl).replace(/\/$/, '');
      const url = `${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(s.aiApiKey)}`;

      const parts = [{ text: promptText }];
      if (imageDataUrl && imageDataUrl.startsWith('data:image/')) {
        const [meta, b64] = imageDataUrl.split(',');
        const mimeMatch = meta.match(/data:(image\/[^;]+)/);
        if (b64 && mimeMatch) {
          parts.push({ inline_data: { mime_type: mimeMatch[1], data: b64 } });
        }
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            temperature: Number(s.aiTemperature),
            responseMimeType: 'application/json',
          },
        }),
      });
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
      const data = await res.json();
      const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!txt) throw new Error('Gemini 未回傳有效 JSON 內容');
      return JSON.parse(txt);
    }

    if (s.aiProvider === 'openai') {
      const base = (s.aiBaseUrl || AI_DEFAULTS.openai.baseUrl).replace(/\/$/, '');
      const headers = { 'Content-Type': 'application/json' };
      if (s.aiApiKey) headers.Authorization = `Bearer ${s.aiApiKey}`;

      const userContent = imageDataUrl
        ? [
            { type: 'text', text: promptText },
            { type: 'image_url', image_url: { url: imageDataUrl } },
          ]
        : promptText;

      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: s.aiModel || AI_DEFAULTS.openai.model,
          temperature: Number(s.aiTemperature),
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: '你是客觀精準的台灣飲食營養與體態數據解析器，請只輸出合法 JSON。' },
            { role: 'user', content: userContent },
          ],
        }),
      });
      if (!res.ok) throw new Error(`OpenAI-Compatible HTTP ${res.status}`);
      const data = await res.json();
      const txt = data?.choices?.[0]?.message?.content;
      if (!txt) throw new Error('端點未回傳有效內容');
      return JSON.parse(txt);
    }

    throw new Error('非遠端 API 模式');
  }

  async function parseSingleUpload(upload) {
    if (state.settings.aiProvider === 'demo') {
      return parseRawUploadDemo(upload.rawText);
    }

    const prompt = [
      '請解析以下台灣使用者的隨手紀錄，回傳 JSON 格式：',
      '{"weightKg": number|null, "trained": boolean, "stepsMet": boolean, "items": [{"name": string, "kcal": number, "protein": number}]}',
      `原始文字：${upload.rawText || '(僅附照片)'}`,
    ].join('\n');

    try {
      const parsed = await callLlmJson(prompt, upload.imageDataUrl);
      return {
        weightKg: typeof parsed.weightKg === 'number' ? parsed.weightKg : null,
        trained: Boolean(parsed.trained),
        stepsMet: Boolean(parsed.stepsMet),
        items: Array.isArray(parsed.items) ? parsed.items : [],
      };
    } catch (err) {
      showToast(`AI 解析失敗（${err.message}），已暫時改用本機解析`);
      return parseRawUploadDemo(upload.rawText);
    }
  }

  async function analyzePendingUploads(targetIds = null) {
    const queue = targetIds
      ? state.pendingUploads.filter((u) => targetIds.includes(u.id))
      : [...state.pendingUploads];

    if (queue.length === 0) return 0;

    let processedCount = 0;
    for (const upload of queue) {
      const result = await parseSingleUpload(upload);
      const dateKey = upload.date || getLocalDateKey(0);
      if (!state.dailyLogs[dateKey]) {
        state.dailyLogs[dateKey] = { date: dateKey, weightKg: null, trained: false, stepsMet: false };
      }
      const dayLog = state.dailyLogs[dateKey];

      const effectiveWeight = upload.weightKg ?? result.weightKg;
      if (typeof effectiveWeight === 'number' && !Number.isNaN(effectiveWeight)) {
        dayLog.weightKg = effectiveWeight;
      }
      if (upload.trained || result.trained) dayLog.trained = true;
      if (upload.stepsMet || result.stepsMet) dayLog.stepsMet = true;

      if (result.items.length > 0) {
        for (const item of result.items) {
          state.entries.push({
            id: createId('ent'),
            date: dateKey,
            name: String(item.name || '飲食紀錄'),
            kcal: Math.max(0, Math.round(Number(item.kcal) || 0)),
            protein: Math.max(0, Math.round(Number(item.protein) || 0)),
            sourceText: upload.rawText,
            createdAt: new Date().toISOString(),
          });
        }
      }

      processedCount += 1;
    }

    const doneIds = new Set(queue.map((u) => u.id));
    state.pendingUploads = state.pendingUploads.filter((u) => !doneIds.has(u.id));
    saveState();
    return processedCount;
  }

  // ---------- Weekly Statistics & TDEE Estimation ----------
  async function runWeeklySummaryAndAnalyze({ silent = false } = {}) {
    const analyzeCount = await analyzePendingUploads();
    const summaryRows = computeDailySummaryMap();
    const metrics = computeJudgeMetrics(summaryRows);

    let summaryText = buildObjectiveVerdictText(metrics);

    if (state.settings.aiProvider !== 'demo') {
      const prompt = [
        '請用繁體中文、中性客觀的語氣，根據以下 7 日數據撰寫 2 至 3 句統計摘要，僅陳述攝取熱量、體重趨勢與 TDEE 估算變化，不加情緒安慰或激勵語句，回傳 JSON {"summary": "..."}：',
        JSON.stringify(metrics),
      ].join('\n');
      try {
        const res = await callLlmJson(prompt);
        if (res && typeof res.summary === 'string' && res.summary.trim()) {
          summaryText = res.summary.trim();
        }
      } catch {
        // Keep formula-based summary on fallback
      }
    }

    const record = {
      id: createId('rev'),
      createdAt: new Date().toISOString(),
      trendDeltaKg: metrics.trendDeltaKg,
      avgDailyKcal: metrics.avgIntake,
      estimatedTdee: metrics.estimatedTdee,
      recommendedWeeklyBudget: metrics.recommendedWeeklyBudget,
      summary: summaryText,
    };

    state.analysisHistory.unshift(record);
    saveState();
    renderAll();

    if (!silent) {
      const prefix = analyzeCount > 0 ? `已整理 ${analyzeCount} 筆紀錄，` : '';
      showToast(`${prefix}已更新本週統計與 TDEE 估算。`);
    }
  }

  function buildObjectiveVerdictText(m) {
    const sign = m.trendDeltaKg > 0 ? '+' : '';
    const direction = m.trendDeltaKg <= -0.2
      ? '近 7 日移動平均體重呈下降趨勢。'
      : m.trendDeltaKg <= 0.1
        ? '近 7 日移動平均體重接近持平。'
        : '近 7 日移動平均體重呈微幅上升。';

    return `近 ${m.daysSpan} 日移動平均體重變化 ${sign}${m.trendDeltaKg} kg，日均攝取 ${m.avgIntake} kcal，估算每日 TDEE 約 ${m.estimatedTdee} kcal。${direction}蛋白質達標 ${m.proteinHits}/7 天、重訓 ${m.trainingHits}/${state.settings.weeklyTrainingTarget} 次。`;
  }

  // ---------- Interactive SVG Time-Series Chart Renderer ----------
  function createSvgEl(tag, attrs = {}) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
    return el;
  }

  function renderWeightChart(rows) {
    const svg = document.getElementById('chart-weight-svg');
    const readout = document.getElementById('chart-weight-readout');
    svg.innerHTML = '';

    const pts = rows.filter((r) => r.weightKg !== null);
    if (pts.length === 0) {
      readout.textContent = '尚無體重紀錄';
      return;
    }

    const W = 720;
    const H = 240;
    const pad = { top: 20, right: 20, bottom: 32, left: 48 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const allVals = pts.flatMap((p) => (p.emaWeight !== null ? [p.weightKg, p.emaWeight] : [p.weightKg]));
    const minVal = Math.floor((Math.min(...allVals) - 0.3) * 10) / 10;
    const maxVal = Math.ceil((Math.max(...allVals) + 0.3) * 10) / 10;
    const span = Math.max(0.5, maxVal - minVal);

    const xAt = (i) => pad.left + (pts.length === 1 ? plotW / 2 : (i / (pts.length - 1)) * plotW);
    const yAt = (v) => pad.top + ((maxVal - v) / span) * plotH;

    // Horizontal gridlines
    const ticks = 4;
    for (let t = 0; t <= ticks; t += 1) {
      const val = minVal + (span * t) / ticks;
      const y = yAt(val);
      svg.appendChild(createSvgEl('line', {
        x1: pad.left, y1: y, x2: W - pad.right, y2: y,
        stroke: '#E5E9F0', 'stroke-width': 1,
      }));
      const lbl = createSvgEl('text', {
        x: pad.left - 8, y: y + 4,
        'text-anchor': 'end', fill: '#7D8897', 'font-size': 11,
      });
      lbl.textContent = val.toFixed(1);
      svg.appendChild(lbl);
    }

    // Smooth EMA path
    const emaPathData = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(p.emaWeight ?? p.weightKg).toFixed(1)}`)
      .join(' ');
    svg.appendChild(createSvgEl('path', {
      d: emaPathData,
      fill: 'none',
      stroke: '#0F7A52',
      'stroke-width': 2.8,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    }));

    // Date labels + interactive points
    const labelStep = Math.max(1, Math.ceil(pts.length / 7));
    pts.forEach((p, i) => {
      const cx = xAt(i);
      const cyRaw = yAt(p.weightKg);
      const cyEma = yAt(p.emaWeight ?? p.weightKg);

      if (i % labelStep === 0 || i === pts.length - 1) {
        const xLbl = createSvgEl('text', {
          x: cx, y: H - 10,
          'text-anchor': 'middle', fill: '#7D8897', 'font-size': 11,
        });
        xLbl.textContent = formatShortDate(p.date);
        svg.appendChild(xLbl);
      }

      // Raw weight dot (muted)
      svg.appendChild(createSvgEl('circle', {
        cx, cy: cyRaw, r: 3.5,
        fill: '#94A3B8', stroke: '#FFFFFF', 'stroke-width': 1.2,
      }));

      // EMA dot
      svg.appendChild(createSvgEl('circle', {
        cx, cy: cyEma, r: 3.5,
        fill: '#0F7A52',
      }));

      // Invisible hit target for hover/tap
      const hit = createSvgEl('rect', {
        x: cx - 12, y: pad.top, width: 24, height: plotH,
        fill: 'transparent', style: 'cursor:pointer',
      });
      const updateReadout = () => {
        readout.textContent = `${formatShortDate(p.date)} · 實測 ${p.weightKg.toFixed(1)} kg · 7日趨勢 ${(p.emaWeight ?? p.weightKg).toFixed(2)} kg`;
      };
      hit.addEventListener('mouseenter', updateReadout);
      hit.addEventListener('click', updateReadout);
      svg.appendChild(hit);
    });

    const last = pts[pts.length - 1];
    readout.textContent = `最新 ${formatShortDate(last.date)} · 實測 ${last.weightKg.toFixed(1)} kg · 趨勢 ${(last.emaWeight ?? last.weightKg).toFixed(2)} kg`;
  }

  function renderBarChart({ svgId, readoutId, rows, valueKey, targetValue, unit, colorOk, colorOver }) {
    const svg = document.getElementById(svgId);
    const readout = document.getElementById(readoutId);
    svg.innerHTML = '';

    if (rows.length === 0) {
      readout.textContent = '尚無資料';
      return;
    }

    const W = 540;
    const H = 210;
    const pad = { top: 18, right: 16, bottom: 30, left: 46 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const maxVal = Math.max(targetValue * 1.25, ...rows.map((r) => r[valueKey]), 10);
    const yAt = (v) => pad.top + ((maxVal - v) / maxVal) * plotH;

    // Reference ticks
    [0, 0.5, 1].forEach((ratio) => {
      const val = Math.round(maxVal * ratio);
      const y = yAt(val);
      svg.appendChild(createSvgEl('line', {
        x1: pad.left, y1: y, x2: W - pad.right, y2: y,
        stroke: '#E5E9F0', 'stroke-width': 1,
      }));
      const lbl = createSvgEl('text', {
        x: pad.left - 6, y: y + 4,
        'text-anchor': 'end', fill: '#7D8897', 'font-size': 10.5,
      });
      lbl.textContent = String(val);
      svg.appendChild(lbl);
    });

    // Target dashed line
    const targetY = yAt(targetValue);
    svg.appendChild(createSvgEl('line', {
      x1: pad.left, y1: targetY, x2: W - pad.right, y2: targetY,
      stroke: '#515C6B', 'stroke-width': 1.4, 'stroke-dasharray': '5 4',
    }));

    const slotW = plotW / rows.length;
    const barW = Math.max(6, Math.min(26, slotW * 0.62));
    const labelStep = Math.max(1, Math.ceil(rows.length / 6));

    rows.forEach((r, i) => {
      const val = r[valueKey];
      const x = pad.left + i * slotW + (slotW - barW) / 2;
      const y = yAt(val);
      const h = Math.max(2, pad.top + plotH - y);
      const fillColor = valueKey === 'kcal'
        ? (val > targetValue ? colorOver : colorOk)
        : (val >= targetValue ? colorOk : colorOver);

      const bar = createSvgEl('rect', {
        x, y, width: barW, height: h, rx: 3,
        fill: val === 0 ? '#E5E9F0' : fillColor,
        style: 'cursor:pointer',
      });
      const showVal = () => {
        readout.textContent = `${formatShortDate(r.date)} · ${val} ${unit}（基準 ${targetValue} ${unit}）`;
      };
      bar.addEventListener('mouseenter', showVal);
      bar.addEventListener('click', showVal);
      svg.appendChild(bar);

      if (i % labelStep === 0 || i === rows.length - 1) {
        const xLbl = createSvgEl('text', {
          x: x + barW / 2, y: H - 9,
          'text-anchor': 'middle', fill: '#7D8897', 'font-size': 10.5,
        });
        xLbl.textContent = formatShortDate(r.date);
        svg.appendChild(xLbl);
      }
    });

    const latest = rows[rows.length - 1];
    readout.textContent = `今日 ${latest[valueKey]} ${unit}（基準 ${targetValue} ${unit}）`;
  }

  // ---------- UI Rendering ----------
  let state = loadState();
  let activeRange = '14';
  let pendingPhoto = null; // { dataUrl, name }

  function renderAll() {
    const summaryRows = computeDailySummaryMap();
    const weekly = computeWeeklyStatus(summaryRows);

    renderHeaderAndNav(weekly);
    renderDemoBanner();
    updatePhotoLocalHint();
    renderStatusStrip(weekly);
    renderPendingQueue();
    renderTodayEntries();
    renderTrendsTab(summaryRows, weekly);
    renderSettingsTab();
  }

  function renderDemoBanner() {
    const demoBanner = document.getElementById('demo-data-banner');
    if (demoBanner) {
      demoBanner.hidden = !state.isDemoData;
    }
  }

  function renderHeaderEnginePill() {
    const pill = document.getElementById('header-engine-pill');
    if (!pill) return;

    const s = state.settings;
    let label = AI_DEFAULTS.demo.label;
    let engineState = 'local';

    if (s.aiProvider === 'gemini') {
      if ((s.aiApiKey || '').trim()) {
        label = 'Gemini';
        engineState = 'ready';
      } else {
        label = 'Gemini（未設 Key）';
        engineState = 'warn';
      }
    } else if (s.aiProvider === 'openai') {
      if ((s.aiBaseUrl || '').trim()) {
        label = 'OpenAI';
        engineState = 'ready';
      } else {
        label = 'OpenAI（未設 URL）';
        engineState = 'warn';
      }
    }

    pill.dataset.engineState = engineState;
    const labelEl = pill.querySelector('.engine-label');
    if (labelEl) {
      labelEl.textContent = label;
    } else {
      pill.textContent = label;
    }
  }

  function updatePhotoLocalHint() {
    const hint = document.getElementById('photo-local-hint');
    if (!hint) return;
    hint.hidden = !(Boolean(pendingPhoto) && state.settings.aiProvider === 'demo');
  }

  function renderHeaderAndNav() {
    const count = state.pendingUploads.length;
    const cadence = state.settings.scheduleCadence;
    const navBadge = document.getElementById('nav-pending-count');
    const headerPending = document.getElementById('header-pending-pill');
    const saveAndAnalyzeBtn = document.getElementById('save-and-analyze-btn');

    document.getElementById('inbox-count-pill').textContent = String(count);

    // Low-interruption mode: hide nagging count badges in automatic modes
    if (cadence === 'immediate' || count === 0) {
      navBadge.hidden = true;
    } else {
      navBadge.hidden = cadence !== 'manual_only';
      navBadge.textContent = String(count);
    }

    if (cadence === 'immediate') {
      headerPending.hidden = true;
      if (saveAndAnalyzeBtn) saveAndAnalyzeBtn.hidden = true;
    } else if (cadence === 'manual_only') {
      headerPending.hidden = count === 0;
      headerPending.textContent = `待整理 ${count} 筆`;
      if (saveAndAnalyzeBtn) saveAndAnalyzeBtn.hidden = false;
    } else {
      headerPending.hidden = false;
      headerPending.textContent = formatNextScheduleLabel(cadence, state.scheduler?.lastAutoRunAt);
      if (saveAndAnalyzeBtn) saveAndAnalyzeBtn.hidden = false;
    }

    renderHeaderEnginePill();

    const latestWeight = Object.values(state.dailyLogs)
      .filter((d) => typeof d.weightKg === 'number')
      .sort((a, b) => a.date.localeCompare(b.date))
      .pop();

    const heightM = (Number(state.settings.heightCm) || 175) / 100;
    const bmiStr = latestWeight ? ` · BMI ${(latestWeight.weightKg / (heightM * heightM)).toFixed(1)}` : '';
    document.getElementById('header-cycle-label').textContent = `週預算 ${state.settings.weeklyKcalBudget.toLocaleString()} kcal${bmiStr}`;
    document.getElementById('today-date-label').textContent = `今天 ${formatShortDate(getLocalDateKey(0))}`;
    document.getElementById('schedule-status-text').textContent = formatNextScheduleLabel(cadence, state.scheduler?.lastAutoRunAt);
  }

  function renderStatusStrip(weekly) {
    const remEl = document.getElementById('week-remaining-kcal');
    const barEl = document.getElementById('week-kcal-bar');
    const tagEl = document.getElementById('budget-status-tag');
    const footEl = document.getElementById('week-daily-allowance');

    remEl.textContent = `${weekly.remainingWeekly.toLocaleString()} kcal`;
    const pct = clamp((weekly.consumedTotal / weekly.weeklyBudget) * 100, 0, 100);
    barEl.style.width = `${pct.toFixed(1)}%`;

    const isRebalancing = weekly.todayAllowance < weekly.dailyTargetAvg - 120 || weekly.remainingWeekly < 0;
    barEl.classList.toggle('is-ochre', isRebalancing);
    tagEl.classList.toggle('is-rebalance', isRebalancing);
    tagEl.textContent = isRebalancing ? '依本週剩餘天數均攤' : '符合目標';

    footEl.textContent = `本週剩餘 ${weekly.remainingDaysCount} 天 · 今日建議額度 ${weekly.todayAllowance.toLocaleString()} kcal（已攝取 ${weekly.todayKcal}）`;

    // Protein card
    const protPct = clamp((weekly.todayProtein / weekly.proteinFloor) * 100, 0, 100);
    document.getElementById('today-protein-value').textContent = `${weekly.todayProtein} / ${weekly.proteinFloor} g`;
    document.getElementById('today-protein-bar').style.width = `${protPct.toFixed(1)}%`;
    const protTag = document.getElementById('protein-status-tag');
    const hitProtein = weekly.todayProtein >= weekly.proteinFloor;
    protTag.textContent = hitProtein ? '今日已達標' : `還差 ${Math.max(0, weekly.proteinFloor - weekly.todayProtein)} g`;
    protTag.classList.toggle('is-rebalance', !hitProtein && weekly.todayKcal > 0);
    document.getElementById('today-kcal-foot').textContent = `今日已計算：${weekly.todayKcal.toLocaleString()} kcal`;

    // Activity target card
    document.getElementById('weekly-training-count').textContent = `重訓 ${weekly.trainingCount} / ${state.settings.weeklyTrainingTarget} 次`;
    document.getElementById('weekly-steps-count').textContent = `本週步數達標：${weekly.stepsCount} / 7 天（目標 ${state.settings.dailyStepTarget.toLocaleString()} 步）`;
    document.getElementById('toggle-today-training').setAttribute('aria-pressed', String(weekly.todayTrained));
    document.getElementById('toggle-today-steps').setAttribute('aria-pressed', String(weekly.todayStepsMet));
  }

  function renderPendingQueue() {
    const card = document.getElementById('pending-queue-card');
    const list = document.getElementById('pending-list');
    const analyzeBtn = document.getElementById('analyze-all-btn');
    list.innerHTML = '';

    const items = state.pendingUploads;
    if (card) card.hidden = items.length === 0;
    analyzeBtn.disabled = items.length === 0;
    analyzeBtn.textContent = items.length > 0 ? `立即整理 (${items.length} 筆)` : '立即整理';
    if (items.length === 0) return;

    for (const item of items) {
      const li = document.createElement('li');
      li.className = 'pending-item';

      const body = document.createElement('div');
      body.className = 'pending-body';

      if (item.imageDataUrl) {
        const img = document.createElement('img');
        img.className = 'pending-thumb';
        img.src = item.imageDataUrl;
        img.alt = item.imageName || '上傳照片';
        body.appendChild(img);
      }

      const info = document.createElement('div');
      const p = document.createElement('p');
      p.className = 'pending-text';
      p.textContent = item.rawText || '(附照片紀錄)';

      const meta = document.createElement('div');
      meta.className = 'pending-meta tabular-nums';
      const tags = [formatTimestamp(item.createdAt)];
      if (item.weightKg) tags.push(`體重 ${item.weightKg} kg`);
      if (item.trained) tags.push('重訓');
      if (item.stepsMet) tags.push('步數達標');
      meta.textContent = tags.join(' · ');

      info.appendChild(p);
      info.appendChild(meta);
      body.appendChild(info);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-delete';
      delBtn.setAttribute('aria-label', '刪除這筆待整理紀錄');
      delBtn.textContent = '×';
      delBtn.addEventListener('click', () => {
        state.pendingUploads = state.pendingUploads.filter((u) => u.id !== item.id);
        saveState();
        renderAll();
      });

      li.appendChild(body);
      li.appendChild(delBtn);
      list.appendChild(li);
    }
  }

  function renderTodayEntries() {
    const todayKey = getLocalDateKey(0);
    const list = document.getElementById('today-entries-list');
    const empty = document.getElementById('today-entries-empty');
    list.innerHTML = '';

    const todayItems = state.entries.filter((e) => e.date === todayKey);
    empty.hidden = todayItems.length > 0;

    for (const entry of todayItems) {
      const li = document.createElement('li');
      li.className = 'entry-item';

      const main = document.createElement('div');
      main.className = 'entry-main';
      const name = document.createElement('div');
      name.className = 'entry-name';
      name.textContent = entry.name;
      const src = document.createElement('div');
      src.className = 'entry-source';
      src.textContent = entry.sourceText && entry.sourceText !== entry.name ? `原始輸入：${entry.sourceText}` : '已記錄';
      main.appendChild(name);
      main.appendChild(src);

      const right = document.createElement('div');
      right.className = 'entry-macros tabular-nums';
      const macroTxt = document.createElement('span');
      macroTxt.textContent = `${entry.kcal} kcal · ${entry.protein}g P`;

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-delete';
      delBtn.setAttribute('aria-label', `刪除 ${entry.name}`);
      delBtn.textContent = '×';
      delBtn.addEventListener('click', () => {
        state.entries = state.entries.filter((e) => e.id !== entry.id);
        saveState();
        renderAll();
      });

      right.appendChild(macroTxt);
      right.appendChild(delBtn);
      li.appendChild(main);
      li.appendChild(right);
      list.appendChild(li);
    }
  }

  function renderTrendsTab(summaryRows, weekly) {
    const rangeCount = activeRange === 'all' ? summaryRows.length : Number(activeRange);
    const sliced = summaryRows.slice(-rangeCount);

    renderWeightChart(sliced);
    renderBarChart({
      svgId: 'chart-kcal-svg',
      readoutId: 'chart-kcal-readout',
      rows: sliced,
      valueKey: 'kcal',
      targetValue: weekly.dailyTargetAvg,
      unit: 'kcal',
      colorOk: '#0F7A52',
      colorOver: '#D97706',
    });
    renderBarChart({
      svgId: 'chart-protein-svg',
      readoutId: 'chart-protein-readout',
      rows: sliced,
      valueKey: 'protein',
      targetValue: Number(state.settings.dailyProteinFloor),
      unit: 'g',
      colorOk: '#0F7A52',
      colorOver: '#94A3B8',
    });

    const metrics = computeJudgeMetrics(summaryRows);
    const sign = metrics.trendDeltaKg > 0 ? '+' : '';
    document.getElementById('judge-trend-delta').textContent = `${sign}${metrics.trendDeltaKg} kg`;
    document.getElementById('judge-avg-intake').textContent = `${metrics.avgIntake.toLocaleString()} kcal`;
    document.getElementById('judge-tdee').textContent = `${metrics.estimatedTdee.toLocaleString()} kcal`;
    document.getElementById('judge-compliance').textContent = `蛋白 ${metrics.proteinHits}/7 · 訓 ${metrics.trainingHits}/${state.settings.weeklyTrainingTarget}`;

    const latestReview = state.analysisHistory[0];
    const applyBtn = document.getElementById('apply-budget-btn');
    if (latestReview) {
      document.getElementById('verdict-timestamp').textContent = formatTimestamp(latestReview.createdAt);
      document.getElementById('verdict-summary').textContent = latestReview.summary;
      document.getElementById('verdict-recommendation').textContent =
        `建議下週預算：${latestReview.recommendedWeeklyBudget.toLocaleString()} kcal（日均 ${Math.round(latestReview.recommendedWeeklyBudget / 7)} kcal）`;
      applyBtn.disabled = false;
      applyBtn.dataset.budget = String(latestReview.recommendedWeeklyBudget);
    } else {
      document.getElementById('verdict-timestamp').textContent = '尚無紀錄';
      document.getElementById('verdict-summary').textContent = '點擊「更新本週統計」依近 7 日數據產生摘要與 TDEE 估算。';
      document.getElementById('verdict-recommendation').textContent = `目前推算建議：${metrics.recommendedWeeklyBudget.toLocaleString()} kcal`;
      applyBtn.disabled = false;
      applyBtn.dataset.budget = String(metrics.recommendedWeeklyBudget);
    }

    const histList = document.getElementById('analysis-history-list');
    histList.innerHTML = '';
    for (const h of state.analysisHistory) {
      const li = document.createElement('li');
      li.className = 'history-item';

      const head = document.createElement('div');
      head.className = 'history-item-head tabular-nums';
      const hSign = h.trendDeltaKg > 0 ? '+' : '';
      head.innerHTML = `<span>${formatTimestamp(h.createdAt)}</span><span>趨勢 ${hSign}${h.trendDeltaKg} kg · 估算 TDEE ${h.estimatedTdee} kcal</span>`;

      const body = document.createElement('p');
      body.className = 'history-item-body';
      body.textContent = h.summary;

      li.appendChild(head);
      li.appendChild(body);
      histList.appendChild(li);
    }
  }

  function renderSettingsTab() {
    const s = state.settings;
    document.getElementById('set-height').value = s.heightCm;
    document.getElementById('set-loss-rate').value = s.targetWeeklyLossKg;
    document.getElementById('set-weekly-kcal').value = s.weeklyKcalBudget;
    document.getElementById('set-protein-floor').value = s.dailyProteinFloor;
    document.getElementById('set-training-target').value = s.weeklyTrainingTarget;
    document.getElementById('set-step-target').value = s.dailyStepTarget;
    document.getElementById('set-schedule-cadence').value = s.scheduleCadence;

    document.getElementById('set-ai-provider').value = s.aiProvider;
    document.getElementById('set-ai-baseurl').value = s.aiBaseUrl;
    document.getElementById('set-ai-model').value = s.aiModel;
    document.getElementById('set-ai-key').value = s.aiApiKey;
    document.getElementById('set-ai-temp').value = s.aiTemperature;
    document.getElementById('temp-display').textContent = String(s.aiTemperature);

    updateAiFieldVisibility();
    updateEffectiveParamsPreview();
  }

  function updateAiFieldVisibility() {
    const provider = document.getElementById('set-ai-provider').value;
    const isDemo = provider === 'demo';
    document.getElementById('ai-baseurl-group').hidden = isDemo;
    document.getElementById('ai-model-row').hidden = isDemo;
    document.getElementById('ai-key-group').hidden = isDemo;
    const testBtn = document.getElementById('test-ai-btn');
    if (testBtn) testBtn.hidden = isDemo;
  }

  function updateEffectiveParamsPreview() {
    const draft = {
      ...state.settings,
      aiProvider: document.getElementById('set-ai-provider').value,
      aiBaseUrl: document.getElementById('set-ai-baseurl').value.trim(),
      aiModel: document.getElementById('set-ai-model').value.trim(),
      aiTemperature: Number(document.getElementById('set-ai-temp').value),
    };
    const prevSettings = state.settings;
    state.settings = draft;
    document.getElementById('effective-params-preview').textContent = JSON.stringify(buildEffectiveAiPreview(), null, 2);
    state.settings = prevSettings;
  }

  // ---------- Helpers: Image Compress & Toast ----------
  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('讀取圖片失敗'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('圖片格式不支援'));
        img.onload = () => {
          const maxDim = 640;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.72));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  let toastTimer = null;
  function showToast(msg) {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3200);
  }

  function switchTab(tabName) {
    const panels = {
      upload: document.getElementById('panel-upload'),
      train: document.getElementById('panel-train'),
      trends: document.getElementById('panel-trends'),
      settings: document.getElementById('panel-settings'),
    };
    Object.entries(panels).forEach(([key, panel]) => {
      if (!panel) return;
      const active = key === tabName;
      panel.hidden = !active;
      panel.classList.toggle('is-active', active);
    });
    document.querySelectorAll('[data-tab]').forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    if (typeof document !== 'undefined' && document.body) {
      document.body.dataset.tab = tabName;
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('body-autopilot:tab-changed', { detail: { tab: tabName } }));
    }
  }

  let aiHighlightTimer = null;

  function jumpToAiSettings() {
    switchTab('settings');
    requestAnimationFrame(() => {
      const card = document.getElementById('settings-ai-heading')?.closest('.card');
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'start' });
        card.classList.remove('is-highlighted');
        void card.offsetWidth;
        card.classList.add('is-highlighted');
        if (aiHighlightTimer) clearTimeout(aiHighlightTimer);
        aiHighlightTimer = setTimeout(() => {
          card.classList.remove('is-highlighted');
          aiHighlightTimer = null;
        }, 1500);
      }
      document.getElementById('set-ai-provider')?.focus({ preventScroll: true });
    });
  }

  // ---------- Event Bindings ----------
  function bindEvents() {
    // Tab navigation
    document.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.getElementById('header-engine-pill')?.addEventListener('click', jumpToAiSettings);
    document.getElementById('photo-switch-ai-btn')?.addEventListener('click', jumpToAiSettings);

    document.getElementById('clear-demo-btn')?.addEventListener('click', () => {
      if (
        state.entries.length > 23 &&
        !window.confirm('偵測到你已新增其他紀錄，清空將移除全部紀錄（解析設定會保留），確定要繼續嗎？')
      ) {
        return;
      }
      state = createBlankState(state.settings);
      saveState();
      renderAll();
      showToast('已清空範例資料，開始你的紀錄。');
    });

    // Example chips (scoped strictly to upload panel)
    document.querySelectorAll('#panel-upload .example-chip[data-example]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const ta = document.getElementById('raw-text-input');
        ta.value = chip.dataset.example || '';
        ta.focus();
      });
    });

    // Photo input
    const photoInput = document.getElementById('raw-photo-input');
    const photoPreviewBox = document.getElementById('photo-preview-box');
    const photoPreviewImg = document.getElementById('photo-preview-img');
    const photoPreviewName = document.getElementById('photo-preview-name');

    function clearPendingPhoto() {
      pendingPhoto = null;
      photoInput.value = '';
      photoPreviewBox.hidden = true;
      photoPreviewImg.removeAttribute('src');
      updatePhotoLocalHint();
    }

    photoInput.addEventListener('change', async () => {
      const file = photoInput.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await compressImageFile(file);
        pendingPhoto = { dataUrl, name: file.name };
        photoPreviewImg.src = dataUrl;
        photoPreviewName.textContent = file.name;
        photoPreviewBox.hidden = false;
        updatePhotoLocalHint();
      } catch (err) {
        showToast(err.message);
        clearPendingPhoto();
      }
    });

    document.getElementById('clear-photo-btn').addEventListener('click', clearPendingPhoto);

    // Queue or immediate record
    async function handleDropSubmit(forceAnalyze = false) {
      const rawText = document.getElementById('raw-text-input').value.trim();
      const quickWeightStr = document.getElementById('quick-weight-input').value.trim();
      const weightKg = quickWeightStr ? Number(quickWeightStr) : null;

      if (!rawText && !pendingPhoto && !weightKg) {
        showToast('請輸入文字、體重或上傳照片。');
        return;
      }

      if (!rawText && !weightKg && pendingPhoto && state.settings.aiProvider === 'demo') {
        showToast('本機字典無法辨識照片，請補充文字或點右上角切換 AI 引擎。');
        return;
      }

      const newUpload = {
        id: createId('pend'),
        date: getLocalDateKey(0),
        rawText,
        weightKg: weightKg && !Number.isNaN(weightKg) ? weightKg : null,
        trained: false,
        stepsMet: false,
        imageDataUrl: pendingPhoto ? pendingPhoto.dataUrl : null,
        imageName: pendingPhoto ? pendingPhoto.name : null,
        createdAt: new Date().toISOString(),
      };

      state.pendingUploads.unshift(newUpload);
      saveState();

      document.getElementById('raw-text-input').value = '';
      document.getElementById('quick-weight-input').value = '';
      clearPendingPhoto();

      const shouldAnalyzeNow = forceAnalyze || state.settings.scheduleCadence === 'immediate';
      if (shouldAnalyzeNow) {
        await analyzePendingUploads([newUpload.id]);
        renderAll();
        showToast('已儲存並更新今日統計。');
      } else {
        renderAll();
        showToast('已暫存，將於下次排程自動整理。');
      }
    }

    document.getElementById('raw-drop-form').addEventListener('submit', (e) => {
      e.preventDefault();
      handleDropSubmit(false);
    });

    document.getElementById('save-and-analyze-btn').addEventListener('click', () => {
      handleDropSubmit(true);
    });

    // Analyze all pending
    document.getElementById('analyze-all-btn').addEventListener('click', async () => {
      const btn = document.getElementById('analyze-all-btn');
      btn.disabled = true;
      btn.textContent = '整理中...';
      const count = await analyzePendingUploads();
      renderAll();
      showToast(`已整理 ${count} 筆紀錄並更新圖表。`);
    });

    // Today activity toggles
    function toggleTodayBaseline(field) {
      const todayKey = getLocalDateKey(0);
      if (!state.dailyLogs[todayKey]) {
        state.dailyLogs[todayKey] = { date: todayKey, weightKg: null, trained: false, stepsMet: false };
      }
      state.dailyLogs[todayKey][field] = !state.dailyLogs[todayKey][field];
      saveState();
      renderAll();
    }

    document.getElementById('toggle-today-training').addEventListener('click', () => toggleTodayBaseline('trained'));
    document.getElementById('toggle-today-steps').addEventListener('click', () => toggleTodayBaseline('stepsMet'));

    // Range switcher (scoped strictly to trends panel)
    document.querySelectorAll('#panel-trends .range-btn[data-range]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeRange = btn.dataset.range;
        document.querySelectorAll('#panel-trends .range-btn[data-range]').forEach((b) => b.classList.toggle('is-active', b === btn));
        const rows = computeDailySummaryMap();
        renderTrendsTab(rows, computeWeeklyStatus(rows));
      });
    });

    // Weekly summary & apply budget
    document.getElementById('run-judge-btn').addEventListener('click', () => runWeeklySummaryAndAnalyze({ silent: false }));
    document.getElementById('apply-budget-btn').addEventListener('click', (e) => {
      const nextBudget = Number(e.currentTarget.dataset.budget);
      if (!nextBudget) return;
      state.settings.weeklyKcalBudget = nextBudget;
      saveState();
      renderAll();
      showToast(`已套用週預算：${nextBudget.toLocaleString()} kcal / 週`);
    });

    // Settings forms
    document.getElementById('targets-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      state.settings.heightCm = Number(document.getElementById('set-height').value) || 175;
      state.settings.targetWeeklyLossKg = Number(document.getElementById('set-loss-rate').value) || 0.4;
      state.settings.weeklyKcalBudget = Number(document.getElementById('set-weekly-kcal').value) || 13300;
      state.settings.dailyProteinFloor = Number(document.getElementById('set-protein-floor').value) || 130;
      state.settings.weeklyTrainingTarget = Number(document.getElementById('set-training-target').value) || 3;
      state.settings.dailyStepTarget = Number(document.getElementById('set-step-target').value) || 8000;
      state.settings.scheduleCadence = document.getElementById('set-schedule-cadence').value;
      saveState();
      if (state.settings.scheduleCadence === 'immediate' && state.pendingUploads.length > 0) {
        await analyzePendingUploads();
      }
      renderAll();
      showToast('已儲存目標與排程設定。');
    });

    let testAiAbortController = null;
    const testAiBtn = document.getElementById('test-ai-btn');
    const testAiStatusEl = document.getElementById('test-ai-status');

    function setTestAiStatus(message, statusType = '') {
      if (!testAiStatusEl) return;
      if (!message) {
        testAiStatusEl.hidden = true;
        testAiStatusEl.textContent = '';
        delete testAiStatusEl.dataset.status;
        return;
      }
      testAiStatusEl.hidden = false;
      testAiStatusEl.textContent = message;
      if (statusType) {
        testAiStatusEl.dataset.status = statusType;
      } else {
        delete testAiStatusEl.dataset.status;
      }
    }

    function clearTestAiStatus() {
      if (testAiAbortController) {
        testAiAbortController.abort();
        testAiAbortController = null;
      }
      setTestAiStatus('');
    }

    const providerSelect = document.getElementById('set-ai-provider');
    providerSelect.addEventListener('change', () => {
      clearTestAiStatus();
      const def = AI_DEFAULTS[providerSelect.value];
      if (def) {
        document.getElementById('set-ai-baseurl').value = def.baseUrl;
        document.getElementById('set-ai-model').value = def.model;
      }
      updateAiFieldVisibility();
      updateEffectiveParamsPreview();
    });

    ['set-ai-baseurl', 'set-ai-model', 'set-ai-key', 'set-ai-temp'].forEach((id) => {
      document.getElementById(id).addEventListener('input', () => {
        clearTestAiStatus();
        document.getElementById('temp-display').textContent = document.getElementById('set-ai-temp').value;
        updateEffectiveParamsPreview();
      });
    });

    testAiBtn?.addEventListener('click', async () => {
      const provider = document.getElementById('set-ai-provider').value;
      const baseUrl = document.getElementById('set-ai-baseurl').value.trim();
      const model = document.getElementById('set-ai-model').value.trim();
      const apiKey = document.getElementById('set-ai-key').value.trim();
      const temperature = Number(document.getElementById('set-ai-temp').value);

      if (provider === 'demo') return;
      if (provider === 'gemini' && !apiKey) {
        setTestAiStatus('✕ 請先填入 Gemini API Key', 'error');
        return;
      }
      if (provider === 'openai' && !baseUrl) {
        setTestAiStatus('✕ 請先填入 Endpoint Base URL', 'error');
        return;
      }

      if (testAiAbortController) {
        testAiAbortController.abort();
      }
      const controller = new AbortController();
      testAiAbortController = controller;
      const timeoutId = setTimeout(() => controller.abort(), 12000);
      const startedAt = performance.now();

      testAiBtn.disabled = true;
      testAiBtn.textContent = '測試中…';
      setTestAiStatus('正在測試連線…', 'pending');

      try {
        let res;
        if (provider === 'gemini') {
          const base = (baseUrl || AI_DEFAULTS.gemini.baseUrl).replace(/\/$/, '');
          const url = `${base}/models/${encodeURIComponent(model || AI_DEFAULTS.gemini.model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
          res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              contents: [{ parts: [{ text: 'Reply with {"ok":true}' }] }],
              generationConfig: {
                temperature,
                responseMimeType: 'application/json',
              },
            }),
          });
        } else {
          const base = baseUrl.replace(/\/$/, '');
          const headers = { 'Content-Type': 'application/json' };
          if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
          res = await fetch(`${base}/chat/completions`, {
            method: 'POST',
            headers,
            signal: controller.signal,
            body: JSON.stringify({
              model: model || AI_DEFAULTS.openai.model,
              temperature,
              response_format: { type: 'json_object' },
              messages: [{ role: 'user', content: 'Reply with {"ok":true}' }],
            }),
          });
        }

        if (res.ok) {
          const ms = Math.round(performance.now() - startedAt);
          setTestAiStatus(`✓ 連線成功（${ms} ms）`, 'ok');
        } else {
          let detail = '';
          try {
            const errJson = await res.json();
            const rawMsg = errJson?.error?.message || errJson?.message;
            if (rawMsg) detail = String(rawMsg).slice(0, 100);
          } catch {
            // ignore non-JSON error body
          }
          setTestAiStatus(`✕ 連線失敗（HTTP ${res.status}）${detail ? `：${detail}` : ''}`, 'error');
        }
      } catch (err) {
        if (err?.name === 'AbortError') {
          setTestAiStatus('✕ 連線逾時（超過 12 秒），請檢查網路或端點設定', 'error');
        } else {
          setTestAiStatus('✕ 無法連線（網路異常或目標 API 未開放瀏覽器 CORS）', 'error');
        }
      } finally {
        clearTimeout(timeoutId);
        if (testAiAbortController === controller) {
          testAiAbortController = null;
        }
        testAiBtn.disabled = false;
        testAiBtn.textContent = '測試連線';
      }
    });

    document.getElementById('ai-form').addEventListener('submit', (e) => {
      e.preventDefault();
      state.settings.aiProvider = document.getElementById('set-ai-provider').value;
      state.settings.aiBaseUrl = document.getElementById('set-ai-baseurl').value.trim();
      state.settings.aiModel = document.getElementById('set-ai-model').value.trim();
      state.settings.aiApiKey = document.getElementById('set-ai-key').value.trim();
      state.settings.aiTemperature = Number(document.getElementById('set-ai-temp').value);
      saveState();
      renderAll();
      showToast('已儲存解析設定。');
    });

    // Data controls & native <dialog>
    document.getElementById('reset-demo-btn').addEventListener('click', () => {
      if (
        !state.isDemoData &&
        state.entries.length > 0 &&
        !window.confirm('載入範例資料會覆蓋目前紀錄（解析設定會保留），確定要繼續嗎？')
      ) {
        return;
      }
      state = createDemoState(state.settings);
      saveState();
      renderAll();
      showToast('已載入 21 天範例資料。');
    });

    document.getElementById('export-json-btn').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `body-autopilot-backup-${getLocalDateKey(0)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById('import-json-input').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!parsed || !parsed.settings || !parsed.dailyLogs) {
          throw new Error('JSON 結構不符');
        }
        state = normalizeLoadedState(parsed);
        saveState();
        renderAll();
        showToast('匯入 JSON 備份成功。');
      } catch (err) {
        showToast(`匯入失敗：${err.message}`);
      } finally {
        e.target.value = '';
      }
    });

    const clearDialog = document.getElementById('confirm-clear-dialog');
    document.getElementById('open-clear-dialog-btn').addEventListener('click', () => {
      clearDialog.showModal();
    });
    document.getElementById('cancel-clear-btn').addEventListener('click', () => {
      clearDialog.close();
    });
    clearDialog.addEventListener('click', (e) => {
      if (e.target === clearDialog) clearDialog.close();
    });
    document.getElementById('sync-now-btn')?.addEventListener('click', async () => {
      const btn = document.getElementById('sync-now-btn');
      if (btn) {
        btn.disabled = true;
        btn.textContent = '同步中…';
      }
      try {
        await pullAndReconcileCloudState({ manual: true });
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = '立即同步';
        }
      }
    });

    document.getElementById('confirm-clear-btn').addEventListener('click', () => {
      state = createBlankState(state.settings);
      saveState();
      clearDialog.close();
      renderAll();
      showToast('已清空資料。');
    });
  }

  // ---------- Vercel Blob Cloud Sync (Local-First) ----------
  let cloudSyncTimer = null;
  let mmcConfigSyncTimer = null;
  let mmcConfigSyncWaiters = [];
  let cloudAvailable = typeof window !== 'undefined' && window.location?.protocol !== 'file:';
  let cloudSyncInFlight = false;

  function readLocalTrainSets() {
    try {
      const raw = localStorage.getItem(TRAIN_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function writeLocalTrainSets(list, { emitEvent = true } = {}) {
    try {
      localStorage.setItem(TRAIN_STORAGE_KEY, JSON.stringify(Array.isArray(list) ? list : []));
      if (emitEvent && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('body-autopilot:cloud-synced'));
      }
    } catch {
      // ignore quota error
    }
  }

  function readLocalTemplates() {
    try {
      const raw = localStorage.getItem(TEMPLATE_STORAGE_KEY);
      return sanitizeTemplates(raw ? JSON.parse(raw) : null);
    } catch {
      return { barpath: null, mmc: null };
    }
  }

  function writeLocalTemplates(templates) {
    try {
      localStorage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(sanitizeTemplates(templates)));
    } catch {
      // ignore quota error
    }
  }

  function getMmcConfig() {
    const normalized = sanitizeMmcConfig(state?.settings?.mmcConfig);
    if (state && state.settings) {
      state.settings.mmcConfig = normalized;
    }
    return { ...normalized };
  }

  function emitMmcConfigSynced(detail) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('body-autopilot:mmc-config-synced', { detail }));
    }
  }

  function resolveMmcConfigWaiters(result) {
    const waiters = mmcConfigSyncWaiters;
    mmcConfigSyncWaiters = [];
    for (const resolve of waiters) {
      resolve(result);
    }
  }

  function saveMmcConfig(partial) {
    const current = getMmcConfig();
    const merged = partial && typeof partial === 'object' ? { ...current, ...partial } : current;
    const next = sanitizeMmcConfig(merged, current);
    state.settings.mmcConfig = next;
    saveState({ skipCloud: true });

    if (!cloudAvailable) {
      const localResult = {
        ok: true,
        mode: 'local',
        syncedAt: state.updatedAt,
        config: { ...next },
      };
      emitMmcConfigSynced(localResult);
      return Promise.resolve(localResult);
    }

    if (cloudSyncTimer) {
      clearTimeout(cloudSyncTimer);
      cloudSyncTimer = null;
    }
    if (mmcConfigSyncTimer) {
      clearTimeout(mmcConfigSyncTimer);
      mmcConfigSyncTimer = null;
    }

    return new Promise((resolve) => {
      mmcConfigSyncWaiters.push(resolve);
      mmcConfigSyncTimer = setTimeout(async () => {
        mmcConfigSyncTimer = null;
        const ok = await pushCloudState();
        const result = {
          ok,
          mode: ok ? 'cloud' : (cloudAvailable ? 'error' : 'local'),
          syncedAt: ok ? state.updatedAt : null,
          config: getMmcConfig(),
        };
        emitMmcConfigSynced(result);
        resolveMmcConfigWaiters(result);
      }, MMC_CONFIG_DEBOUNCE_MS);
    });
  }

  function hasMeaningfulLocalData() {
    const templates = readLocalTemplates();
    const hasMmcTemplate = Boolean(
      templates.mmc &&
      (Array.isArray(templates.mmc.mu) ||
        (templates.mmc.byExercise &&
          typeof templates.mmc.byExercise === 'object' &&
          Object.keys(templates.mmc.byExercise).length > 0))
    );
    return (
      !state.isDemoData &&
      (state.entries.length > 0 ||
        Object.keys(state.dailyLogs).length > 0 ||
        state.pendingUploads.length > 0 ||
        readLocalTrainSets().length > 0 ||
        Boolean(templates.barpath || hasMmcTemplate) ||
        !isDefaultMmcConfig(state.settings?.mmcConfig))
    );
  }

  function formatSyncClock(isoStr) {
    const d = isoStr ? new Date(isoStr) : new Date();
    if (Number.isNaN(d.getTime())) return '剛剛';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function setCloudSyncStatus(text, syncState = '') {
    if (typeof document === 'undefined') return;
    const el = document.getElementById('cloud-sync-status');
    if (!el) return;
    el.textContent = text;
    if (syncState) {
      el.dataset.syncState = syncState;
    } else {
      delete el.dataset.syncState;
    }
  }

  async function pushCloudState({ keepalive = false, manual = false } = {}) {
    if (!cloudAvailable) return false;

    const updatedAt = state.updatedAt || new Date().toISOString();
    state.updatedAt = updatedAt;

    const mmcConfig = getMmcConfig();
    const body = JSON.stringify({
      version: 1,
      updatedAt,
      appState: state,
      trainSets: readLocalTrainSets(),
      templates: readLocalTemplates(),
      mmcConfig,
    });

    const fetchOpts = {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body,
    };
    if (keepalive && body.length < 55000) {
      fetchOpts.keepalive = true;
    }

    try {
      const res = await fetch(CLOUD_API_URL, fetchOpts);
      if (res.status === 404 || res.status === 405) {
        cloudAvailable = false;
        setCloudSyncStatus('雲端同步：僅本機模式');
        return false;
      }
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try {
          const errJson = await res.json();
          if (errJson?.error) msg = errJson.error;
        } catch {
          // ignore
        }
        setCloudSyncStatus(`雲端同步失敗（${msg}）`, 'error');
        if (manual) showToast(`雲端同步失敗：${msg}`);
        return false;
      }
      setCloudSyncStatus(`雲端同步：已同步至 Vercel Blob（${formatSyncClock(updatedAt)}）`, 'ok');
      if (manual) showToast('已同步至 Vercel Blob。');
      return true;
    } catch {
      setCloudSyncStatus('雲端同步：離線或連線異常', 'error');
      if (manual) showToast('目前離線或無法連線至雲端。');
      return false;
    }
  }

  function scheduleCloudSync() {
    if (!cloudAvailable) return;
    if (mmcConfigSyncTimer) return;
    if (cloudSyncTimer) {
      clearTimeout(cloudSyncTimer);
    }
    cloudSyncTimer = setTimeout(() => {
      cloudSyncTimer = null;
      pushCloudState();
    }, 800);
  }

  async function pullAndReconcileCloudState({ manual = false } = {}) {
    if (typeof window === 'undefined' || window.location?.protocol === 'file:') {
      cloudAvailable = false;
      setCloudSyncStatus('雲端同步：僅本機模式');
      return;
    }
    if (cloudSyncInFlight) return;
    cloudSyncInFlight = true;
    if (manual) cloudAvailable = true;

    try {
      const res = await fetch(CLOUD_API_URL, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      });

      const contentType = res.headers.get('content-type') || '';
      if (res.status === 404 || res.status === 405 || !contentType.includes('application/json')) {
        cloudAvailable = false;
        setCloudSyncStatus('雲端同步：僅本機模式');
        if (manual) showToast('目前環境未啟用 Vercel Blob API，僅使用本機儲存。');
        return;
      }

      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try {
          const errJson = await res.json();
          if (errJson?.error) msg = errJson.error;
        } catch {
          // ignore
        }
        setCloudSyncStatus(`雲端同步失敗（${msg}）`, 'error');
        if (manual) showToast(`雲端同步失敗：${msg}`);
        return;
      }

      const payload = await res.json();
      if (!payload?.exists || !payload?.data) {
        if (hasMeaningfulLocalData() || manual) {
          await pushCloudState({ manual });
        } else {
          setCloudSyncStatus('雲端同步：已連線（尚無雲端紀錄）');
        }
        return;
      }

      const cloudData = payload.data;
      const cloudTs = Date.parse(cloudData.updatedAt || '') || 0;
      const localTs = Date.parse(state.updatedAt || '') || 0;
      const cloudHasReal = Boolean(cloudData.appState && !cloudData.appState.isDemoData);

      if (cloudTs > localTs || (!hasMeaningfulLocalData() && cloudHasReal)) {
        if (cloudData.appState && typeof cloudData.appState === 'object') {
          const normalized = normalizeLoadedState(cloudData.appState);
          if (cloudData.mmcConfig && typeof cloudData.mmcConfig === 'object') {
            normalized.settings.mmcConfig = sanitizeMmcConfig(cloudData.mmcConfig, normalized.settings.mmcConfig);
          }
          normalized.updatedAt = cloudData.updatedAt || new Date().toISOString();
          state = normalized;
          saveState({ skipCloud: true, skipTimestamp: true });
        } else if (cloudData.mmcConfig && typeof cloudData.mmcConfig === 'object') {
          state.settings.mmcConfig = sanitizeMmcConfig(cloudData.mmcConfig, state.settings.mmcConfig);
          saveState({ skipCloud: true, skipTimestamp: true });
        }
        if (Array.isArray(cloudData.trainSets)) {
          writeLocalTrainSets(cloudData.trainSets, { emitEvent: false });
        }
        if (cloudData.templates && typeof cloudData.templates === 'object') {
          writeLocalTemplates(cloudData.templates);
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('body-autopilot:cloud-synced', {
            detail: {
              updatedAt: cloudData.updatedAt || state.updatedAt,
              mmcConfig: getMmcConfig(),
              templates: readLocalTemplates(),
            },
          }));
        }
        renderAll();
        setCloudSyncStatus(`雲端同步：已載入最新雲端資料（${formatSyncClock(cloudData.updatedAt)}）`, 'ok');
        if (manual) showToast('已從 Vercel Blob 同步最新資料。');
      } else if (localTs > cloudTs) {
        await pushCloudState({ manual });
      } else {
        setCloudSyncStatus(`雲端同步：已與 Vercel Blob 同步（${formatSyncClock(cloudData.updatedAt)}）`, 'ok');
        if (manual) showToast('資料已是最新狀態。');
      }
    } catch {
      setCloudSyncStatus('雲端同步：離線或無法連線', 'error');
      if (manual) showToast('無法連線至雲端同步端點。');
    } finally {
      cloudSyncInFlight = false;
    }
  }

  // ---------- Low-Interruption Auto-Scheduler ----------
  let schedulerBusy = false;

  function getNextScheduledTime(cadence, lastRunIso) {
    if (cadence === 'immediate') return new Date(0);
    if (cadence === 'manual_only') return null;

    const last = new Date(lastRunIso || Date.now());
    if (Number.isNaN(last.getTime())) return null;

    if (cadence === 'daily_22') {
      const next = new Date(last);
      next.setHours(22, 0, 0, 0);
      if (next <= last) next.setDate(next.getDate() + 1);
      return next;
    }

    if (cadence === 'every_3_days') {
      return new Date(last.getTime() + 3 * 24 * 60 * 60 * 1000);
    }

    if (cadence === 'weekly_sun') {
      const next = new Date(last);
      const daysUntilSun = (7 - next.getDay()) % 7;
      next.setDate(next.getDate() + daysUntilSun);
      next.setHours(21, 0, 0, 0);
      if (next <= last) next.setDate(next.getDate() + 7);
      return next;
    }

    return null;
  }

  function formatNextScheduleLabel(cadence, lastRunIso) {
    if (cadence === 'immediate') return '儲存時立即計算';
    if (cadence === 'manual_only') return '僅手動整理';
    const next = getNextScheduledTime(cadence, lastRunIso);
    if (!next) return SCHEDULE_LABELS[cadence] || '';
    const m = next.getMonth() + 1;
    const d = next.getDate();
    const hh = String(next.getHours()).padStart(2, '0');
    const mm = String(next.getMinutes()).padStart(2, '0');
    return `下次自動整理：${m}/${d} ${hh}:${mm}`;
  }

  async function runAutoScheduleIfDue() {
    const cadence = state.settings.scheduleCadence;
    if (cadence === 'manual_only' || schedulerBusy) return;

    const now = new Date();
    const nextRun = getNextScheduledTime(cadence, state.scheduler?.lastAutoRunAt);
    if (!nextRun || now < nextRun) return;

    const hasPending = state.pendingUploads.length > 0;
    const needWeeklySummary = cadence === 'weekly_sun';
    if (!hasPending && !needWeeklySummary) {
      state.scheduler = { lastAutoRunAt: now.toISOString() };
      saveState();
      return;
    }

    schedulerBusy = true;
    try {
      if (needWeeklySummary) {
        await runWeeklySummaryAndAnalyze({ silent: true });
      } else if (hasPending) {
        await analyzePendingUploads();
      }
      state.scheduler = { lastAutoRunAt: now.toISOString() };
      saveState();
      renderAll();
    } finally {
      schedulerBusy = false;
    }
  }

  function initAutoScheduler() {
    runAutoScheduleIfDue();
    setInterval(runAutoScheduleIfDue, 60000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        if (cloudSyncTimer || mmcConfigSyncTimer) {
          if (cloudSyncTimer) {
            clearTimeout(cloudSyncTimer);
            cloudSyncTimer = null;
          }
          const hadMmcPending = Boolean(mmcConfigSyncTimer);
          if (mmcConfigSyncTimer) {
            clearTimeout(mmcConfigSyncTimer);
            mmcConfigSyncTimer = null;
          }
          pushCloudState({ keepalive: true }).then((ok) => {
            if (hadMmcPending) {
              const result = {
                ok,
                mode: ok ? 'cloud' : (cloudAvailable ? 'error' : 'local'),
                syncedAt: ok ? state.updatedAt : null,
                config: getMmcConfig(),
              };
              emitMmcConfigSynced(result);
              resolveMmcConfigWaiters(result);
            }
          });
        }
      } else if (document.visibilityState === 'visible') {
        runAutoScheduleIfDue();
        pullAndReconcileCloudState({ manual: false });
      }
    });
  }

  function markTodayTrained() {
    const todayKey = getLocalDateKey(0);
    if (!state.dailyLogs[todayKey]) {
      state.dailyLogs[todayKey] = { date: todayKey, weightKg: null, trained: false, stepsMet: false };
    }
    state.dailyLogs[todayKey].trained = true;
    saveState();
    renderAll();
  }

  if (typeof window !== 'undefined') {
    window.BodyAutopilotBridge = {
      markTodayTrained,
      showToast,
      scheduleCloudSync,
      getMmcConfig,
      saveMmcConfig,
    };
  }

  // Boot (browser) or export scheduler helpers (Node unit tests)
  if (typeof document !== 'undefined') {
    if (document.body) document.body.dataset.tab = 'upload';
    bindEvents();
    renderAll();
    initAutoScheduler();
    pullAndReconcileCloudState({ manual: false });
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      DEFAULT_MMC_CONFIG,
      sanitizeMmcConfig,
      sanitizeTemplates,
      getMmcConfig,
      saveMmcConfig,
      getNextScheduledTime,
      formatNextScheduleLabel,
    };
  }
})();
