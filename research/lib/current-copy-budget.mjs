import { keyUpdateRecords } from "./current-shape.mjs";

export const CURRENT_CENTER_COPY_BUDGET = Object.freeze({
  maxKeyUpdates: 4,
  summaryGraphemes: Object.freeze({
    en: 340,
    th: 310,
    kh: 240,
  }),
  keyUpdateGraphemes: Object.freeze({
    en: 145,
    th: 130,
    kh: 115,
  }),
  totalGraphemes: Object.freeze({
    en: 900,
    th: 800,
    kh: 670,
  }),
});

export const CURRENT_SIDE_COPY_BUDGET = Object.freeze({
  summaryGraphemes: Object.freeze({
    en: 640,
    th: 520,
    kh: 420,
  }),
  activityDetailsGraphemes: Object.freeze({
    en: 300,
    th: 250,
    kh: 210,
  }),
});

const segmenters = new Map();

export function graphemeCount(value, locale = "en") {
  if (!value) return 0;
  let segmenter = segmenters.get(locale);
  if (!segmenter) {
    segmenter = new Intl.Segmenter(locale, { granularity: "grapheme" });
    segmenters.set(locale, segmenter);
  }
  return [...segmenter.segment(String(value))].length;
}

export function currentCenterCopyUsage(summary) {
  const updates = keyUpdateRecords(summary);
  const languages = {
    en: { locale: "en", summary: summary?.summary, field: "text" },
    th: { locale: "th", summary: summary?.summaryTh, field: "textTh" },
    kh: { locale: "km", summary: summary?.summaryKh, field: "textKh" },
  };

  const usage = { keyUpdates: updates.length, languages: {} };
  for (const [language, config] of Object.entries(languages)) {
    const summaryGraphemes = graphemeCount(config.summary, config.locale);
    const keyUpdateGraphemes = updates.map((update) => graphemeCount(update?.[config.field], config.locale));
    usage.languages[language] = {
      summaryGraphemes,
      keyUpdateGraphemes,
      totalGraphemes: summaryGraphemes + keyUpdateGraphemes.reduce((sum, value) => sum + value, 0),
    };
  }
  return usage;
}

export function currentCenterCopyBudgetIssues(summary) {
  const usage = currentCenterCopyUsage(summary);
  const issues = [];
  if (usage.keyUpdates > CURRENT_CENTER_COPY_BUDGET.maxKeyUpdates) {
    issues.push(`keyUpdates ${usage.keyUpdates} exceeds ${CURRENT_CENTER_COPY_BUDGET.maxKeyUpdates}`);
  }

  for (const language of ["en", "th", "kh"]) {
    const languageUsage = usage.languages[language];
    const summaryLimit = CURRENT_CENTER_COPY_BUDGET.summaryGraphemes[language];
    if (languageUsage.summaryGraphemes > summaryLimit) {
      issues.push(`${language} summary ${languageUsage.summaryGraphemes} graphemes exceeds ${summaryLimit}`);
    }

    const updateLimit = CURRENT_CENTER_COPY_BUDGET.keyUpdateGraphemes[language];
    languageUsage.keyUpdateGraphemes.forEach((actual, index) => {
      if (actual > updateLimit) {
        issues.push(`${language} keyUpdate[${index}] ${actual} graphemes exceeds ${updateLimit}`);
      }
    });

    const totalLimit = CURRENT_CENTER_COPY_BUDGET.totalGraphemes[language];
    if (languageUsage.totalGraphemes > totalLimit) {
      issues.push(`${language} total ${languageUsage.totalGraphemes} graphemes exceeds ${totalLimit}`);
    }
  }
  return issues;
}

export function currentSideCopyUsage(side) {
  const languages = {
    en: { locale: "en", summary: side?.summary, activityDetails: side?.activityDetails },
    th: { locale: "th", summary: side?.summaryTh, activityDetails: side?.activityDetailsTh },
    kh: { locale: "km", summary: side?.summaryKh, activityDetails: side?.activityDetailsKh },
  };
  const usage = { languages: {} };
  for (const [language, config] of Object.entries(languages)) {
    usage.languages[language] = {
      summaryGraphemes: graphemeCount(config.summary, config.locale),
      activityDetailsGraphemes: graphemeCount(config.activityDetails, config.locale),
    };
  }
  return usage;
}

export function currentSideCopyBudgetIssues(side) {
  const usage = currentSideCopyUsage(side);
  const issues = [];
  for (const language of ["en", "th", "kh"]) {
    const languageUsage = usage.languages[language];
    const summaryLimit = CURRENT_SIDE_COPY_BUDGET.summaryGraphemes[language];
    if (languageUsage.summaryGraphemes > summaryLimit) {
      issues.push(`${language} summary ${languageUsage.summaryGraphemes} graphemes exceeds ${summaryLimit}`);
    }
    const activityLimit = CURRENT_SIDE_COPY_BUDGET.activityDetailsGraphemes[language];
    if (languageUsage.activityDetailsGraphemes > activityLimit) {
      issues.push(`${language} activityDetails ${languageUsage.activityDetailsGraphemes} graphemes exceeds ${activityLimit}`);
    }
  }
  return issues;
}

export function summarizeCurrentCopyBudget({ summary, thailand, cambodia }) {
  const formatTriple = (obj, field) => `${obj.en[field]}/${obj.th[field]}/${obj.kh[field]}`;
  const center = summary ? currentCenterCopyUsage(summary) : null;
  const th = thailand ? currentSideCopyUsage(thailand) : null;
  const kh = cambodia ? currentSideCopyUsage(cambodia) : null;
  return {
    center: center ? {
      summary: formatTriple(center.languages, "summaryGraphemes"),
      summaryLimit: `${CURRENT_CENTER_COPY_BUDGET.summaryGraphemes.en}/${CURRENT_CENTER_COPY_BUDGET.summaryGraphemes.th}/${CURRENT_CENTER_COPY_BUDGET.summaryGraphemes.kh}`,
      keyUpdates: center.keyUpdates,
      keyUpdateMax: `${Math.max(0, ...center.languages.en.keyUpdateGraphemes)}/${Math.max(0, ...center.languages.th.keyUpdateGraphemes)}/${Math.max(0, ...center.languages.kh.keyUpdateGraphemes)}`,
      keyUpdateLimit: `${CURRENT_CENTER_COPY_BUDGET.keyUpdateGraphemes.en}/${CURRENT_CENTER_COPY_BUDGET.keyUpdateGraphemes.th}/${CURRENT_CENTER_COPY_BUDGET.keyUpdateGraphemes.kh}`,
      total: formatTriple(center.languages, "totalGraphemes"),
      totalLimit: `${CURRENT_CENTER_COPY_BUDGET.totalGraphemes.en}/${CURRENT_CENTER_COPY_BUDGET.totalGraphemes.th}/${CURRENT_CENTER_COPY_BUDGET.totalGraphemes.kh}`,
    } : null,
    thailand: th ? {
      summary: formatTriple(th.languages, "summaryGraphemes"),
      summaryLimit: `${CURRENT_SIDE_COPY_BUDGET.summaryGraphemes.en}/${CURRENT_SIDE_COPY_BUDGET.summaryGraphemes.th}/${CURRENT_SIDE_COPY_BUDGET.summaryGraphemes.kh}`,
      activityDetails: formatTriple(th.languages, "activityDetailsGraphemes"),
      activityDetailsLimit: `${CURRENT_SIDE_COPY_BUDGET.activityDetailsGraphemes.en}/${CURRENT_SIDE_COPY_BUDGET.activityDetailsGraphemes.th}/${CURRENT_SIDE_COPY_BUDGET.activityDetailsGraphemes.kh}`,
    } : null,
    cambodia: kh ? {
      summary: formatTriple(kh.languages, "summaryGraphemes"),
      summaryLimit: `${CURRENT_SIDE_COPY_BUDGET.summaryGraphemes.en}/${CURRENT_SIDE_COPY_BUDGET.summaryGraphemes.th}/${CURRENT_SIDE_COPY_BUDGET.summaryGraphemes.kh}`,
      activityDetails: formatTriple(kh.languages, "activityDetailsGraphemes"),
      activityDetailsLimit: `${CURRENT_SIDE_COPY_BUDGET.activityDetailsGraphemes.en}/${CURRENT_SIDE_COPY_BUDGET.activityDetailsGraphemes.th}/${CURRENT_SIDE_COPY_BUDGET.activityDetailsGraphemes.kh}`,
    } : null,
  };
}
