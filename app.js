"use strict";

const DB_NAME = "job-post-analytics";
const DB_VERSION = 1;
const STORE = "jobs";
const DICTIONARY_STORAGE_KEY = "job-post-dictionaries";
const INCOME_FILTER_MIN = 0;
const INCOME_FILTER_MAX = 3000;
const INCOME_FILTER_STEP = 50;
const SKILL_TREND_VISIBLE_LIMIT = 10;
const CERTIFICATION_TREND_VISIBLE_LIMIT = 8;
const COMPANY_TREND_VISIBLE_LIMIT = 4;
const CERTIFICATION_ALIASES = {
  "応用情報処理技術者": "応用情報技術者",
  "基本情報処理技術者": "基本情報技術者",
  "project management professional": "PMP",
  "project manager professional": "PMP",
  "pmp": "PMP",
  "aws certified solutions architect": "AWS Certified Solutions Architect - Associate",
  "aws certified solutions architect - associate": "AWS Certified Solutions Architect - Associate",
  "aws certified solutions architect associate": "AWS Certified Solutions Architect - Associate",
  "aws solutions architect": "AWS Certified Solutions Architect - Associate",
  "aws certified developer": "AWS Certified Developer - Associate",
  "aws certified sysops administrator": "AWS Certified CloudOps Engineer - Associate",
  "aws certified devops engineer": "AWS Certified DevOps Engineer - Professional",
  "aws certified security": "AWS Certified Security - Specialty",
  "aws certified machine learning": "AWS Certified Machine Learning - Specialty",
  "google cloud cloud digital leader": "Cloud Digital Leader",
  "google cloud generative ai leader": "Generative AI Leader",
  "google cloud associate cloud engineer": "Associate Cloud Engineer",
  "google cloud associate google workspace administrator": "Associate Google Workspace Administrator",
  "google cloud associate data practitioner": "Associate Data Practitioner",
  "google cloud professional cloud architect": "Professional Cloud Architect",
  "google cloud professional cloud database engineer": "Professional Cloud Database Engineer",
  "google cloud professional cloud developer": "Professional Cloud Developer",
  "google cloud professional data engineer": "Professional Data Engineer",
  "google cloud professional cloud devops engineer": "Professional Cloud DevOps Engineer",
  "google cloud professional cloud security engineer": "Professional Cloud Security Engineer",
  "google cloud professional cloud network engineer": "Professional Cloud Network Engineer",
  "google cloud professional machine learning engineer": "Professional Machine Learning Engineer",
  "google cloud professional security operations engineer": "Professional Security Operations Engineer",
  "csm": "Certified ScrumMaster",
  "cspo": "Certified Scrum Product Owner",
  "psm": "Professional Scrum Master",
  "pspo": "Professional Scrum Product Owner",
  "itil foundation": "ITIL Foundation",
  "認定スクラムマスター": "Certified ScrumMaster",
  "aws認定クラウドプラクティショナー": "AWS Certified Cloud Practitioner",
  "aws認定ソリューションアーキテクトアソシエイト": "AWS Certified Solutions Architect - Associate",
  "aws認定ソリューションアーキテクトプロフェッショナル": "AWS Certified Solutions Architect - Professional",
  "応用情報技術者資格": "応用情報技術者",
  "基本情報技術者資格": "基本情報技術者",
  "プロジェクトマネージャ試験": "プロジェクトマネージャ",
  "システムアーキテクト試験": "システムアーキテクト",
  "データベース": "データベーススペシャリスト",
  "データベーススペシャリスト試験": "データベーススペシャリスト",
  "ネットワーク": "ネットワークスペシャリスト",
  "ネットワークスペシャリスト試験": "ネットワークスペシャリスト",
  "情報処理安全確保支援士試験": "情報処理安全確保支援士",
  "応用情報技術者試験": "応用情報技術者",
  "基本情報技術者試験": "基本情報技術者",
  "itパスポート試験": "ITパスポート",
  "情報セキュリティマネジメント試験": "情報セキュリティマネジメント",
  "itストラテジスト試験": "ITストラテジスト",
  "エンベデッドシステムスペシャリスト試験": "エンベデッドシステムスペシャリスト",
  "itサービスマネージャ試験": "ITサービスマネージャ",
  "システム監査技術者試験": "システム監査技術者"
};
const EXCLUDED_CERTIFICATIONS = new Set(["ipa", "情報処理技術者"]);
const NON_CERTIFICATION_PRODUCTS = new Set(["sap s/4hana", "oracle cloud scm", "kinaxis maestro", "anaplan", "mcframe", "ascm"]);
const NOISE_SKILLS = new Set(["顧客", "推進", "企画", "標準", "知見", "社会情勢", "都道府県", "開発メンバー", "Ｃ＋", "Ｃ♯", "IPA"]);
const GENERIC_SKILL_TERMS = new Set(["開発", "設計", "導入", "実装", "展開", "検証", "評価", "研究", "運用", "保守", "提案", "オープン", "リーダー", "アーキテクト", "マネジメント", "技術動向", "標準ツール整備", "IT関連製品", "システム知識", "生産", "販売", "銀行", "ドメイン", "日本語", "英語力", "英会話", "ASCM", "BPR×AI"]);
const REQUIREMENT_HEADINGS = ["【応募条件原文（必須）】", "【応募条件原文（歓迎）】"];
const SOURCE_ARCHIVE_PREFIX = "JOB_SOURCE_ARCHIVE_V1\n";
let skillAliasIndex;
let skillAliasSource;
let canonicalSkillIndex;
let canonicalSkillSource;
let certificationIndex;
let certificationSource;
const settingsUi = { tab: "skill", dirty: false, page: 1 };
let dictionaryUsageCache;
let dictionaryUsageJobs;

function encodeJobReference(job) {
  if (!job.sourceDocument && !job.salaryEstimate) return job.referenceInfo || "";
  return SOURCE_ARCHIVE_PREFIX + JSON.stringify({ referenceInfo: job.referenceInfo || "", sourceDocument: job.sourceDocument || null, salaryEstimate: job.salaryEstimate || null });
}

function decodeJobReference(value) {
  if (!String(value || "").startsWith(SOURCE_ARCHIVE_PREFIX)) return { referenceInfo: value || "", sourceDocument: null };
  try { return JSON.parse(value.slice(SOURCE_ARCHIVE_PREFIX.length)); }
  catch { throw new Error("保存された求人全文を読み込めません。元データを確認してください。"); }
}

function buildRequirementReference(reference, required, preferred) {
  const cleanReference = String(reference || "").split(REQUIREMENT_HEADINGS[0])[0].trim();
  return [cleanReference, `${REQUIREMENT_HEADINGS[0]}\n${required || ""}\n${REQUIREMENT_HEADINGS[1]}\n${preferred || ""}`].filter(Boolean).join("\n\n");
}

function getRequirementRaw(job) {
  const reference = job.referenceInfo || "";
  const start = reference.indexOf(REQUIREMENT_HEADINGS[0]);
  if (start >= 0) {
    const parts = reference.slice(start + REQUIREMENT_HEADINGS[0].length).split(REQUIREMENT_HEADINGS[1]);
    return { required: parts[0].trim(), preferred: (parts[1] || "").trim(), reliable: true };
  }
  const required = job.requiredCertifications || "";
  const preferred = job.preferredCertifications || "";
  return { required, preferred, reliable: /【MUST】|【WANT】|【必須|◆応募/.test(required + preferred)
    || (/経験|スキル|知識|応募要件/.test(required + preferred) && (required + preferred).length > 80) };
}

function splitMixedRequirements(required, preferred) {
  function split(text, fallback) {
    const result = { required: [], preferred: [] };
    const parts = String(text || "").split(/(【MUST】|【WANT】|【必須[^】]*】|【歓迎[^】]*】|◆歓迎要件|◆望ましい経験・スキル)/);
    let kind = fallback;
    for (const part of parts) {
      if (/^(【MUST】|【必須)/.test(part)) kind = "required";
      else if (/^(【WANT】|【歓迎|◆歓迎|◆望ましい)/.test(part)) kind = "preferred";
      else if (part.trim()) result[kind].push(part.trim());
    }
    return result;
  }
  const left = split(required, "required");
  const right = split(preferred, "preferred");
  return { required: [...new Set([...left.required, ...right.required])].join("\n"), preferred: [...new Set([...left.preferred, ...right.preferred])].join("\n") };
}

function repairJobRequirements(job) {
  const raw = getRequirementRaw(job);
  const sections = splitMixedRequirements(raw.required, raw.preferred);
  const parser = getCompanyParser(job.company);
  const requiredSkills = compactSkillList(raw.reliable ? extractSkillsFromText(sections.required, parser) : cleanSkillList(job.requiredSkills || [], parser));
  const preferredSkills = compactSkillList(raw.reliable ? extractSkillsFromText(sections.preferred, parser) : cleanSkillList(job.preferredSkills || [], parser)).filter(skill => !requiredSkills.includes(skill));
  const requiredCertifications = extractCertificationsFromText([sections.required, ...(job.requiredSkills || []).filter(isCertificationOnlySkill)].join("\n"));
  const preferredCertifications = extractCertificationsFromText([sections.preferred, ...(job.preferredSkills || []).filter(isCertificationOnlySkill)].join("\n")).filter(name => !requiredCertifications.includes(name));
  return {
    ...job,
    requiredSkills,
    preferredSkills,
    requiredCertifications: requiredCertifications.join(" / "),
    preferredCertifications: preferredCertifications.join(" / "),
    referenceInfo: raw.reliable ? buildRequirementReference(job.referenceInfo, sections.required, sections.preferred) : job.referenceInfo || ""
  };
}

function classifyJobDomain(job) {
  const title = String(job.title || "").normalize("NFKC");
  if (/説明会|職種一覧に該当しない|キャリア登録|エントリー登録/.test(title)) return "non-it";
  const text = [job.description, job.requiredCertifications, job.referenceInfo].join(" ").normalize("NFKC");
  const technicalTitle = /ソフトウェア|システム|データ|クラウド|ネットワーク|組み込み|\bIT\b|\bUI\b|\bUX\b|Web|software|data engineer|data scientist/i.test(title);
  if (/アーティスト|マーケティング|広報|人事|労務|総務|法務|財務|会計|経理|税務|生産技術|購買|調達|製造ライン|組立|産業保健|医師|看護|不動産/.test(title) && !technicalTitle) return "non-it";
  if (/Quote to Cash|Accounting|Payroll|Recruiter|Human Resources|Sales Operations|Financial Analyst/i.test(title)
    && !/Engineer|Developer|Architect|IT|システム|ソフトウェア|データ/i.test(title)) return "non-it";
  if (/3DCGアーティスト|人事採用|経理事務|一般事務|産業保健師|調理|清掃|介護職/.test(title)) return "non-it";
  if (/BPO運用|業務BPO/.test(title) && !/システム開発|ソフトウェア開発|プログラミング|サーバ.*(?:運用|管理)/.test(text)) return "non-it";
  if (/ソフトウェア|アプリ|クラウド|データ分析|データ基盤|データサイエン|ネットワーク|組み込み|プログラム|スクラム|アジャイル|情報システム|システム開発|システム構築|インフラ|Web|テクノロジー|Technology Transformation|(?:^|[^A-Za-z])(?:IT|AI|DX|CPU|HPC|AWS|Azure|Python|Java|SQL|SAP|ERP|RPA|ServiceNow|DevOps|SRE|software|cloud|cybersecurity|data engineer|data scientist)(?:$|[^A-Za-z])/i.test(title + " " + text)) return "it";
  return "review";
}

function isSalesJob(job) {
  const title = String(job.title || "").normalize("NFKC");
  // 営業領域のアプリ開発は開発職。顧客の業務領域と募集職種を区別する。
  const roleTitle = title.replace(/営業(?:領域|分野|部門|業務)(?:向け)?/g, "");
  return /営業|プリセールス|セールスエンジニア|アカウント(?:担当|マネージャ)|\bsales\b|account (?:manager|executive)|business development (?:manager|representative)/i.test(roleTitle);
}
const EXCLUDED_SKILL_PATTERNS = [
  /など$/,
  /チーム$/,
  /判断し$/,
  /^【.+】/,
  /【.+】/,
  /^(言語|工程|役割|担当|業務|職務|チーム|部門|部署|組織)$/,
  /(以下|上記|下記|経験|知識|スキル|条件|歓迎|必須|応募|求める|業務|職務|言語).{4,}/
];

const state = {
  jobs: [],
  db: null,
  supabase: null,
  manualDraft: null,
  activeFacetFilters: [],
  sortKey: "default",
  regionFilter: "",
  incomeFilter: {
    min: INCOME_FILTER_MIN,
    max: INCOME_FILTER_MAX
  },
  // The list renders at most this many cards; "もっと見る" raises it.
  jobListLimit: 100,
  jobListSignature: ""
};

// Bumped after every successful write so later reads bypass the edge cache
// (the Worker keys its cache by URL, and reads carry this token as __v).
let dbCacheEpoch = 0;

const els = {
  tabs: document.querySelectorAll(".tab"),
  settingsButton: document.querySelector(".settings-button"),
  views: document.querySelectorAll(".view"),
  jobCount: document.querySelector("#jobCount"),
  companyCount: document.querySelector("#companyCount"),
  representativeCompanies: document.querySelector("#representativeCompanies"),
  avgIncome: document.querySelector("#avgIncome"),
  skillTypeFilter: document.querySelector("#skillTypeFilter"),
  resetSkillFilters: document.querySelector("#resetSkillFilters"),
  skillChart: document.querySelector("#skillChart"),
  incomeMinRange: document.querySelector("#incomeMinRange"),
  incomeMaxRange: document.querySelector("#incomeMaxRange"),
  incomeFilterValue: document.querySelector("#incomeFilterValue"),
  incomeFilterMinLabel: document.querySelector("#incomeFilterMinLabel"),
  incomeFilterMaxLabel: document.querySelector("#incomeFilterMaxLabel"),
  resetIncomeFilter: document.querySelector("#resetIncomeFilter"),
  certificationChart: document.querySelector("#certificationChart"),
  resetCertificationFilters: document.querySelector("#resetCertificationFilters"),
  companyChart: document.querySelector("#companyChart"),
  resetCompanyFilters: document.querySelector("#resetCompanyFilters"),
  searchInput: document.querySelector("#searchInput"),
  sortMenuButton: document.querySelector("#sortMenuButton"),
  sortMenu: document.querySelector("#sortMenu"),
  jobList: document.querySelector("#jobList"),
  jobListMore: document.querySelector("#jobListMore"),
  jobListMoreButton: document.querySelector("#jobListMoreButton"),
  jobListMoreCount: document.querySelector("#jobListMoreCount"),
  regionFilter: document.querySelector("#regionFilter"),
  regionCount: document.querySelector("#regionCount"),
  resultCount: document.querySelector("#resultCount"),
  activeFilters: document.querySelector("#activeFilters"),
  resetAllFilters: document.querySelector("#resetAllFilters"),
  crawlForm: document.querySelector("#crawlForm"),
  crawlCompanySelect: document.querySelector("#crawlCompanySelect"),
  crawlUrl: document.querySelector("#crawlUrl"),
  companyName: document.querySelector("#companyName"),
  crawlLimit: document.querySelector("#crawlLimit"),
  crawlStatus: document.querySelector("#crawlStatus"),
  crawlPreview: document.querySelector("#crawlPreview"),
  manualForm: document.querySelector("#manualForm"),
  manualCompanySelect: document.querySelector("#manualCompanySelect"),
  manualCompanyName: document.querySelector("#manualCompanyName"),
  manualText: document.querySelector("#manualText"),
  manualStatus: document.querySelector("#manualStatus"),
  manualPreview: document.querySelector("#manualPreview"),
  manualEditor: document.querySelector("#manualEditor"),
  dictionaryForm: document.querySelector("#dictionaryForm"),
  skillDictionaryEditor: document.querySelector("#skillDictionaryEditor"),
  skillCategoryEditor: document.querySelector("#skillCategoryEditor"),
  certificationDictionaryEditor: document.querySelector("#certificationDictionaryEditor"),
  skillDictionaryCount: document.querySelector("#skillDictionaryCount"),
  certificationDictionaryCount: document.querySelector("#certificationDictionaryCount"),
  dictionaryStatus: document.querySelector("#dictionaryStatus"),
  resetDictionaryButton: document.querySelector("#resetDictionaryButton"),
  cleanupDataButton: document.querySelector("#cleanupDataButton"),
  settingsJobStatus: document.querySelector("#settingsJobStatus"),
  settingsJobList: document.querySelector("#settingsJobList"),
  template: document.querySelector("#jobCardTemplate"),
  jobModal: document.querySelector("#jobModal"),
  jobModalBody: document.querySelector("#jobModalBody"),
  jobModalStatus: document.querySelector("#jobModalStatus")
};

init();

async function init() {
  state.db = await openDb();
  state.supabase = await loadSupabaseConfig();
  await Promise.all([loadParserSettings(), loadDictionarySettings()]);
  bindEvents();
  applyUrlFilters();
  await refresh();
}

// 統計ページ（stats.html）からの遷移パラメータを、既存の絞り込み状態へ反映する。
// category=職種カテゴリ / skill=スキル名（skillType=required|preferred） / cert=資格名。
function applyUrlFilters() {
  const params = new URLSearchParams(location.search);
  const category = params.get("category");
  if (category) toggleFacetFilter(category, "category");
  const skill = params.get("skill");
  if (skill) {
    const type = params.get("skillType") === "preferred" ? "preferred" : "required";
    els.skillTypeFilter.value = type;
    toggleFacetFilter(skill, "skill", type === "preferred" ? "preferredSkills" : "requiredSkills");
  }
  const certification = params.get("cert");
  if (certification) toggleFacetFilter(certification, "certification");
}

function bindEvents() {
  els.jobModal.addEventListener("click", (event) => {
    if (event.target.closest("[data-job-modal-close]")) closeJobModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !els.jobModal.hidden) closeJobModal();
  });
  document.querySelector("#toggleFilterButton").addEventListener("click", (event) => {
    const expanded = document.querySelector("#explorerFilters").classList.toggle("is-expanded");
    event.currentTarget.setAttribute("aria-expanded", String(expanded));
  });
  els.regionFilter.addEventListener("change", () => {
    state.regionFilter = els.regionFilter.value;
    render();
  });
  els.resetAllFilters.addEventListener("click", resetAllFilters);
  els.jobListMoreButton?.addEventListener("click", () => {
    state.jobListLimit += 100;
    render();
  });
  els.tabs.forEach((tab) => {
    tab.addEventListener("click", () => switchView(tab.dataset.view));
  });
  els.settingsButton.addEventListener("click", () => switchView("settings"));
  document.querySelectorAll('input[name="addMode"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      const paste = document.querySelector('input[name="addMode"][value="paste"]').checked;
      document.querySelector("#addCrawlPane").hidden = paste;
      document.querySelector("#addPastePane").hidden = !paste;
    });
  });
  const initialView = ["dashboard", "add", "settings"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "dashboard";
  if (initialView !== "dashboard") switchView(initialView);
  els.skillTypeFilter.addEventListener("change", render);
  els.searchInput.addEventListener("input", render);
  els.sortMenuButton.addEventListener("click", toggleSortMenu);
  els.sortMenu.addEventListener("click", handleSortMenuClick);
  document.addEventListener("click", closeSortMenuOnOutsideClick);
  [els.incomeMinRange, els.incomeMaxRange].forEach((range) => {
    range.addEventListener("input", handleIncomeFilterInput);
  });
  els.resetIncomeFilter.addEventListener("click", () => {
    state.incomeFilter.min = INCOME_FILTER_MIN;
    state.incomeFilter.max = INCOME_FILTER_MAX;
    render();
  });
  els.resetSkillFilters.addEventListener("click", () => {
    clearFacetFilters("skill");
    render();
  });
  els.resetCertificationFilters.addEventListener("click", () => {
    clearFacetFilters("certification");
    render();
  });
  els.resetCompanyFilters.addEventListener("click", () => {
    clearFacetFilters("company");
    render();
  });
  [els.skillChart, els.certificationChart, els.companyChart].forEach((chart) => {
    chart.addEventListener("click", (event) => {
      if (event.target !== chart) return;
      if (chart === els.skillChart) clearFacetFilters("skill");
      if (chart === els.certificationChart) clearFacetFilters("certification");
      if (chart === els.companyChart) clearFacetFilters("company");
      render();
    });
  });
  syncCompanySelect(els.crawlCompanySelect, els.companyName);
  syncCompanySelect(els.manualCompanySelect, els.manualCompanyName);
  els.crawlCompanySelect.addEventListener("change", () => syncCompanySelect(els.crawlCompanySelect, els.companyName));
  els.manualCompanySelect.addEventListener("change", () => syncCompanySelect(els.manualCompanySelect, els.manualCompanyName));
  els.crawlForm.addEventListener("submit", handleCrawl);
  els.manualForm.addEventListener("submit", handleManualPreview);
  els.dictionaryForm.addEventListener("submit", handleDictionarySave);
  els.dictionaryForm.addEventListener("click", handleDictionaryEditorClick);
  els.dictionaryForm.addEventListener("change", handleDictionaryEditorChange);
  els.dictionaryForm.addEventListener("input", handleDictionaryEditorInput);
  document.querySelectorAll("[data-settings-tab]").forEach(button => button.addEventListener("click", () => switchSettingsTab(button.dataset.settingsTab)));
  document.querySelector(".settings-tabs").addEventListener("keydown", event => {
    const buttons = [...document.querySelectorAll("[data-settings-tab]")]; const index = buttons.indexOf(document.activeElement);
    const next = event.key === "ArrowRight" ? (index + 1) % buttons.length : event.key === "ArrowLeft" ? (index + buttons.length - 1) % buttons.length : event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : -1;
    if (next >= 0) { event.preventDefault(); buttons[next].focus(); buttons[next].click(); }
  });
  for (const id of ["dictionarySearch", "dictionaryCategoryFilter", "dictionaryUsageFilter", "dictionarySort"]) document.querySelector(`#${id}`).addEventListener(id === "dictionarySearch" ? "input" : "change", filterDictionaryEditor);
  document.querySelector("#normalizeDictionaryButton").addEventListener("click", normalizeDictionaryDraft);
  for (const id of ["settingsJobSearch", "settingsJobCompany"]) document.querySelector(`#${id}`).addEventListener(id === "settingsJobSearch" ? "input" : "change", () => { settingsUi.page = 1; renderSettingsJobList(); });
  document.querySelector("#settingsJobsPrevious").addEventListener("click", () => { settingsUi.page--; renderSettingsJobList(); });
  document.querySelector("#settingsJobsNext").addEventListener("click", () => { settingsUi.page++; renderSettingsJobList(); });
  els.resetDictionaryButton.addEventListener("click", resetDictionarySettings);
  els.cleanupDataButton.addEventListener("click", cleanupSavedData);
  document.querySelector("#reparseDocumentsButton").addEventListener("click", reparseSavedDocuments);
}

async function loadDictionarySettings() {
  const config = window.JobParserConfig;
  if (!config) return;
  config.defaultSkillDictionary = [...(config.skillDictionary || [])];
  config.defaultCertificationDictionary = [...(config.certificationDictionary || [])];
  config.dictionaryMeta = config.dictionaryMeta || { skill: {}, certification: {} };
  config.dictionaryCategories = config.dictionaryCategories || { skill: getDefaultDictionaryCategories("skill") };
  if (state.supabase) {
    try {
      let remote = await getDictionaryTerms();
      if (!remote.hasDictionaryTerms) {
        await saveDictionaryTerms(config.defaultSkillDictionary, config.defaultCertificationDictionary);
        remote = await getDictionaryTerms();
      }
      config.skillDictionary = remote.skillDictionary;
      config.certificationDictionary = remote.certificationDictionary;
      config.dictionaryMeta = remote.dictionaryMeta;
      config.dictionaryCategories = remote.dictionaryCategories;
      normalizeLoadedSkillDictionary(config);
      normalizeLoadedCertificationDictionary(config);
      return;
    } catch (error) {
      console.warn("dictionary settings remote load failed", error);
    }
  }
  try {
    const saved = JSON.parse(localStorage.getItem(DICTIONARY_STORAGE_KEY) || "{}");
    if (Array.isArray(saved.skillDictionary)) config.skillDictionary = saved.skillDictionary;
    if (Array.isArray(saved.certificationDictionary)) {
      config.certificationDictionary = saved.certificationDictionary;
    }
    if (saved.dictionaryMeta) config.dictionaryMeta = saved.dictionaryMeta;
    if (saved.dictionaryCategories) config.dictionaryCategories = saved.dictionaryCategories;
  } catch (error) {
    console.warn("dictionary settings load failed", error);
  }
  normalizeLoadedSkillDictionary(config);
  normalizeLoadedCertificationDictionary(config);
}

function normalizeLoadedSkillDictionary(config) {
  config.skillDictionary = normalizeDictionaryEntries(config.skillDictionary || [], "skill").map(entry => entry.term);
}

function normalizeLoadedCertificationDictionary(config) {
  config.certificationDictionary = [...new Set([
    ...(config.certificationDictionary || [])
  ]
    .map(normalizeCertification)
    .filter(Boolean))];
}

async function loadParserSettings() {
  const config = window.JobParserConfig;
  if (!config) return;
  config.defaultCompanies = JSON.parse(JSON.stringify(config.companies || {}));
  if (!state.supabase) return;
  try {
    const rows = await supabaseRequest("company_parser_configs?select=company_name,parser_config&enabled=eq.true&order=company_name.asc");
    if (!rows.length) {
      await saveParserConfigs(config.defaultCompanies);
      return;
    }
    config.companies = rows.reduce((acc, row) => {
      acc[row.company_name] = { ...acc[row.company_name], ...row.parser_config };
      return acc;
    }, { ...config.defaultCompanies });
  } catch (error) {
    console.warn("parser settings remote load failed", error);
  }
}

async function saveParserConfigs(companies) {
  if (!state.supabase) return;
  const rows = Object.entries(companies || {}).map(([companyName, parserConfig]) => ({
    company_name: companyName,
    parser_config: parserConfig,
    enabled: true
  }));
  if (!rows.length) return;
  await supabaseRequest("company_parser_configs?on_conflict=company_name", {
    method: "POST",
    body: JSON.stringify(rows),
    headers: { prefer: "resolution=merge-duplicates,return=minimal" }
  });
}

async function getDictionaryTerms() {
  const rows = await getDictionaryTermRows();
  const categoryRows = await getDictionaryCategories();
  const categoryById = buildCategoryByIdMap(categoryRows);
  const normalizedRows = rows.map((row) => normalizeDictionaryTermRow(row, categoryById));
  const categoryColorMap = buildCategoryColorMap(categoryRows);
  const enrichedRows = normalizedRows.map((row) => ({
    ...row,
    color: getDictionaryCategoryColor(row.dictionary_type, row.category, categoryColorMap, row.color)
  }));
  return {
    skillDictionary: enrichedRows.filter((row) => row.dictionary_type === "skill").map((row) => row.term),
    certificationDictionary: enrichedRows.filter((row) => row.dictionary_type === "certification").map((row) => row.term),
    dictionaryMeta: buildDictionaryMeta(enrichedRows),
    dictionaryCategories: buildDictionaryCategories(categoryRows, enrichedRows),
    hasDictionaryTerms: normalizedRows.length > 0,
    missingSkillEntries: []
  };
}

async function getDictionaryTermRows() {
  try {
    return await supabaseRequest("dictionary_terms?select=dictionary_type,term,category_id,sort_order&order=dictionary_type.asc,sort_order.asc,term.asc");
  } catch (error) {
    console.warn("dictionary terms normalized load failed, trying legacy columns", error);
    return await supabaseRequest("dictionary_terms?select=dictionary_type,term,category,color,sort_order&order=dictionary_type.asc,sort_order.asc,term.asc");
  }
}

function normalizeDictionaryTermRow(row, categoryById = new Map()) {
  const categoryRow = Array.isArray(row.dictionary_categories)
    ? row.dictionary_categories[0]
    : row.dictionary_categories || categoryById.get(String(row.category_id || ""));
  const category = cleanText(categoryRow?.category || row.category || inferDictionaryCategory(row.term || "", row.dictionary_type));
  return {
    ...row,
    category,
    color: normalizeColor(categoryRow?.color || row.color) || getCategoryColor(category)
  };
}

async function getDictionaryCategories() {
  try {
    return await supabaseRequest("dictionary_categories?select=id,dictionary_type,category,color,sort_order&order=dictionary_type.asc,sort_order.asc,category.asc");
  } catch (error) {
    console.warn("dictionary categories remote load failed", error);
    return [];
  }
}

function buildCategoryColorMap(rows = []) {
  return rows.reduce((map, row) => {
    const type = row.dictionary_type || row.type || "skill";
    const category = normalizeDictionaryKey(row.category || "");
    if (type && category) map.set(`${type}:${category}`, normalizeColor(row.color) || getCategoryColor(row.category));
    return map;
  }, new Map());
}

function getDictionaryCategoryColor(type, category, colorMap, fallback = "") {
  const key = `${type || "skill"}:${normalizeDictionaryKey(category || "")}`;
  return normalizeColor(colorMap?.get(key)) || normalizeColor(fallback) || getCategoryColor(category);
}

function buildCategoryIdMap(rows = []) {
  return rows.reduce((map, row) => {
    const type = row.dictionary_type || row.type || "skill";
    const category = normalizeDictionaryKey(row.category || "");
    if (type && category && row.id) map.set(`${type}:${category}`, row.id);
    return map;
  }, new Map());
}

function buildCategoryByIdMap(rows = []) {
  return rows.reduce((map, row) => {
    if (row.id) map.set(String(row.id), row);
    return map;
  }, new Map());
}

function buildDictionaryCategories(categoryRows = [], termRows = []) {
  const skill = new Map();
  categoryRows
    .filter((row) => (row.dictionary_type || row.type) === "skill")
    .forEach((row) => {
      if (!row.category) return;
      skill.set(normalizeDictionaryKey(row.category), {
        category: row.category,
        color: normalizeColor(row.color) || getCategoryColor(row.category)
      });
    });
  termRows
    .filter((row) => row.dictionary_type === "skill")
    .forEach((row) => {
      if (!row.category || row.category === "certification") return;
      const key = normalizeDictionaryKey(row.category);
      if (!skill.has(key)) {
        skill.set(key, {
          category: row.category,
          color: normalizeColor(row.color) || getCategoryColor(row.category) || "#25d6a2"
        });
      }
    });
  getDefaultDictionaryCategories("skill").forEach((entry) => {
    const key = normalizeDictionaryKey(entry.category);
    if (!skill.has(key)) skill.set(key, entry);
  });
  return { skill: [...skill.values()].sort((a, b) => a.category.localeCompare(b.category, "ja")) };
}

async function saveDictionaryTerms(skillDictionary, certificationDictionary, skillCategoryEntries = null) {
  const skillEntries = normalizeDictionaryEntries(skillDictionary, "skill");
  const certificationEntries = normalizeDictionaryEntries(certificationDictionary, "certification");
  const categoryEntries = normalizeDictionaryCategories(skillCategoryEntries || deriveSkillCategories(skillEntries));
  if (!state.supabase) {
    localStorage.setItem(DICTIONARY_STORAGE_KEY, JSON.stringify({
      skillDictionary: skillEntries.map((entry) => entry.term),
      certificationDictionary: certificationEntries.map((entry) => entry.term),
      dictionaryMeta: buildDictionaryMeta(applyCategoryColorsToDictionaryRows([...skillEntries, ...certificationEntries], categoryEntries)),
      dictionaryCategories: { skill: categoryEntries }
    }));
    return;
  }
  const previousTerms = await supabaseRequest("dictionary_terms?select=id,dictionary_type,term");
  const savedCategories = await saveDictionaryCategories(categoryEntries);
  const categoryIdMap = buildCategoryIdMap(savedCategories);
  const getCategoryId = (type, category) => categoryIdMap.get(`${type}:${normalizeDictionaryKey(category || "")}`) || null;
  const rows = [
    ...skillEntries.map((entry, index) => ({
      dictionary_type: "skill",
      term: entry.term,
      category_id: getCategoryId("skill", entry.category),
      sort_order: index
    })),
    ...certificationEntries.map((entry, index) => ({
      dictionary_type: "certification",
      term: entry.term,
      category_id: getCategoryId("certification", "certification"),
      sort_order: index
    }))
  ];
  if (rows.length) {
    await supabaseRequest("dictionary_terms?on_conflict=dictionary_type,term", {
      method: "POST",
      body: JSON.stringify(rows),
      headers: { prefer: "resolution=merge-duplicates,return=minimal" }
    });
  }
  const keep = new Set(rows.map(row => `${row.dictionary_type}:${row.term}`));
  const obsolete = previousTerms.filter(row => !keep.has(`${row.dictionary_type}:${row.term}`));
  for (let offset = 0; offset < obsolete.length; offset += 100) await supabaseRequest(`dictionary_terms?id=in.(${obsolete.slice(offset, offset + 100).map(row => row.id).join(",")})`, { method: "DELETE", headers: { prefer: "return=minimal" } });
  await syncSkillDictionaryToSupabaseSkills(skillEntries);
  await pruneClientJobSkillsOutsideDictionary(skillEntries);
  await pruneSupabaseJobSkillsOutsideDictionary(skillEntries);
  await pruneSupabaseSkillsOutsideDictionary(skillEntries);
}

async function saveDictionaryCategories(categoryEntries) {
  if (!state.supabase) return [];
  try {
    await supabaseRequest("dictionary_categories?dictionary_type=eq.skill", {
      method: "DELETE",
      headers: { prefer: "return=minimal" }
    });
    const skillRows = normalizeDictionaryCategories(categoryEntries).map((entry, index) => ({
      dictionary_type: "skill",
      category: entry.category,
      color: entry.color || getCategoryColor(entry.category) || "#25d6a2",
      sort_order: index
    }));
    const rows = [
      ...skillRows,
      {
        dictionary_type: "certification",
        category: "certification",
        color: "#d8b4fe",
        sort_order: 0
      }
    ];
    if (rows.length) {
      await supabaseRequest("dictionary_categories?on_conflict=dictionary_type,category", {
        method: "POST",
        body: JSON.stringify(rows),
        headers: { prefer: "resolution=merge-duplicates,return=representation" }
      });
    }
    return await getDictionaryCategories();
  } catch (error) {
    console.warn("dictionary categories save failed", error);
    throw error;
  }
}

async function syncSkillDictionaryToSupabaseSkills(skillEntries) {
  if (!state.supabase) return;
  const rows = normalizeDictionaryEntries(skillEntries, "skill")
    .map((entry) => normalizeSkill(entry.term))
    .filter(Boolean)
    .map((name) => ({ name, normalized_name: name.toLowerCase() }));
  if (!rows.length) return;
  await supabaseRequest("skills?on_conflict=name", {
    method: "POST",
    body: JSON.stringify(rows),
    headers: { prefer: "resolution=merge-duplicates,return=minimal" }
  });
}

async function pruneSupabaseSkillsOutsideDictionary(skillEntries) {
  if (!state.supabase) return;
  const allowed = new Set(normalizeDictionaryEntries(skillEntries, "skill")
    .map((entry) => normalizeDictionaryKey(entry.term))
    .filter(Boolean));
  const rows = await supabaseRequest("skills?select=id,name");
  for (const row of rows) {
    if (allowed.has(normalizeDictionaryKey(row.name || ""))) continue;
    await supabaseRequest(`skills?id=eq.${encodeURIComponent(row.id)}`, {
      method: "DELETE",
      headers: { prefer: "return=minimal" }
    });
  }
}

async function pruneSupabaseJobSkillsOutsideDictionary(skillEntries) {
  if (!state.supabase) return;
  const allowed = new Set(normalizeDictionaryEntries(skillEntries, "skill")
    .map((entry) => normalizeDictionaryKey(entry.term))
    .filter(Boolean));
  const rows = await fetchPagedRows({
    buildPath: (limit, offset) => `jobs?select=id,required_skills,preferred_skills&order=id&limit=${limit}&offset=${offset}`,
    pageSize: 1000
  });
  for (const row of rows) {
    const requiredSkills = filterSkillsByDictionary(row.required_skills || [], allowed);
    const preferredSkills = filterSkillsByDictionary(row.preferred_skills || [], allowed);
    if (!hasSkillListChanged(row.required_skills || [], requiredSkills)
      && !hasSkillListChanged(row.preferred_skills || [], preferredSkills)) {
      continue;
    }
    await supabaseRequest(`jobs?id=eq.${encodeURIComponent(row.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        required_skills: requiredSkills,
        preferred_skills: preferredSkills
      }),
      headers: { prefer: "return=minimal" }
    });
    await replaceSupabaseJobSkills(row.id, requiredSkills, preferredSkills);
  }
}

function filterSkillsByDictionary(skills, allowedKeys = null) {
  const allowed = allowedKeys || new Set((window.JobParserConfig?.skillDictionary || [])
    .map(normalizeDictionaryKey)
    .filter(Boolean));
  return [...new Set((skills || [])
    .map(normalizeSavedSkill)
    .filter((skill) => skill && allowed.has(normalizeDictionaryKey(skill))))];
}

async function pruneClientJobSkillsOutsideDictionary(skillEntries) {
  const allowed = new Set(normalizeDictionaryEntries(skillEntries, "skill")
    .map((entry) => normalizeDictionaryKey(entry.term))
    .filter(Boolean));
  const updatedJobs = [];
  state.jobs = state.jobs.map((job) => {
    const requiredSkills = filterSkillsByDictionary(job.requiredSkills || [], allowed);
    const preferredSkills = filterSkillsByDictionary(job.preferredSkills || [], allowed);
    if (!hasSkillListChanged(job.requiredSkills || [], requiredSkills)
      && !hasSkillListChanged(job.preferredSkills || [], preferredSkills)) {
      return job;
    }
    const updatedJob = { ...job, requiredSkills, preferredSkills };
    updatedJobs.push(updatedJob);
    return updatedJob;
  });
  if (!state.supabase && updatedJobs.length) {
    await saveLocalJobs(updatedJobs);
  }
}

function buildDictionaryMeta(rows) {
  return rows.reduce((acc, row) => {
    const type = row.dictionary_type || row.type;
    const term = row.term;
    if (!type || !term) return acc;
    acc[type] = acc[type] || {};
    acc[type][normalizeDictionaryKey(term)] = {
      category: row.category || "",
      color: row.color || ""
    };
    return acc;
  }, { skill: {}, certification: {} });
}

async function refresh() {
  if (state.supabase) {
    try {
      setJobLoadStatus("求人を読み込んでいます…");
      state.jobs = await getSupabaseJobs({ summaryOnly: true, onPage: jobs => {
        state.jobs = jobs;
        render();
        setJobLoadStatus(`${jobs.length.toLocaleString("ja-JP")}件を表示中。残りを読み込んでいます（集計は取得済み分）…`);
      } });
      render();
      setJobLoadStatus("");
      return;
    } catch (error) {
      setJobLoadStatus("読み込みに失敗しました。表示内容は未更新または一部です。再読み込みしてください。");
      setStatus(`Supabase取得に失敗しました: ${error.message}`);
      return;
    }
  }

  try {
    state.jobs = (await getAllLocalJobs()).map(normalizeClientJob);
    if (!state.supabase) {
      setStatus("supabase-config.jsonを読み込めないため、ブラウザ内DBで動作しています。");
    }
  } catch (error) {
    setStatus(`ローカルDBの読み込みに失敗しました: ${error.message}`);
  }
  render();
}

let jobSaveQueue = Promise.resolve();

function setJobLoadStatus(message) {
  const status = document.querySelector("#jobLoadStatus");
  if (status) { status.textContent = message; status.hidden = !message; }
}

function saveJobs(jobs) {
  const operation = jobSaveQueue.then(() => saveJobBatch(jobs));
  jobSaveQueue = operation.catch(() => {});
  return operation;
}

async function saveJobBatch(jobs) {
  const normalizedJobs = jobs.map(normalizeClientJob);
  const existing = state.supabase ? await getSupabaseJobs() : (await getAllLocalJobs()).map(normalizeClientJob);
  const summary = { added: 0, updated: 0, skipped: 0 };
  for (const candidate of normalizedJobs) {
    const matches = existing.filter((old) => sameJobIdentity(old, candidate) || jobContentKey(old) === jobContentKey(candidate));
    const old = matches[0];
    if (old && jobContentKey(old) === jobContentKey(candidate)) {
      // Also repairs associations after a previous partial network failure or dictionary change.
      if (state.supabase) await replaceSupabaseJobSkills(old.id, candidate.requiredSkills || [], candidate.preferredSkills || []);
      summary.skipped += 1;
    } else {
      // Reuse the unique key to replace old contents without deleting them before a successful save.
      const job = { ...candidate, sourceUrl: old?.sourceUrl || candidate.sourceUrl };
      if (state.supabase) await saveSupabaseJobs([job]);
      else await saveLocalJobs([job]);
      if (old) summary.updated += 1;
      else summary.added += 1;
      const index = old ? existing.indexOf(old) : -1;
      if (index >= 0) existing[index] = job;
      else existing.push(job);
    }
    for (const duplicate of matches.slice(1)) {
      if (state.supabase) await supabaseRequest(`jobs?id=eq.${encodeURIComponent(duplicate.id)}`, { method: "DELETE" });
      else await deleteLocalJob(duplicate.sourceUrl);
      existing.splice(existing.indexOf(duplicate), 1);
    }
  }
  return summary;
}

function canonicalJobUrl(value) {
  if (!/^https?:/i.test(value || "")) return value || "";
  const url = new URL(value);
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|_ga|_gl|gclid|fbclid)/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
}

function sameJobIdentity(a, b) {
  if (canonicalCompanyName(a.company) !== canonicalCompanyName(b.company)) return false;
  if (canonicalJobUrl(a.sourceUrl) === canonicalJobUrl(b.sourceUrl)) return true;
  return a.sourceUrl?.startsWith("manual:") && b.sourceUrl?.startsWith("manual:")
    && cleanText(a.title) && cleanText(a.title) === cleanText(b.title)
    && cleanText(a.location) === cleanText(b.location);
}

function jobContentKey(job) {
  const fields = ["company", "title", "description", "annualIncomeRaw", "location", "notes",
    "appealPoints", "referenceInfo", "requiredLanguage", "preferredLanguage", "requiredCertifications", "preferredCertifications"];
  return JSON.stringify([
    ...fields.map((key) => cleanText(job[key] || "").normalize("NFKC")),
    job.annualIncomeMin ?? null, job.annualIncomeMax ?? null,
    normalizeProfileList(job.requiredSkills || [], normalizeSavedSkill),
    normalizeProfileList(job.preferredSkills || [], normalizeSavedSkill),
    job.sourceDocument?.fullText || "", JSON.stringify(job.sourceDocument?.data || null), job.sourceDocument?.html || "", JSON.stringify(job.salaryEstimate || null)
  ]);
}

function saveSummaryText(summary) {
  return `新規 ${summary.added}件 / 更新 ${summary.updated}件 / 重複・変更なし ${summary.skipped}件`;
}

async function loadSupabaseConfig() {
  try {
    const response = await fetch("supabase-config.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const config = await response.json();
    const url = config?.supabase?.url;
    const key = config?.supabase?.key;
    if (!url || !key) throw new Error("supabase.url と supabase.key が必要です");
    return { url: url.replace(/\/$/, ""), key };
  } catch (error) {
    console.warn("Supabase config load failed", error);
    return null;
  }
}

async function supabaseFetch(path, options = {}) {
  if (!state.supabase) throw new Error("Supabase config is not loaded");
  const method = (options.method || "GET").toUpperCase();
  const isRead = method === "GET";
  const init = {
    ...options,
    headers: {
      apikey: state.supabase.key,
      authorization: `Bearer ${state.supabase.key}`,
      "content-type": "application/json",
      prefer: "return=representation",
      ...(options.headers || {})
    }
  };
  // Reads go through the Worker's /api/db proxy so Cloudflare can cache them
  // at the edge; writes always go straight to Supabase. After a write the
  // epoch token changes, so subsequent reads use fresh cache keys.
  let response;
  if (isRead) {
    const separator = path.includes("?") ? "&" : "?";
    const proxiedPath = dbCacheEpoch ? `${path}${separator}__v=${dbCacheEpoch}` : path;
    response = await fetch(`/api/db/${proxiedPath}`, init);
    if (!response.ok && !(response.headers.get("content-type") || "").includes("json")) {
      // The proxy is unavailable (e.g. the page is not served by the Worker):
      // fall back to a direct Supabase request.
      response = await fetch(`${state.supabase.url}/rest/v1/${path}`, init);
    }
  } else {
    response = await fetch(`${state.supabase.url}/rest/v1/${path}`, init);
  }
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const detail = body?.message || body?.hint || response.statusText;
    throw new Error(`Supabase ${response.status}: ${detail} (${path})`);
  }
  if (!isRead) dbCacheEpoch = Date.now();
  return { body, headers: response.headers };
}

async function supabaseRequest(path, options = {}) {
  const { body } = await supabaseFetch(path, options);
  return body;
}

// Like supabaseRequest, but also returns the total row count PostgREST
// reports in Content-Range when the caller asks for count=exact.
async function supabaseCountedRequest(path, options = {}) {
  const { body, headers } = await supabaseFetch(path, {
    ...options,
    headers: { prefer: "count=exact", ...(options.headers || {}) }
  });
  const range = headers.get("content-range") || "";
  const total = Number(range.split("/")[1]);
  return { rows: Array.isArray(body) ? body : [], total: Number.isFinite(total) ? total : null };
}

// Fetches every page of a PostgREST list query. The first page comes back
// alone (optionally smaller, for a fast first paint); the remaining pages
// are fetched in parallel batches and reported through onProgress in order.
async function fetchPagedRows({ buildPath, pageSize = 200, firstPageSize = 0, concurrency = 4, onProgress = null }) {
  const firstSize = firstPageSize || pageSize;
  let first = null;
  try {
    first = await supabaseCountedRequest(buildPath(firstSize, 0));
  } catch {
    // Count probe unavailable (offline, proxy down, or a stubbed transport in
    // tests): fetch the first page plainly and page sequentially instead.
    first = { rows: await supabaseRequest(buildPath(firstSize, 0)), total: null };
  }
  const rows = [...first.rows];
  if (onProgress && rows.length) await onProgress([...rows]);
  if (first.total === null) {
    // No count available: fall back to sequential paging until a short page.
    let offset = firstSize;
    let previousSize = first.rows.length;
    let previousLimit = firstSize;
    while (previousSize >= previousLimit) {
      const page = await supabaseRequest(buildPath(pageSize, offset));
      rows.push(...page);
      if (onProgress && page.length) await onProgress([...rows]);
      previousSize = page.length;
      previousLimit = pageSize;
      offset += pageSize;
    }
    return rows;
  }
  const offsets = [];
  for (let offset = firstSize; offset < first.total; offset += pageSize) offsets.push(offset);
  for (let index = 0; index < offsets.length; index += concurrency) {
    const batch = offsets.slice(index, index + concurrency);
    const pages = await Promise.all(batch.map((offset) => supabaseRequest(buildPath(pageSize, offset))));
    pages.forEach((page) => rows.push(...page));
    if (onProgress) await onProgress([...rows]);
  }
  return rows;
}

// Columns the list view needs. The large free-text columns (description,
// notes, reference_info) are deliberately excluded: they made up most of the
// payload and are fetched per job when its detail modal opens instead.
const JOB_SUMMARY_COLUMNS = "id,title,annual_income_min,annual_income_max,annual_income_raw,required_skills,preferred_skills,appeal_points,required_language,required_certifications,preferred_language,preferred_certifications,location,input_method,source_url,crawled_at,companies(name)";

async function getSupabaseJobs({ summaryOnly = false, onPage } = {}) {
  const columns = summaryOnly ? JOB_SUMMARY_COLUMNS : "*,companies(name)";
  const toClient = (row) => ({
    ...toClientJob(row),
    ...(summaryOnly ? { archivePending: true, detailsPending: true } : {})
  });
  const rows = await fetchPagedRows({
    buildPath: (limit, offset) => `jobs?select=${columns}&order=crawled_at.desc,id.desc&limit=${limit}&offset=${offset}`,
    pageSize: 200,
    // The dashboard paints after the first 50 summaries; the rest streams in.
    firstPageSize: summaryOnly ? 50 : 200,
    onProgress: onPage ? async (partial) => onPage(partial.map(toClient)) : null
  });
  return rows.map(toClient);
}

const jobArchiveRequests = new Map();
async function ensureJobArchive(job) {
  if (!job.archivePending) return job;
  if (!jobArchiveRequests.has(job)) {
    const request = (async () => {
      const rows = await supabaseRequest(`jobs?select=reference_info&id=eq.${encodeURIComponent(job.id)}&limit=1`);
      if (!rows.length) throw new Error("求人が見つかりません。再読み込みしてください。");
      const archive = decodeJobReference(rows[0].reference_info);
      Object.assign(job, { referenceInfo: archive.referenceInfo || "", sourceDocument: archive.sourceDocument || null, archivePending: false });
      return job;
    })();
    jobArchiveRequests.set(job, request);
    request.finally(() => jobArchiveRequests.delete(job)).catch(() => {});
  }
  return jobArchiveRequests.get(job);
}

const jobDetailsRequests = new Map();
// Jobs loaded for the list skip the large text columns; fetch them (plus the
// source archive) in a single request the first time the detail modal opens.
async function ensureJobDetails(job) {
  if (!job.detailsPending) return ensureJobArchive(job);
  if (!jobDetailsRequests.has(job)) {
    const request = (async () => {
      const rows = await supabaseRequest(`jobs?select=description,notes,reference_info&id=eq.${encodeURIComponent(job.id)}&limit=1`);
      if (!rows.length) throw new Error("求人が見つかりません。再読み込みしてください。");
      const archive = decodeJobReference(rows[0].reference_info);
      Object.assign(job, {
        description: rows[0].description || "",
        notes: rows[0].notes || "",
        referenceInfo: archive.referenceInfo || "",
        sourceDocument: archive.sourceDocument || null,
        detailsPending: false,
        archivePending: false
      });
      return job;
    })();
    jobDetailsRequests.set(job, request);
    request.finally(() => jobDetailsRequests.delete(job)).catch(() => {});
  }
  return jobDetailsRequests.get(job);
}

async function saveSupabaseJobs(jobs) {
  for (const job of jobs) {
    if (!job.sourceUrl) continue;
    const normalizedCompany = canonicalCompanyName(job.company || "未設定");
    const companyRows = await supabaseRequest("companies?on_conflict=name", {
      method: "POST",
      body: JSON.stringify({ name: normalizedCompany }),
      headers: { prefer: "resolution=merge-duplicates,return=representation" }
    });
    const savedJobRows = await supabaseRequest("jobs?on_conflict=source_url", {
      method: "POST",
      body: JSON.stringify(toDbJob({ ...job, company: normalizedCompany }, companyRows[0].id)),
      headers: { prefer: "resolution=merge-duplicates,return=representation" }
    });
    const savedJob = savedJobRows[0];
    await replaceSupabaseJobSkills(savedJob.id, job.requiredSkills || [], job.preferredSkills || []);
  }
}

async function saveSupabaseSkills(jobId, skills, skillType) {
  const normalizedSkills = filterSkillsByDictionary(skills);
  if (!normalizedSkills.length) return;
  const rows = await supabaseRequest("skills?on_conflict=name", {
    method: "POST", body: JSON.stringify(normalizedSkills.map((name) => ({ name, normalized_name: name.toLowerCase() }))),
    headers: { prefer: "resolution=merge-duplicates,return=representation" }
  });
  await supabaseRequest("job_skills?on_conflict=job_id,skill_id,skill_type", {
    method: "POST", body: JSON.stringify(rows.map((row) => ({ job_id: jobId, skill_id: row.id, skill_type: skillType }))),
    headers: { prefer: "resolution=ignore-duplicates,return=minimal" }
  });
}

async function replaceSupabaseJobSkills(jobId, requiredSkills, preferredSkills) {
  await supabaseRequest(`job_skills?job_id=eq.${encodeURIComponent(jobId)}`, {
    method: "DELETE",
    headers: { prefer: "return=minimal" }
  });
  await saveSupabaseSkills(jobId, requiredSkills, "required");
  await saveSupabaseSkills(jobId, preferredSkills, "preferred");
}

function toClientJob(row) {
  const source = decodeJobReference(row.reference_info);
  return normalizeClientJob({
    id: row.id,
    company: canonicalCompanyName(row.companies?.name || row.company || ""),
    title: row.title || "",
    description: row.description || "",
    annualIncomeMin: row.annual_income_min,
    annualIncomeMax: row.annual_income_max,
    annualIncomeRaw: row.annual_income_raw || "",
    requiredSkills: row.required_skills || [],
    preferredSkills: row.preferred_skills || [],
    appealPoints: row.appeal_points || "",
    referenceInfo: source.referenceInfo || "",
    sourceDocument: source.sourceDocument || null,
    salaryEstimate: source.salaryEstimate || null,
    requiredLanguage: row.required_language || "",
    requiredCertifications: row.required_certifications || "",
    preferredLanguage: row.preferred_language || "",
    preferredCertifications: row.preferred_certifications || "",
    location: row.location || "",
    notes: row.notes || "",
    inputMethod: row.input_method || "",
    sourceUrl: row.source_url || "",
    crawledAt: row.crawled_at
  });
}

function normalizeClientJob(job) {
  const company = canonicalCompanyName(job.company || "");
  const parser = getCompanyParser(company);
  const requiredSkills = cleanSkillList(job.requiredSkills || [], parser);
  return {
    ...job,
    company,
    location: cleanJobLocation(job.location),
    salaryEstimate: estimateMissingIncome({ ...job, company }),
    requiredSkills,
    preferredSkills: cleanSkillList(job.preferredSkills || [], parser).filter(skill => !requiredSkills.includes(skill))
  };
}

function toDbJob(job, companyId) {
  job = { ...job, salaryEstimate: estimateMissingIncome(job) };
  return {
    company_id: companyId,
    title: job.title || "",
    description: job.description || "",
    annual_income_min: Number.isFinite(job.annualIncomeMin) ? job.annualIncomeMin : null,
    annual_income_max: Number.isFinite(job.annualIncomeMax) ? job.annualIncomeMax : null,
    annual_income_raw: job.annualIncomeRaw || "",
    required_skills: Array.isArray(job.requiredSkills) ? job.requiredSkills : [],
    preferred_skills: Array.isArray(job.preferredSkills) ? job.preferredSkills : [],
    appeal_points: job.appealPoints || "",
    reference_info: encodeJobReference(job),
    required_language: job.requiredLanguage || "",
    required_certifications: job.requiredCertifications || "",
    preferred_language: job.preferredLanguage || "",
    preferred_certifications: job.preferredCertifications || "",
    location: job.location || "",
    notes: job.notes || "",
    input_method: job.inputMethod || "crawl",
    source_url: job.sourceUrl,
    crawled_at: job.crawledAt || new Date().toISOString()
  };
}

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "sourceUrl" });
        store.createIndex("company", "company", { unique: false });
        store.createIndex("crawledAt", "crawledAt", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function getAllLocalJobs() {
  return new Promise((resolve, reject) => {
    const request = state.db.transaction(STORE).objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function saveLocalJobs(jobs) {
  return new Promise((resolve, reject) => {
    const transaction = state.db.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    jobs.forEach((job) => store.put({ ...job, crawledAt: job.crawledAt || new Date().toISOString() }));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

function deleteLocalJob(sourceUrl) {
  return new Promise((resolve, reject) => {
    const transaction = state.db.transaction(STORE, "readwrite");
    transaction.objectStore(STORE).delete(sourceUrl);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

async function deleteJob(job) {
  const label = job.title || job.company || "この求人";
  if (!window.confirm(`${label} を削除しますか？`)) return;

  try {
    if (state.supabase && job.id) {
      const relatedSkillIds = await getSupabaseJobSkillIds(job.id);
      await supabaseRequest(`jobs?id=eq.${encodeURIComponent(job.id)}`, {
        method: "DELETE",
        headers: { prefer: "return=minimal" }
      });
      await deleteOrphanSupabaseSkills(relatedSkillIds);
    } else if (job.sourceUrl) {
      await deleteLocalJob(job.sourceUrl);
    } else {
      throw new Error("削除対象のIDが見つかりません。");
    }

    setSettingsJobStatus("求人情報を削除しました。");
    await refresh();
  } catch (error) {
    setSettingsJobStatus(`削除に失敗しました: ${error.message}`);
  }
}

async function getSupabaseJobSkillIds(jobId) {
  const rows = await supabaseRequest(`job_skills?select=skill_id&job_id=eq.${encodeURIComponent(jobId)}`);
  return [...new Set(rows.map((row) => row.skill_id).filter((id) => id !== null && id !== undefined))];
}

async function deleteOrphanSupabaseSkills(skillIds) {
  let deletedCount = 0;
  for (const skillId of skillIds) {
    const rows = await supabaseRequest(`job_skills?select=job_id&skill_id=eq.${encodeURIComponent(skillId)}&limit=1`);
    if (!rows.length) {
      await supabaseRequest(`skills?id=eq.${encodeURIComponent(skillId)}`, {
        method: "DELETE",
        headers: { prefer: "return=minimal" }
      });
      deletedCount += 1;
    }
  }
  return deletedCount;
}

async function cleanupSavedData() {
  if (!window.confirm("保存済み求人のスキル・資格を応募条件の原文から整理しますか？原文がない項目は推測せず、確認できる情報を維持します。")) return;
  setSettingsJobStatus("データを整理しています...");

  try {
    let updatedCount = 0;
    let removedSkillCount = 0;

    const jobs = state.supabase ? await getSupabaseJobs() : state.jobs;
    for (const job of jobs) {
      const cleaned = repairJobRequirements(job);
      const cleanedIncome = cleanJobIncome(job);
      if (!hasSkillListChanged(job.requiredSkills, cleaned.requiredSkills)
        && !hasSkillListChanged(job.preferredSkills, cleaned.preferredSkills)
        && !hasIncomeChanged(job, cleanedIncome)
        && job.requiredCertifications === cleaned.requiredCertifications
        && job.preferredCertifications === cleaned.preferredCertifications
        && job.referenceInfo === cleaned.referenceInfo) {
        continue;
      }

      updatedCount += 1;
      if (state.supabase && job.id) {
        const beforeSkillIds = await getSupabaseJobSkillIds(job.id);
        await supabaseRequest(`jobs?id=eq.${encodeURIComponent(job.id)}`, {
          method: "PATCH",
          body: JSON.stringify({
            required_skills: cleaned.requiredSkills,
            preferred_skills: cleaned.preferredSkills,
            required_certifications: cleaned.requiredCertifications,
            preferred_certifications: cleaned.preferredCertifications,
            reference_info: encodeJobReference(cleaned),
            annual_income_min: cleanedIncome.annualIncomeMin,
            annual_income_max: cleanedIncome.annualIncomeMax,
            annual_income_raw: cleanedIncome.annualIncomeRaw
          }),
          headers: { prefer: "return=minimal" }
        });
        await replaceSupabaseJobSkills(job.id, cleaned.requiredSkills, cleaned.preferredSkills);
        removedSkillCount += await deleteOrphanSupabaseSkills(beforeSkillIds);
      } else if (job.sourceUrl) {
        await saveLocalJobs([{ ...job, ...cleaned, ...cleanedIncome }]);
      }
    }

    if (state.supabase) {
      removedSkillCount += await cleanupAllOrphanSupabaseSkills();
    }

    await refresh();
    setSettingsJobStatus(`データ更新が完了しました。求人${updatedCount}件を整理し、未使用スキル${removedSkillCount}件を削除しました。`);
  } catch (error) {
    setSettingsJobStatus(`データ更新に失敗しました: ${error.message}`);
  }
}

async function reparseSavedDocuments() {
  if (state.supabase) {
    setSettingsJobStatus("再解析用の全文を読み込んでいます…");
    try { state.jobs = await getSupabaseJobs(); }
    catch (error) { setSettingsJobStatus(`全文の読み込みに失敗しました: ${error.message}`); return; }
  }
  const jobs = state.jobs.filter((job) => job.sourceDocument?.fullText);
  if (!jobs.length) { setSettingsJobStatus("全文が保存された求人がありません。求人を再取得してください。"); return; }
  if (!window.confirm(`保存済みの求人全文${jobs.length}件を、現在の抽出ルールで再解析しますか？`)) return;
  const button = document.querySelector("#reparseDocumentsButton");
  button.disabled = true;
  let updated = 0;
  let unchanged = 0;
  const failures = [];
  try {
    for (const job of jobs) {
      try {
        const parsed = normalizeClientJob(repairJobRequirements(window.reparseJobDocument(job)));
        if (jobContentKey(parsed) === jobContentKey(job)) { unchanged++; continue; }
        if (state.supabase) {
          await supabaseRequest(`jobs?id=eq.${encodeURIComponent(job.id)}`, { method: "PATCH", body: JSON.stringify(toDbJob(parsed, undefined)) });
          await replaceSupabaseJobSkills(job.id, parsed.requiredSkills, parsed.preferredSkills);
        } else await saveLocalJobs([parsed]);
        updated++;
      } catch (error) { failures.push({ id: job.id, error: error.message }); }
    }
    await refresh();
    setSettingsJobStatus(`全文から${updated}件を更新しました。変更なし ${unchanged}件。${failures.length ? `${failures.length}件は更新できませんでした。` : ""}`);
    if (failures.length) console.warn("source document reparse failed", failures);
  } finally { button.disabled = false; }
}

function cleanJobSkills(job) {
  const parser = getCompanyParser(job.company);
  const requiredSkills = cleanSkillList(job.requiredSkills || [], parser);
  const preferredSkills = cleanSkillList(job.preferredSkills || [], parser);
  return { requiredSkills, preferredSkills };
}

function cleanJobIncome(job) {
  const income = parseIncome(job.annualIncomeRaw || "");
  return {
    annualIncomeMin: income.min,
    annualIncomeMax: income.max,
    annualIncomeRaw: formatIncomeRaw(job.annualIncomeRaw || "", income)
  };
}

function cleanSkillList(skills, parser) {
  const ignorePattern = new RegExp(parser.ignoreSkillPatterns?.join("|") || "$^");
  return compactSkillList([...new Set(skills.map(normalizeSavedSkill).filter((skill) => isSavedSkillValid(skill, ignorePattern)))]);
}

function compactSkillList(skills) {
  return [...new Set(skills)].filter(skill => !(skill === "クラウド" && skills.some(name => ["AWS", "Azure", "GCP", "OCI"].includes(name))) && !(skill === "AI" && skills.some(name => ["機械学習", "生成AI"].includes(name))));
}

function isSavedSkillValid(skill, ignorePattern) {
  const dictionary = window.JobParserConfig?.skillDictionary || [];
  const normalized = normalizeSkill(skill);
  if (!normalized) return false;
  if (isExcludedSkillText(normalized)) return false;
  if (dictionary.some((term) => term.toLowerCase() === normalized.toLowerCase())) return true;
  return false;
}

function hasSkillListChanged(before = [], after = []) {
  const left = before.map(normalizeSkill).filter(Boolean);
  return left.length !== after.length || left.some((value, index) => value !== after[index]);
}

function hasIncomeChanged(job, cleanedIncome) {
  return job.annualIncomeRaw !== cleanedIncome.annualIncomeRaw
    || job.annualIncomeMin !== cleanedIncome.annualIncomeMin
    || job.annualIncomeMax !== cleanedIncome.annualIncomeMax;
}

async function cleanupAllOrphanSupabaseSkills() {
  const rows = await supabaseRequest("skills?select=id");
  let deletedCount = 0;
  for (const row of rows) {
    const used = await supabaseRequest(`job_skills?select=job_id&skill_id=eq.${encodeURIComponent(row.id)}&limit=1`);
    if (!used.length) {
      await supabaseRequest(`skills?id=eq.${encodeURIComponent(row.id)}`, {
        method: "DELETE",
        headers: { prefer: "return=minimal" }
      });
      deletedCount += 1;
    }
  }
  return deletedCount;
}

function switchView(viewId) {
  history.replaceState(null, "", "#" + viewId);
  els.tabs.forEach((tab) => tab.classList.toggle("is-active", tab.dataset.view === viewId));
  els.settingsButton.classList.toggle("is-active", viewId === "settings");
  els.views.forEach((view) => view.classList.toggle("is-active", view.id === viewId));
  if (viewId === "settings") {
    if (!settingsUi.dirty) renderDictionarySettings();
    switchSettingsTab(settingsUi.tab);
    renderSettingsJobList();
  }
}

function render() {
  updateCompanyOptions();
  const visibleJobs = filterJobs(state.jobs);
  const sortedJobs = sortJobs(visibleJobs);
  renderMetrics(visibleJobs);
  renderFilterControls();
  renderSkillChart(visibleJobs);
  renderCertificationChart(visibleJobs);
  renderCompanyChart(visibleJobs);
  // Cap how many cards enter the DOM at once; the limit resets whenever the
  // filter/sort signature changes and grows via the "もっと見る" button.
  const signature = JSON.stringify([
    els.searchInput.value.trim(),
    state.activeFacetFilters.map((filter) => `${filter.type}:${filter.key || ""}:${filter.normalizedName || filter.name}`),
    state.regionFilter,
    state.incomeFilter.min,
    state.incomeFilter.max,
    state.sortKey
  ]);
  if (signature !== state.jobListSignature) {
    state.jobListSignature = signature;
    state.jobListLimit = 100;
  }
  renderJobList(els.jobList, sortedJobs.slice(0, state.jobListLimit));
  if (els.jobListMore) {
    const remaining = sortedJobs.length - state.jobListLimit;
    els.jobListMore.hidden = remaining <= 0;
    if (remaining > 0 && els.jobListMoreCount) {
      els.jobListMoreCount.textContent = `残り ${remaining.toLocaleString("ja-JP")} 件`;
    }
  }
  renderExplorerControls(visibleJobs);
  renderSettingsJobList();
}

const PREFECTURE_NAMES = "北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県".split(" ");

function getJobRegions(job) {
  const location = getLocationSearchText(job.location);
  if (!location) return ["地域未取得"];
  const regions = new Set();
  PREFECTURE_NAMES.forEach((name) => {
    const short = name === "北海道" ? name : name.slice(0, -1);
    const pattern = name === "京都府" ? /(?<!東)京都/ : new RegExp(short);
    if (pattern.test(location)) regions.add(name);
  });
  LOCATION_ALIASES.forEach(([pattern, prefecture]) => {
    if (pattern.test(location)) regions.add(prefecture);
  });
  if (/海外|アメリカ|米国|ソウル|韓国|台北|台湾|タイ[（(]|バンコク|インド|シンガポール|フィリピン|マニラ|ジャカルタ/i.test(location)) regions.add("海外");
  if (/首都圏|関東|関西|全国|^日本$|^国内$/.test(location)) regions.add("全国・広域");
  return regions.size ? [...regions] : ["地域未取得"];
}

// City names are matched as words in English; office aliases are intentionally specific.
const LOCATION_ALIASES = [
  [/\bSapporo\b|札幌/i, "北海道"], [/\bSendai\b|仙台/i, "宮城県"],
  [/\bAizuwakamatsu\b|会津若松/i, "福島県"], [/\bMaebashi\b|前橋/i, "群馬県"],
  [/\bTokyo\b|都内|豊洲|品川|大手町|新宿|日比谷|吉祥寺|初台|渋谷|泉岳寺|神保町|大井町|三鷹|市[ヶケ]谷|蒲田|大森山王ビル/i, "東京都"],
  [/\bYokohama\b|\bKawasaki\b|横浜|川崎|武蔵小杉|玉川事業[場所]/i, "神奈川県"],
  [/\bNagoya(?:\s*Hub)?\b|名古屋|豊田市/i, "愛知県"],
  [/\bOsaka\b/i, "大阪府"], [/\bFukuoka\b/i, "福岡県"],
  [/\bKumamoto\b/i, "熊本県"], [/沼津|裾野市/, "静岡県"],
  [/千葉ニュータウン/, "千葉県"],
  [/小山工場/, "栃木県"], [/松山第[2２二]電気ビル/, "愛媛県"],
  // Official Fujitsu office address: https://global.fujitsu/ja-jp/about/corporate/facilities/kawasaki
  [/^(?:Fujitsu\s+)?Technology\s+Park\b/i, "神奈川県"]
];

function cleanJobLocation(raw) {
  let location = String(raw || "").trim();
  // These labels mark the end of the location section, not another work site.
  location = location.split(/(?:【?その他参考URL】?|この職種[へに]応募|職種一覧[へに]戻る|応募方法|関連タグ|ピックアップ|関連リンク|Apply for this job|Back to Open Positions)/i)[0];
  location = location.split(/https?:\/\/|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i)[0];
  location = location.replace(/^[\s*・]+/, "").trim();
  if (/^NRI(?: ITソリューションズ)?アメリカ/.test(location)) location = "アメリカ";
  location = location.replace(/\s*[*＊].*$/, "");
  location = location.replace(/^は(.+?)ですが、.*$/, "$1");
  if (/^希望用】|^システムコンサルティング分野$/.test(location)) return "";
  return cleanText(location);
}

function getLocationSearchText(raw) {
  // Travel and possible future assignments are not the advertised work location.
  return cleanJobLocation(raw).normalize("NFKC").split(/※|【遠隔勤務】|将来的に|への出張|に出張/)[0].trim()
    .replace(/^当面は客先常駐[（(]府中[）)]$/, "東京都府中市")
    .replace(/[,、・\s]*(?:西日本拠点|全国拠点)[（(].*$/, "");
}

function resetAllFilters() {
  state.activeFacetFilters = [];
  state.regionFilter = "";
  state.incomeFilter = { min: INCOME_FILTER_MIN, max: INCOME_FILTER_MAX };
  els.searchInput.value = "";
  render();
}

function renderExplorerControls(visibleJobs) {
  const counts = new Map();
  state.jobs.forEach((job) => getJobRegions(job).forEach((region) => counts.set(region, (counts.get(region) || 0) + 1)));
  els.regionFilter.replaceChildren(new Option("すべての都道府県", ""));
  [...PREFECTURE_NAMES, "海外", "全国・広域", "地域未取得"].filter(region => counts.has(region)).forEach((region) => {
    const count = counts.get(region);
    els.regionFilter.add(new Option(`${region} (${count})`, region));
  });
  els.regionFilter.value = state.regionFilter;
  els.regionCount.textContent = new Set(visibleJobs.flatMap(getJobRegions).filter((region) => PREFECTURE_NAMES.includes(region))).size;
  els.resultCount.textContent = `${visibleJobs.length} / ${state.jobs.length}件`;
  els.activeFilters.replaceChildren();
  function chip(label, remove) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `${label} ×`;
    button.setAttribute("aria-label", `${label}の条件を解除`);
    button.addEventListener("click", () => { remove(); render(); });
    els.activeFilters.appendChild(button);
  }
  state.activeFacetFilters.forEach((filter) => chip(filter.name, () => {
    state.activeFacetFilters = state.activeFacetFilters.filter((item) => item !== filter);
  }));
  if (state.regionFilter) chip(state.regionFilter, () => { state.regionFilter = ""; });
  if (isIncomeFilterActive()) chip(`年収 ${state.incomeFilter.min}〜${state.incomeFilter.max}万円`, () => {
    state.incomeFilter = { min: INCOME_FILTER_MIN, max: INCOME_FILTER_MAX };
  });
  if (els.searchInput.value.trim()) chip(`検索: ${els.searchInput.value.trim()}`, () => { els.searchInput.value = ""; });
  els.activeFilters.hidden = !els.activeFilters.childElementCount;
  els.resetAllFilters.disabled = els.activeFilters.hidden;
}

function renderFilterControls() {
  const skillCount = countActiveFilters("skill");
  const certificationCount = countActiveFilters("certification");
  const companyCount = countActiveFilters("company");
  updateIncomeFilterControls();
  updateSortControls();
  els.resetSkillFilters.hidden = skillCount === 0;
  els.resetCertificationFilters.hidden = certificationCount === 0;
  els.resetCompanyFilters.hidden = companyCount === 0;
  els.resetSkillFilters.textContent = skillCount ? `スキル条件リセット (${skillCount})` : "スキル条件リセット";
  els.resetCertificationFilters.textContent = certificationCount ? `資格条件リセット (${certificationCount})` : "資格条件リセット";
  els.resetCompanyFilters.textContent = companyCount ? `企業条件リセット (${companyCount})` : "企業条件リセット";
}

function toggleSortMenu(event) {
  event.stopPropagation();
  const expanded = els.sortMenuButton.getAttribute("aria-expanded") === "true";
  setSortMenuOpen(!expanded);
}

function handleSortMenuClick(event) {
  const button = event.target.closest("[data-sort-value]");
  if (!button) return;
  state.sortKey = button.dataset.sortValue || "default";
  setSortMenuOpen(false);
  render();
}

function closeSortMenuOnOutsideClick(event) {
  if (els.sortMenu.hidden) return;
  if (event.target.closest(".sort-menu")) return;
  setSortMenuOpen(false);
}

function setSortMenuOpen(open) {
  els.sortMenu.hidden = !open;
  els.sortMenuButton.setAttribute("aria-expanded", String(open));
}

function updateSortControls() {
  els.sortMenuButton.classList.toggle("is-active", state.sortKey !== "default");
  els.sortMenu.querySelectorAll("[data-sort-value]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.sortValue === state.sortKey);
  });
}

function handleIncomeFilterInput(event) {
  const min = readIncomeFilterValue(els.incomeMinRange, INCOME_FILTER_MIN);
  const max = readIncomeFilterValue(els.incomeMaxRange, INCOME_FILTER_MAX);
  if (event.target === els.incomeMinRange && min > max) {
    state.incomeFilter.min = max;
    state.incomeFilter.max = max;
  } else if (event.target === els.incomeMaxRange && max < min) {
    state.incomeFilter.min = min;
    state.incomeFilter.max = min;
  } else {
    state.incomeFilter.min = min;
    state.incomeFilter.max = max;
  }
  render();
}

function readIncomeFilterValue(input, fallback) {
  const value = Number(input?.value);
  return Number.isFinite(value) ? Math.round(value / INCOME_FILTER_STEP) * INCOME_FILTER_STEP : fallback;
}

function updateIncomeFilterControls() {
  const min = clampIncomeFilterValue(state.incomeFilter.min, INCOME_FILTER_MIN, state.incomeFilter.max);
  const max = clampIncomeFilterValue(state.incomeFilter.max, min, INCOME_FILTER_MAX);
  state.incomeFilter.min = min;
  state.incomeFilter.max = max;
  els.incomeMinRange.value = String(min);
  els.incomeMaxRange.value = String(max);
  els.incomeMinRange.parentElement?.style.setProperty("--income-min-pos", `${(min / INCOME_FILTER_MAX) * 100}%`);
  els.incomeMinRange.parentElement?.style.setProperty("--income-max-pos", `${(max / INCOME_FILTER_MAX) * 100}%`);
  els.incomeFilterMinLabel.textContent = formatIncomeFilterAmount(INCOME_FILTER_MIN);
  els.incomeFilterMaxLabel.textContent = formatIncomeFilterAmount(INCOME_FILTER_MAX);
  els.incomeFilterValue.textContent = isIncomeFilterActive()
    ? `${formatIncomeFilterAmount(min)} - ${formatIncomeFilterAmount(max)}`
    : "指定なし";
  els.resetIncomeFilter.hidden = !isIncomeFilterActive();
}

function clampIncomeFilterValue(value, min, max) {
  const numeric = Number.isFinite(value) ? value : min;
  return Math.min(max, Math.max(min, numeric));
}

function formatIncomeFilterAmount(value) {
  return `${value}万円`;
}

function isIncomeFilterActive() {
  return state.incomeFilter.min > INCOME_FILTER_MIN || state.incomeFilter.max < INCOME_FILTER_MAX;
}

function updateCompanyOptions() {
  const previousCrawlCompany = els.crawlCompanySelect.value;
  const previousCrawlUrl = els.crawlUrl.value;
  const parserCompanies = Object.keys(window.JobParserConfig?.companies || {});
  const companies = [...new Set([...parserCompanies, ...state.jobs.map((job) => job.company).filter(Boolean), "株式会社NTTデータ"]
    .map(canonicalCompanyOptionName)
    .filter((company) => company && !isHiddenCompanyOption(company)))]
    .sort((a, b) => a.localeCompare(b, "ja"));
  [els.crawlCompanySelect, els.manualCompanySelect].forEach((select) => {
    const current = canonicalCompanyOptionName(select.value);
    select.innerHTML = "";
    companies.forEach((company) => {
      const option = document.createElement("option");
      option.value = company;
      option.textContent = company;
      select.appendChild(option);
    });
    const custom = document.createElement("option");
    custom.value = "custom";
    custom.textContent = "直接入力";
    select.appendChild(custom);
    select.value = companies.includes(current) || current === "custom" ? current : companies[0];
  });
  syncCompanySelect(els.crawlCompanySelect, els.companyName);
  const configUrl = window.JobParserConfig?.companies?.[els.crawlCompanySelect.value]?.listUrl || "";
  if (els.crawlCompanySelect.value === previousCrawlCompany && previousCrawlUrl && previousCrawlUrl !== configUrl) {
    els.crawlUrl.value = previousCrawlUrl;
  }
  syncCompanySelect(els.manualCompanySelect, els.manualCompanyName);
}

function canonicalCompanyOptionName(name) {
  const canonical = canonicalCompanyName(name);
  return isFujitsuParserCompany(name) || isFujitsuParserCompany(canonical)
    ? "富士通株式会社"
    : canonical;
}

function isHiddenCompanyOption(name) {
  return /富士通\s*japan|fujitsu\s*japan|ntt\s*data\s*group|ntt\s*データ\s*グループ/i.test(cleanCompanyName(name));
}

function renderMetrics(jobs) {
  const companyCounts = countCompanies(jobs);
  const incomeValues = jobs.map(getJobAverageIncome).filter(Number.isFinite);
  const avg = incomeValues.length
    ? Math.round(incomeValues.reduce((sum, value) => sum + value, 0) / incomeValues.length)
    : null;

  els.jobCount.textContent = jobs.length;
  els.companyCount.textContent = companyCounts.length;
  renderRepresentativeCompanies(companyCounts);
  els.avgIncome.textContent = avg ? `${avg}万円` : "-";
  document.querySelector("#avgIncomeLabel").textContent = "平均年収";
}

function countCompanies(jobs) {
  const map = new Map();
  jobs.forEach((job) => {
    const company = canonicalCompanyName(job.company || "");
    const key = normalizeCompanyKey(company);
    if (!key) return;
    const current = map.get(key) || { name: company, count: 0 };
    current.count += 1;
    map.set(key, current);
  });
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ja"));
}

function renderRepresentativeCompanies(companyCounts) {
  els.representativeCompanies.innerHTML = "";
  if (!companyCounts.length) {
    els.representativeCompanies.textContent = "-";
    return;
  }
  companyCounts.slice(0, 4).forEach(({ name, count }) => {
    const item = document.createElement("span");
    item.textContent = `${name} ${count}`;
    els.representativeCompanies.appendChild(item);
  });
}

function getJobAverageIncome(job) {
  const range = getJobIncomeRange(job);
  return range ? (range.min + range.max) / 2 : null;
}

function estimateMissingIncome(job) {
  if (Number.isFinite(job.annualIncomeMin) || Number.isFinite(job.annualIncomeMax)) return null;
  const title = String(job.title || "").normalize("NFKC");
  if (/インターン|\bintern(?:ship)?\b|学生アルバイト/i.test(title)) return null;
  const benchmark = window.JobParserConfig?.incomeBenchmarks?.[canonicalCompanyName(job.company)];
  if (!benchmark) return null;
  // Infer occupation from the job title, not technologies or customers mentioned in its body.
  let role = "overall";
  if (/マネージャー?|マネジャー|マネジメント|管理職|\b(?:manager|PM|director)\b/i.test(title)) role = "manager";
  else if (/データサイエンティスト|\bdata scientist\b/i.test(title)) role = "data";
  else if (/コーポレート|\bcorporate\b/i.test(title)) role = "corporate";
  else if (/研究|\bresearch(?:er)?\b/i.test(title)) role = "research";
  else {
    const consultant = /コンサル|\bconsultant\b/i.test(title);
    const engineer = /エンジニア|開発|システム制御|アーキテクト|\b(?:engineer|developer|architect|SRE)\b/i.test(title);
    if (consultant && !engineer) role = "consultant";
    else if (engineer && !consultant) role = "engineer";
  }
  // Small samples and unclear/mixed titles use the broader company aggregate.
  if (role !== "overall" && (!benchmark.roles[role] || benchmark.roles[role].count < 10)) role = "overall";
  const sample = role === "overall" ? benchmark.overall : benchmark.roles[role];
  const center = Math.round(sample.mean / 50) * 50;
  return { version: "employee-average-2026-10-12-v1", company: job.company, jobTitle: title,
    min: Math.max(0, center - 200), max: center + 200, center, role,
    baselineMean: sample.mean, sampleCount: sample.count, sourceUrl: benchmark.sourceUrl,
    sourceName: benchmark.sourceName, checkedAt: benchmark.checkedAt, sourceUpdatedAt: benchmark.updatedAt,
    method: "社員投稿の職種別平均（判定困難・少数回答は会社平均）を50万円単位に丸め、前後200万円を参考幅とする" };
}

function getJobIncomeDisplay(job) {
  const estimate = job.salaryEstimate;
  if (!Number.isFinite(job.annualIncomeMin) && !Number.isFinite(job.annualIncomeMax) && estimate) return `推定 ${estimate.min}〜${estimate.max}万円`;
  return job.annualIncomeRaw || "年収未取得";
}

function renderSkillChart(jobs) {
  const key = els.skillTypeFilter.value === "preferred" ? "preferredSkills" : "requiredSkills";
  const counts = countSkills(jobs, key);
  els.skillChart.innerHTML = "";
  els.skillChart.classList.toggle("empty", counts.length === 0);
  els.skillChart.classList.toggle("word-cloud", counts.length > 0);
  if (!counts.length) {
    els.skillChart.textContent = "データがありません";
    return;
  }

  renderWordCloud(els.skillChart, counts, "skill", key);
}

function renderCertificationChart(jobs) {
  const counts = countCertifications(jobs);
  els.certificationChart.innerHTML = "";
  els.certificationChart.classList.toggle("empty", counts.length === 0);
  els.certificationChart.classList.toggle("word-cloud", counts.length > 0);
  if (!counts.length) {
    els.certificationChart.textContent = "データがありません";
    return;
  }
  renderWordCloud(els.certificationChart, counts, "certification");
}

function renderCompanyChart(jobs) {
  const counts = countCompanies(jobs).map(({ name, count }) => ({ name, count }));
  els.companyChart.innerHTML = "";
  els.companyChart.classList.toggle("empty", counts.length === 0);
  els.companyChart.classList.toggle("word-cloud", counts.length > 0);
  if (!counts.length) {
    els.companyChart.textContent = "データがありません";
    return;
  }
  renderWordCloud(els.companyChart, counts, "company");
}

function renderWordCloud(container, counts, type = "skill", key = "") {
  const max = counts[0].count;
  const visibleCounts = prioritizeSelectedCounts(counts, type, key);
  const limit = getTrendVisibleLimit(type);
  const primaryCounts = visibleCounts.slice(0, limit);
  const collapsedCounts = visibleCounts.slice(limit);
  renderWordCloudItems(container, primaryCounts, max, type, key, 0);
  if (!collapsedCounts.length) return;

  const details = document.createElement("details");
  details.className = "trend-collapse";
  const summary = document.createElement("summary");
  const openLabel = "閉じる";
  const closedLabel = `さらに表示 (${collapsedCounts.length})`;
  summary.textContent = closedLabel;
  const body = document.createElement("div");
  body.className = "trend-collapse-body";
  details.append(summary, body);
  details.addEventListener("toggle", () => {
    summary.textContent = details.open ? openLabel : closedLabel;
  });
  container.appendChild(details);
  renderWordCloudItems(body, collapsedCounts, max, type, key, primaryCounts.length);
}

function getTrendVisibleLimit(type) {
  if (type === "certification") return CERTIFICATION_TREND_VISIBLE_LIMIT;
  if (type === "company") return COMPANY_TREND_VISIBLE_LIMIT;
  return SKILL_TREND_VISIBLE_LIMIT;
}

function renderWordCloudItems(container, counts, max, type, key, startIndex = 0) {
  counts.forEach(({ name, count }, index) => {
    const selected = isCurrentFacetFilter(name, type, key);
    const weight = count <= 1 || max <= 1 ? 0 : (count - 1) / (max - 1);
    const meta = getDictionaryMeta(name, type);
    const item = document.createElement("button");
    item.className = `cloud-word ${getWordCategoryClass(name, type, meta)}`;
    item.type = "button";
    const rgb = colorToRgb(meta.color);
    if (rgb) item.style.setProperty("--word-rgb", rgb);
    const size = type === "certification" || type === "company" ? "13px" : `${12 + weight * 30}px`;
    item.style.setProperty("--size", size);
    item.style.setProperty("--alpha", `${0.46 + weight * 0.54}`);
    item.style.setProperty("--delay", `${(startIndex + index) * 16}ms`);
    item.title = `${name}: ${count}件`;
    item.textContent = name;
    item.classList.toggle("is-filtering", selected);
    item.addEventListener("click", () => {
      toggleFacetFilter(name, type, key);
      render();
    });
    const badge = document.createElement("span");
    badge.textContent = count;
    item.appendChild(badge);
    container.appendChild(item);
  });
}

function prioritizeSelectedCounts(counts, type, key = "") {
  return [...counts].sort((a, b) => {
    const leftSelected = isCurrentFacetFilter(a.name, type, key);
    const rightSelected = isCurrentFacetFilter(b.name, type, key);
    if (leftSelected !== rightSelected) return leftSelected ? -1 : 1;
    return b.count - a.count || a.name.localeCompare(b.name, "ja");
  });
}

function getDictionaryMeta(name, type) {
  if (type === "company") return {};
  const meta = window.JobParserConfig?.dictionaryMeta?.[type]?.[normalizeDictionaryKey(name)];
  return meta || {};
}

function getWordCategoryClass(name, type, meta = {}) {
  if (type === "company") return "word-company";
  if (meta.category) return `word-${meta.category}`;
  if (type === "certification") return "word-certification";
  const value = normalizeSkill(name).toLowerCase();
  if (matchesTerm(value, [
    "javascript", "typescript", "python", "java", "c#", "c++", "go", "ruby", "php", "sql",
    "swift", "kotlin", "scala", "rust", "r", "vba", "shell", "bash", "powershell", "html", "css"
  ])) return "word-language";
  if (matchesTerm(value, [
    "react", "vue", "angular", "spring", "spring boot", "node.js", "next.js", "nuxt", "express",
    "nestjs", "django", "flask", "fastapi", "laravel", "rails", ".net", "asp.net", "unity", "unreal engine"
  ])) return "word-framework";
  if (matchesTerm(value, [
    "aws", "azure", "gcp", "docker", "kubernetes", "linux", "terraform", "ansible", "jenkins",
    "github actions", "ci/cd", "devops", "sre", "vmware", "openshift", "eks", "aks", "cloud run", "lambda",
    "オンプレミス", "クラウド", "windows server"
  ])) return "word-infra";
  if (matchesTerm(value, [
    "postgresql", "mysql", "oracle", "sql server", "mongodb", "redis", "elasticsearch", "dynamodb",
    "bigquery", "snowflake", "redshift", "databricks", "etl", "bi", "dwh", "データマート",
    "データ分析", "データ基盤", "データベース", "tableau", "power bi", "looker", "dbt"
  ])) return "word-data";
  if (matchesTerm(value, [
    "ai", "生成ai", "機械学習", "mlops", "llm", "rag", "kaggle", "pytorch", "tensorflow", "vllm",
    "hpc", "cpu", "npu", "gpgpu", "アクセラレータ"
  ])) return "word-ai";
  if (matchesTerm(value, [
    "scm", "erp", "sap", "sap s/4hana", "oracle cloud scm", "kinaxis", "kinaxis maestro", "anaplan", "o9",
    "mcframe", "サプライチェーン", "物流", "調達", "生産計画", "在庫", "品質管理",
    "組み込みシステム", "組み込み", "webシステム", "制御システム", "制御モデル",
    "車両性能シミュレーション", "モデルベース開発", "エンジニアリングシステム", "情報管理システム"
  ])) return "word-domain";
  if (matchesTerm(value, [
    "要件定義", "設計", "開発", "運用", "仕様定義", "上流工程", "詳細設計", "テスト",
    "基本設計", "外部設計", "内部設計", "単体テスト", "結合テスト", "総合テスト", "uat",
    "品質保証", "qa", "テスト自動化", "アジャイル", "スクラム", "ウォーターフォール", "api設計"
  ])) return "word-process";
  if (matchesTerm(value, [
    "プロジェクトマネジメント", "ステークホルダーマネジメント", "チームリード", "チームリーダー",
    "リーダー", "リーダーシップ", "テックリード", "リードエンジニア", "エンジニアリングマネージャー",
    "プロジェクトリーダー", "プロジェクトマネージャー", "プロジェクト推進", "サブリーダー",
    "マネジメント", "メンバーマネジメント", "ラインマネジメント", "組織マネジメント",
    "qcd", "顧客折衝", "pl", "pm", "pmo", "wbs", "課題管理", "リスク管理", "進捗管理",
    "予算管理", "要員管理", "体制構築", "チームビルディング", "ベンダーマネジメント",
    "ベンダー管理", "ベンダーコントロール", "パートナー管理", "パートナー折衝",
    "ピープルマネジメント", "プロダクトマネジメント", "プロダクトオーナー",
    "プロダクトオーナーシップ", "プロダクト責任者", "プロダクト企画", "ロードマップ策定",
    "pdm", "po", "チームマネジメント"
  ])) return "word-management";
  if (matchesTerm(value, [
    "セキュリティ", "ゼロトラスト", "認証", "認可", "oauth", "oidc", "saml", "active directory", "entra id"
  ])) return "word-security";
  return "word-general";
}

function matchesTerm(value, terms) {
  return terms.some((term) => value === term.toLowerCase());
}

function colorToRgb(color) {
  const value = String(color || "").trim();
  if (!/^#[0-9a-f]{6}$/i.test(value)) return "";
  const hex = value.slice(1);
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16)
  ].join(", ");
}

function toggleFacetFilter(name, type, key = "") {
  const normalizedName = normalizeFacetName(name, type);
  if (!normalizedName) return;
  const index = state.activeFacetFilters.findIndex((filter) => isSameFacetFilter(filter, type, key, normalizedName));
  if (index >= 0) {
    state.activeFacetFilters.splice(index, 1);
    return;
  }
  state.activeFacetFilters.push({
    name: normalizedName,
    normalizedName: normalizedName.toLowerCase(),
    type,
    key
  });
}

function clearFacetFilters(type = "") {
  if (!type) {
    state.activeFacetFilters = [];
    return;
  }
  state.activeFacetFilters = state.activeFacetFilters.filter((filter) => filter.type !== type);
}

function isCurrentFacetFilter(name, type, key = "") {
  const normalizedName = normalizeFacetName(name, type);
  return state.activeFacetFilters.some((filter) => isSameFacetFilter(filter, type, key, normalizedName));
}

function isSameFacetFilter(filter, type, key, normalizedName) {
  return filter.type === type
    && filter.key === key
    && filter.normalizedName === normalizedName.toLowerCase();
}

function normalizeFacetName(name, type) {
  if (type === "company") return canonicalCompanyName(name);
  if (type === "category") return cleanText(name);
  return type === "certification" ? normalizeCertification(name) : normalizeSkill(name);
}

function countActiveFilters(type) {
  return state.activeFacetFilters.filter((filter) => filter.type === type).length;
}

function renderJobList(container, jobs) {
  container.innerHTML = "";
  container.classList.toggle("empty", jobs.length === 0);
  if (!jobs.length) {
    container.textContent = container === els.jobList
      ? (state.jobs.length ? "条件に合う求人がありません。条件を解除して探してみてください。" : "求人を取得・追加すると、この一覧で比較できます。")
      : "取得した求人がここに表示されます";
    return;
  }

  jobs.forEach((rawJob) => {
    const job = { ...rawJob, salaryEstimate: estimateMissingIncome(rawJob) };
    const card = els.template.content.firstElementChild.cloneNode(true);
    const highlightTerms = getHighlightTerms();
    setHighlightedText(card.querySelector("h3"), job.title || "職種名未取得", highlightTerms);
    setHighlightedText(card.querySelector(".company"), job.company || "企業名未設定", highlightTerms);
    setHighlightedText(card.querySelector(".income"), getJobIncomeDisplay(job), highlightTerms);
    card.querySelector(".income").classList.toggle("is-estimated", Boolean(job.salaryEstimate));
    renderMatchSummary(card.querySelector(".match-summary"), getJobMatchSummary(job, highlightTerms));
    const detailButton = card.querySelector(".job-detail-button");
    let rendered = false;
    let loading = false;
    detailButton.addEventListener("click", async () => {
      if (loading) return;
      if (rendered) {
        openJobModal(card);
        return;
      }
      loading = true;
      renderJobDetails(card, job, highlightTerms);
      openJobModal(card);
      try {
        if (rawJob.detailsPending || rawJob.archivePending) {
          setJobModalStatus("詳細を読み込んでいます…");
          await ensureJobDetails(rawJob);
          renderJobDetails(card, { ...job, description: rawJob.description, notes: rawJob.notes, referenceInfo: rawJob.referenceInfo, sourceDocument: rawJob.sourceDocument }, highlightTerms);
          buildJobModalContent(card);
        }
        rendered = true;
        setJobModalStatus("");
      } catch (error) {
        setJobModalStatus(`全文を取得できませんでした: ${error.message} 閉じて開くと再試行します。`);
      } finally { loading = false; }
    });
    renderJobMeta(card.querySelector(".job-meta"), job);
    renderHighlightedList(card.querySelector(".required"), job.requiredSkills || [], highlightTerms);
    renderHighlightedList(card.querySelector(".preferred"), job.preferredSkills || [], highlightTerms);
    renderCertificationTags(card.querySelector(".certifications"), getJobCertifications(job), highlightTerms);
    const source = card.querySelector(".source");
    const pageUrl = job.sourceDocument?.sourceUrl || job.sourceUrl;
    const hasSourcePage = pageUrl && !pageUrl.startsWith("manual:");
    source.href = hasSourcePage ? pageUrl : "#";
    source.hidden = !hasSourcePage;
    container.appendChild(card);
  });
}

// 求人詳細はカード内展開ではなくモーダルで表示する。
// カード内の .job-detail-content は描画専用の置き場として保持し、
// モーダルを開くたびにカードの各セクションの複製を流し込む。
let jobModalLastFocus = null;

function buildJobModalContent(card) {
  const body = els.jobModalBody;
  body.innerHTML = "";
  body.appendChild(card.querySelector(".job-card-head").cloneNode(true));
  body.appendChild(card.querySelector(".job-meta").cloneNode(true));
  body.appendChild(card.querySelector(".skill-block").cloneNode(true));
  const detailBlock = card.querySelector(".job-detail-block");
  if (detailBlock && !detailBlock.hidden) {
    body.appendChild(card.querySelector(".job-detail-content").cloneNode(true));
  }
  const source = card.querySelector(".source");
  if (source && !source.hidden) body.appendChild(source.cloneNode(true));
  els.jobModal.querySelector(".job-modal-dialog").scrollTop = 0;
}

function openJobModal(card) {
  buildJobModalContent(card);
  jobModalLastFocus = document.activeElement;
  els.jobModal.hidden = false;
  document.body.style.overflow = "hidden";
  els.jobModal.querySelector(".job-modal-close").focus();
}

function closeJobModal() {
  els.jobModal.hidden = true;
  document.body.style.overflow = "";
  setJobModalStatus("");
  if (jobModalLastFocus instanceof HTMLElement) jobModalLastFocus.focus();
  jobModalLastFocus = null;
}

function setJobModalStatus(text) {
  els.jobModalStatus.hidden = !text;
  els.jobModalStatus.textContent = text || "";
}

function renderJobDetails(card, job, highlightTerms) {
  const detailBlock = card.querySelector(".job-detail-block");
  const descriptionSection = card.querySelector(".description").closest("section");
  const notesSection = card.querySelector(".notes").closest("section");
  card.querySelector(".preferred").closest("section").hidden = !(job.preferredSkills || []).length;
  const description = job.description || "";
  const notes = job.notes || "";

  detailBlock.hidden = !description && !notes && !(job.preferredSkills || []).length;
  descriptionSection.hidden = !description;
  notesSection.hidden = !notes;
  setHighlightedText(card.querySelector(".description"), description, highlightTerms);
  setHighlightedText(card.querySelector(".notes"), notes, highlightTerms);
  const estimateSection = card.querySelector(".income-estimate");
  estimateSection.hidden = !job.salaryEstimate;
  if (job.salaryEstimate) {
    detailBlock.hidden = false;
    const estimate = job.salaryEstimate;
    const roleNames = { overall: "会社全体", engineer: "ITエンジニア", consultant: "コンサルタント", manager: "PM・ディレクション", data: "データサイエンティスト", corporate: "コーポレート", research: "研究開発職" };
    card.querySelector(".income-estimate-text").textContent = `${roleNames[estimate.role]}の社員投稿平均 ${estimate.baselineMean}万円（${estimate.sampleCount.toLocaleString("ja-JP")}件）を参考に、中心 ${estimate.center}万円・前後200万円で推定。職種の判定は求人名に基づきます。職位・経験・賞与により、この幅を超える場合があります。求人票の提示額ではありません。確認日: ${estimate.checkedAt}`;
    const link = card.querySelector(".income-estimate-source");
    link.href = estimate.sourceUrl;
    link.textContent = `${estimate.sourceName}の社員年収データ`;
  }
  const source = card.querySelector(".source-document");
  source.hidden = !job.sourceDocument?.fullText;
  if (!source.hidden) {
    detailBlock.hidden = false;
    card.querySelector(".source-document-text").textContent = job.sourceDocument.fullText;
    const date = new Date(job.sourceDocument.fetchedAt);
    card.querySelector(".source-document-date").textContent = `取得日時: ${Number.isNaN(date.getTime()) ? "未記録" : date.toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}`;
  }
}

function getHighlightTerms() {
  const query = els.searchInput.value.trim();
  return [...new Set([
    ...state.activeFacetFilters.map((filter) => filter.name),
    query,
    ...query.split(/\s+/)
  ].map(cleanText).filter(Boolean))];
}

function renderMatchSummary(container, matches) {
  container.innerHTML = "";
  container.hidden = matches.length === 0;
  matches.forEach(({ label, terms }) => {
    const item = document.createElement("span");
    item.textContent = `${label}: ${terms.join(" / ")}`;
    container.appendChild(item);
  });
}

function getJobMatchSummary(job, terms) {
  if (!terms.length) return [];
  const fields = [
    ["職種", [job.title]],
    ["企業", [job.company]],
    ["年収", [getJobIncomeDisplay(job)]],
    ["職務内容", [job.description]],
    ["勤務地", [job.location]],
    ["必須", job.requiredSkills || []],
    ["推奨", job.preferredSkills || []],
    ["資格", getJobCertifications(job)],
    ["備考", [job.notes, job.appealPoints, job.requiredCertifications, job.preferredCertifications]]
  ];

  return fields
    .map(([label, values]) => ({
      label,
      terms: terms.filter((term) => values.some((value) => textContainsTerm(value, term))).slice(0, 4)
    }))
    .filter((item) => item.terms.length);
}

function textContainsTerm(value, term) {
  const normalizedValue = normalizeSkill(value).toLowerCase();
  const normalizedTerm = normalizeSkill(term).toLowerCase();
  return normalizedValue.includes(normalizedTerm);
}

function getJobCertifications(job) {
  const sources = [
    job.requiredCertifications,
    job.preferredCertifications
  ];
  return [...new Set(sources
    .flatMap((value) => extractCertificationsFromText(value || ""))
    .map(normalizeCertification)
    .filter(Boolean))];
}

function renderCertificationTags(container, certifications, highlightTerms = []) {
  container.innerHTML = "";
  container.classList.toggle("certification-tags", certifications.length > 0);
  if (!certifications.length) {
    container.textContent = "-";
    return;
  }
  certifications.forEach((certification) => {
    const tag = document.createElement("span");
    setHighlightedText(tag, certification, highlightTerms);
    container.appendChild(tag);
  });
}

function renderHighlightedList(container, values, highlightTerms = []) {
  container.innerHTML = "";
  container.classList.toggle("skill-cards", values.length > 0);
  container.toggleAttribute("role", values.length > 0);
  if (values.length) container.setAttribute("role", "list");
  if (!values.length) {
    container.textContent = "-";
    return;
  }
  values.forEach((value) => {
    const item = document.createElement("span");
    item.className = "skill-card";
    item.setAttribute("role", "listitem");
    setHighlightedText(item, value, highlightTerms);
    container.appendChild(item);
  });
}

function setHighlightedText(element, value, highlightTerms = []) {
  element.innerHTML = "";
  const text = String(value || "");
  const terms = normalizeHighlightTerms(highlightTerms);
  if (!text || !terms.length) {
    element.textContent = text;
    return;
  }

  const pattern = new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi");
  let lastIndex = 0;
  text.replace(pattern, (match, _term, offset) => {
    if (offset > lastIndex) {
      element.appendChild(document.createTextNode(text.slice(lastIndex, offset)));
    }
    const mark = document.createElement("mark");
    mark.textContent = match;
    element.appendChild(mark);
    lastIndex = offset + match.length;
    return match;
  });
  if (lastIndex < text.length) {
    element.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

function normalizeHighlightTerms(terms) {
  const seen = new Set();
  return terms
    .map(cleanText)
    .filter((term) => term.length >= 2)
    .sort((a, b) => b.length - a.length)
    .filter((term) => {
      const key = term.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function renderJobMeta(container, job) {
  const items = [
    ["勤務地", cleanJobLocation(job.location)],
    ["英語", job.preferredLanguage || job.requiredLanguage]
  ].filter(([, value]) => value);
  container.innerHTML = "";
  container.hidden = items.length === 0;
  items.forEach(([label, value]) => {
    const item = document.createElement("span");
    item.textContent = `${label}: ${value}`;
    container.appendChild(item);
  });
}

function filterJobs(jobs) {
  const regionalJobs = state.regionFilter ? jobs.filter((job) => getJobRegions(job).includes(state.regionFilter)) : jobs;
  const facetFiltered = state.activeFacetFilters.reduce(filterJobsByFacet, regionalJobs);
  const incomeFiltered = filterJobsByIncome(facetFiltered);
  const query = els.searchInput.value.trim().toLowerCase();
  if (!query) return incomeFiltered;
  return incomeFiltered.filter((job) => [
    job.company,
    job.title,
    job.description,
    job.annualIncomeRaw,
    job.appealPoints,
    job.location,
    job.requiredCertifications,
    job.preferredCertifications,
    ...(job.requiredSkills || []),
    ...(job.preferredSkills || []),
    job.notes
  ].join(" ").toLowerCase().includes(query));
}

function filterJobsByIncome(jobs) {
  if (!isIncomeFilterActive()) return jobs;
  return jobs.filter((job) => {
    const range = getJobIncomeRange(job);
    if (!range) return false;
    return range.max >= state.incomeFilter.min && range.min <= state.incomeFilter.max;
  });
}

function getJobIncomeRange(job) {
  const min = Number.isFinite(job.annualIncomeMin) ? job.annualIncomeMin : null;
  const max = Number.isFinite(job.annualIncomeMax) ? job.annualIncomeMax : null;
  if (min === null && max === null) return job.salaryEstimate ? { min: job.salaryEstimate.min, max: job.salaryEstimate.max } : null;
  return {
    min: min ?? max,
    max: max ?? min
  };
}

function sortJobs(jobs) {
  if (state.sortKey === "default") return jobs;
  return [...jobs].sort((a, b) => compareJobsBySortKey(a, b, state.sortKey));
}

function compareJobsBySortKey(a, b, sortKey) {
  if (sortKey === "income-desc") {
    return compareNullableNumbers(getJobAverageIncome(b), getJobAverageIncome(a));
  }
  if (sortKey === "income-asc") {
    return compareNullableNumbers(getJobAverageIncome(a), getJobAverageIncome(b));
  }
  if (sortKey === "company-asc") {
    return compareText(a.company, b.company) || compareText(a.title, b.title);
  }
  if (sortKey === "location-asc") {
    return compareText(a.location, b.location) || compareText(a.company, b.company) || compareText(a.title, b.title);
  }
  if (sortKey === "title-asc") {
    return compareText(a.title, b.title) || compareText(a.company, b.company);
  }
  if (sortKey === "date-desc") {
    return compareNullableNumbers(getJobTimestamp(b), getJobTimestamp(a));
  }
  if (sortKey === "date-asc") {
    return compareNullableNumbers(getJobTimestamp(a), getJobTimestamp(b));
  }
  return 0;
}

function compareNullableNumbers(a, b) {
  const aValid = Number.isFinite(a);
  const bValid = Number.isFinite(b);
  if (!aValid && !bValid) return 0;
  if (!aValid) return 1;
  if (!bValid) return -1;
  return a - b;
}

function compareText(a, b) {
  return cleanText(a || "").localeCompare(cleanText(b || ""), "ja");
}

function getJobTimestamp(job) {
  const date = new Date(job.updatedAt || job.createdAt || job.crawledAt || "");
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

// 職種カテゴリの丸めルール。stats.js の StatsLogic.JOB_CATEGORY_RULES / categorizeTitle と
// 同じ内容で、統計ページのカテゴリ別件数と一覧の絞り込み結果を一致させる。
// ルールを変更するときは stats.js 側も合わせて直すこと。
const JOB_CATEGORY_RULES = [
  { name: "セキュリティ", patterns: ["セキュリティ", "Security", "Cybersecurity", "\\bSOC\\b", "脆弱性", "ペネトレーション"] },
  { name: "データ・AI", patterns: ["データサイエンティスト", "データエンジニア", "データアナリスト", "データサイエンス", "データ分析", "データ基盤", "データマネジメント", "データ活用", "データドリブン", "機械学習", "AIエンジニア", "AI/データ", "AI・データ", "LLM", "生成AI", "AI研究", "AI開発", "AIモデル", "Data Scientist", "Data Engineer", "Data Analyst", "Machine Learning"] },
  { name: "コーポレート", patterns: ["経理", "人事", "法務", "総務", "財務", "FP&A", "M&A", "広報", "調達", "特許", "知財", "知的財産", "監査"] },
  { name: "コンサルタント", patterns: ["コンサルタント", "コンサルティング", "コンサル", "Consultant", "業務改革", "プロセス改革", "BPR", "ビジネスアナリスト"] },
  { name: "プロジェクト管理", patterns: ["プロジェクトマネージャ", "プロジェクトマネジメント", "プロジェクトリーダー", "プロジェクト管理", "プログラムマネージャ", "PMO", "ＰＭ", "\\bPM\\b", "プロダクトマネージャ", "プロダクトオーナー", "スクラムマスタ", "マネジメント", "マネージャー", "Manager", "プロジェクト推進", "推進マネージャー"] },
  { name: "クラウド", patterns: ["クラウド", "AWS", "Azure", "GCP"] },
  { name: "インフラ・ネットワーク", patterns: ["インフラ", "基盤", "サーバ", "ネットワーク", "プラットフォームエンジニア", "IAM", "認証基盤", "SRE"] },
  { name: "アーキテクト", patterns: ["アーキテクト", "アーキテクチャ"] },
  { name: "組込み・制御・生産", patterns: ["組み込み", "組込み", "組込", "ファームウェア", "制御系", "生産管理", "生産技術", "生産DX", "ハードウェア", "施工管理"] },
  { name: "テスト・QA", patterns: ["テスト", "品質保証", "品質管理", "品質評価", "検証エンジニア", "QA", "試験", "検査"] },
  { name: "運用・サポート・社内SE", patterns: ["運用", "保守", "ITサービスマネージャ", "サービスマネージャ", "ITSM", "業務管理", "社内SE", "社内ＳＥ", "情報システム", "情シス", "社内システム", "テクニカルサポート", "ヘルプデスク", "カスタマーサポート", "サポートエンジニア", "サポートメンバー", "support", "カスタマーサクセス"] },
  { name: "アプリケーション開発", patterns: ["アプリケーションエンジニア", "アプリケーション開発", "アプリケーションアーキテクト", "アプリケーションスペシャリスト", "アプリケーション", "フルスタック", "ソフトウェアエンジニア", "ソフトウェア開発", "バックエンド", "フロントエンド", "Webエンジニア", "アプリエンジニア", "アプリ開発"] },
  { name: "システムエンジニア", patterns: ["システムエンジニア", "システム開発", "開発エンジニア", "システム構築", "システムアナリスト", "システム更改", "\\bSE\\b", "開発", "設計"] },
  { name: "企画・事業開発・営業", patterns: ["事業企画", "事業開発", "企画提案", "企画", "セールス", "営業", "プリセールス", "ビジネスディベロッパー", "新規事業", "新規ビジネス", "新規サービス", "サービス企画", "ビジネス企画", "デザイナ", "マーケティング", "Marketing", "Designer", "Design", "インキュベーション", "事業探索", "経営変革", "事業構想", "アカウント"] },
  { name: "研究開発", patterns: ["研究開発", "リサーチ", "技術調査", "技術戦略", "研究職", "研究員", "研究者", "Research", "Scientist", "Researcher"] },
  { name: "エンジニア（その他）", patterns: ["エンジニア", "テックリード", "技術者", "スペシャリスト", "プロフェッショナル", "リード", "リーダー", "Engineer", "Lead"] }
];
const JOB_CATEGORY_OTHER = "その他";
const compiledJobCategoryRules = JOB_CATEGORY_RULES.map((rule) => ({
  name: rule.name,
  regexes: rule.patterns.map((pattern) => new RegExp(pattern, "i"))
}));


// FDE（Forward Deployed Engineer）判定。職種名だけでなく仕事内容で判定する。
// 基準の詳細は docs/fde-classification.md。app.js 側と同一内容を保つこと。
// 1) 職種名・本文に FDE / Forward Deployed / Deployed Engineer / Customer Engineer
// 2) タイトルにAI等の技術（生成AI・LLM・RAG・機械学習・画像認識・AI活用等）があり、
//    本文に顧客・現場への組み込み表現（顧客伴走・導入支援・現場実装等）がある
// 3) 本文にAI等の技術と、組み込み表現が2つ以上ある
// 研究開発・研究職は、明示的なFDE表記がない限り対象外（現場組み込みではなく研究のため）。
const FDE_CATEGORY = "FDE";
const FDE_EXPLICIT = /forward\s*deployed|foward\s*deployed|\bFDE\b|deployed engineer|customer engineer/i;
const FDE_TECH = /生成AI|LLM|RAG|機械学習|画像認識|AI活用|AI導入|AIソリューション|AIエージェント|AI Agent|データ活用|デジタルツイン|工場AI|検査自動化|AI・データ|Data & AI|データ＆AI/i;
const FDE_DEPLOY_PATTERNS = [
  "顧客伴走", "伴走支援", "伴走型", "現場に入", "顧客先", "お客様先", "クライアント先",
  "導入支援", "実装支援", "定着支援", "活用定着", "PoC.{0,12}(本番|実装|導入)",
  "ユースケース.{0,8}(創出|策定|設計)", "業務課題.{0,15}(解決|AI|実装)", "課題ヒアリング",
  "現場課題", "業務プロセス.{0,15}(組み込|実装|自動化)", "業務に組み込", "現場実装",
  "顧客業務", "お客様の業務", "クライアントの業務", "顧客適用", "社会実装"
].map((pattern) => new RegExp(pattern, "i"));
const FDE_RESEARCH_TITLE = /研究開発|研究者|研究職|リサーチャー/;

function isFdeJob(job) {
  const title = String(job?.title || "").normalize("NFKC");
  const text = [title, job?.description, job?.appeal_points, job?.appealPoints]
    .map((value) => String(value || "").normalize("NFKC")).join(" ");
  if (FDE_EXPLICIT.test(text)) return true;
  if (FDE_RESEARCH_TITLE.test(title)) return false;
  const deployHits = FDE_DEPLOY_PATTERNS.filter((regex) => regex.test(text)).length;
  if (FDE_TECH.test(title) && deployHits >= 1) return true;
  return FDE_TECH.test(text) && deployHits >= 2;
}

function categorizeJob(job) {
  return isFdeJob(job) ? FDE_CATEGORY : categorizeTitle(job?.title);
}
function categorizeJobTitle(title) {
  const text = String(title || "").normalize("NFKC");
  for (const rule of compiledJobCategoryRules) {
    if (rule.regexes.some((regex) => regex.test(text))) return rule.name;
  }
  return JOB_CATEGORY_OTHER;
}

function filterJobsByFacet(jobs, filter) {
  if (filter.type === "category") {
    return jobs.filter((job) => categorizeJob(job) === filter.name);
  }

  if (filter.type === "certification") {
    return jobs.filter((job) => getJobCertifications(job)
      .some((certification) => normalizeCertification(certification).toLowerCase() === filter.normalizedName));
  }

  if (filter.type === "company") {
    return jobs.filter((job) => canonicalCompanyName(job.company || "").toLowerCase() === filter.normalizedName);
  }

  if (filter.type === "skill" && filter.key) {
    return jobs.filter((job) => (job[filter.key] || [])
      .some((skill) => normalizeSkill(skill).toLowerCase() === filter.normalizedName));
  }

  return jobs;
}

function countSkills(jobs, key) {
  const map = new Map();
  jobs.forEach((job) => {
    const jobSkills = new Set((job[key] || []).map(normalizeSavedSkill).filter(Boolean));
    jobSkills.forEach((skill) => {
      map.set(skill, (map.get(skill) || 0) + 1);
    });
  });
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ja"));
}

function countCertifications(jobs) {
  const map = new Map();
  jobs.forEach((job) => {
    const jobCertifications = new Set(getJobCertifications(job).map(normalizeCertification).filter(Boolean));
    jobCertifications.forEach((certification) => {
      map.set(certification, (map.get(certification) || 0) + 1);
    });
  });
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ja"));
}

function renderDictionarySettings() {
  renderDictionaryEditor("skill");
  renderSkillCategoryEditor();
  renderDictionaryEditor("certification");
  refreshSkillCategorySelects();
  renderDictionaryCounts();
  renderSettingsOverview();
  const categoryFilter = document.querySelector("#dictionaryCategoryFilter");
  const previousCategory = categoryFilter.value;
  categoryFilter.replaceChildren(new Option("すべて", ""));
  getSkillCategoryEntries().forEach(entry => categoryFilter.add(new Option(getCategoryDisplayName(entry.category), entry.category)));
  categoryFilter.value = previousCategory;
  const guide = document.querySelector("#skillAliasGuide"); guide.replaceChildren();
  for (const [term, aliases] of Object.entries(window.JobParserConfig.skillAliases || {})) {
    const line = document.createElement("p"); line.textContent = `${aliases.join(" / ")} → ${term}`; guide.append(line);
  }
  filterDictionaryEditor();
}

function renderDictionaryEditor(type, draftEntries = null) {
  const editor = type === "skill" ? els.skillDictionaryEditor : els.certificationDictionaryEditor;
  if (!editor) return;
  editor.innerHTML = "";
  const entries = draftEntries || getDictionaryEntries(type);
  entries.forEach((entry) => editor.appendChild(createDictionaryRow(entry, type)));
  if (!entries.length) editor.appendChild(createDictionaryRow({ term: "", category: type === "certification" ? "certification" : "general", color: getCategoryColor(type === "certification" ? "certification" : "general") }, type));
}

function renderDictionaryCounts() {
  if (els.skillDictionaryCount) {
    els.skillDictionaryCount.textContent = `${countDictionaryRows("skill")}件`;
  }
  if (els.certificationDictionaryCount) {
    els.certificationDictionaryCount.textContent = `${countDictionaryRows("certification")}件`;
  }
}

function countDictionaryRows(type) {
  const editor = getDictionaryEditor(type);
  if (!editor) return 0;
  return [...editor.querySelectorAll("[data-dictionary-row]")]
    .filter((row) => cleanText(row.querySelector("[data-dictionary-field='term']")?.value || ""))
    .length;
}

function createDictionaryRow(entry, type) {
  const row = document.createElement("div");
  row.className = "dictionary-row";
  row.dataset.dictionaryRow = type;

  const termLabel = document.createElement("label");
  termLabel.textContent = type === "skill" ? "スキル名" : "資格名";
  const term = document.createElement("input");
  term.dataset.dictionaryField = "term";
  term.type = "text";
  term.value = entry.term || "";
  term.placeholder = type === "skill" ? "例: Python" : "例: PMP";
  termLabel.appendChild(term);

  const deleteButton = document.createElement("button");
  deleteButton.className = "danger-button compact-button";
  deleteButton.dataset.deleteDictionaryRow = type;
  deleteButton.type = "button";
  deleteButton.textContent = "削除";

  if (type === "skill") {
    const categoryLabel = document.createElement("label");
    categoryLabel.textContent = "カテゴリ";
    const category = document.createElement("select");
    category.dataset.dictionaryField = "category";
    fillSkillCategorySelect(category, entry.category || inferDictionaryCategory(entry.term || "", type));
    categoryLabel.appendChild(category);
    row.append(termLabel, categoryLabel, deleteButton);
  } else {
    row.classList.add("dictionary-row-simple");
    row.append(termLabel, deleteButton);
  }
  return row;
}

function switchSettingsTab(tab) {
  if (tab !== settingsUi.tab) { document.querySelector("#dictionarySearch").value = ""; document.querySelector("#dictionaryCategoryFilter").value = ""; document.querySelector("#dictionaryUsageFilter").value = "all"; }
  settingsUi.tab = tab;
  document.querySelectorAll("[data-settings-tab]").forEach(button => { button.setAttribute("aria-selected", String(button.dataset.settingsTab === tab)); button.tabIndex = button.dataset.settingsTab === tab ? 0 : -1; });
  document.querySelectorAll("[data-settings-pane]").forEach(pane => { pane.hidden = pane.dataset.settingsPane !== tab; });
  els.dictionaryForm.hidden = tab === "jobs";
  document.querySelector("#settingsDictionaryToolbar").hidden = tab === "jobs";
  document.querySelector("#dictionaryCategoryFilter").closest("label").hidden = tab !== "skill";
  document.querySelector("#dictionaryUsageFilter").closest("label").hidden = tab === "skill-category";
  document.querySelector("#dictionarySort").closest("label").hidden = tab === "skill-category";
  if (tab === "jobs") renderSettingsJobList(); else filterDictionaryEditor();
  renderSettingsOverview();
}

function getDictionaryUsage() {
  if (dictionaryUsageJobs === state.jobs && dictionaryUsageCache) return dictionaryUsageCache;
  const counts = { skill: new Map(), certification: new Map() };
  for (const job of state.jobs) {
    for (const term of new Set([...(job.requiredSkills || []), ...(job.preferredSkills || [])].map(normalizeSavedSkill))) counts.skill.set(term, (counts.skill.get(term) || 0) + 1);
    for (const term of getJobCertifications(job)) counts.certification.set(term, (counts.certification.get(term) || 0) + 1);
  }
  dictionaryUsageJobs = state.jobs; dictionaryUsageCache = counts; return counts;
}

function renderSettingsOverview() {
  const overview = document.querySelector("#settingsOverview"); if (!overview) return;
  overview.replaceChildren();
  for (const [label, count] of [["保存求人", state.jobs.length], [state.jobs.some(job => job.archivePending) ? "原文確認済み" : "原文あり", state.jobs.filter(job => job.sourceDocument?.fullText).length], ["スキル", window.JobParserConfig.skillDictionary.length], ["資格", window.JobParserConfig.certificationDictionary.length]]) {
    const item = document.createElement("span"); const number = document.createElement("strong"); number.textContent = count.toLocaleString("ja-JP"); item.append(number, document.createTextNode(label)); overview.append(item);
  }
}

function setDictionaryDirty(dirty = true) {
  settingsUi.dirty = dirty;
  const status = document.querySelector("#dictionaryDirtyStatus"); status.textContent = dirty ? "未保存の変更があります" : "保存済み"; status.classList.toggle("is-dirty", dirty);
}

function filterDictionaryEditor() {
  const type = settingsUi.tab;
  if (type === "jobs") return;
  const editor = getDictionaryEditor(type); if (!editor) return;
  const query = document.querySelector("#dictionarySearch").value.trim().normalize("NFKC").toLowerCase();
  const category = document.querySelector("#dictionaryCategoryFilter").value;
  const usageFilter = document.querySelector("#dictionaryUsageFilter").value;
  const counts = type === "skill-category" ? new Map() : getDictionaryUsage()[type];
  const rows = [...editor.querySelectorAll("[data-dictionary-row]")].map(row => {
    const term = row.querySelector("[data-dictionary-field='term']")?.value || row.querySelector("[data-dictionary-field='category']")?.value || "";
    const canonical = type === "certification" ? normalizeCertification(term) : canonicalSkillTerm(term);
    const aliases = type === "skill" ? window.JobParserConfig.skillAliases?.[canonical] || [] : type === "certification" ? getCertificationVariants(canonical).filter(alias => alias !== canonical) : [];
    const count = counts.get(canonical) || 0;
    let badge = row.querySelector(".dictionary-usage");
    if (!badge && type !== "skill-category") { badge = document.createElement("span"); badge.className = "dictionary-usage"; row.insertBefore(badge, row.lastElementChild); }
    if (badge) badge.textContent = `${count}件で使用`;
    let aliasLabel = row.querySelector(".dictionary-aliases");
    if (!aliasLabel && type !== "skill-category") { aliasLabel = document.createElement("small"); aliasLabel.className = "dictionary-aliases"; row.firstElementChild.append(aliasLabel); }
    if (aliasLabel) { aliasLabel.textContent = aliases.length ? `別名: ${aliases.join(" / ")}` : ""; aliasLabel.hidden = !aliases.length; }
    const searchable = [term, ...aliases].join(" ").normalize("NFKC").toLowerCase();
    row.hidden = Boolean((query && !searchable.includes(query)) || (type === "skill" && category && row.querySelector("[data-dictionary-field='category']").value !== category) || (type !== "skill-category" && usageFilter === "used" && !count) || (type !== "skill-category" && usageFilter === "unused" && count));
    return { row, term, count };
  });
  if (type !== "skill-category") {
    const nameSort = document.querySelector("#dictionarySort").value === "name";
    rows.sort((a, b) => (nameSort ? 0 : b.count - a.count) || a.term.localeCompare(b.term, "ja")).forEach(item => editor.append(item.row));
    const countLabel = type === "skill" ? els.skillDictionaryCount : els.certificationDictionaryCount;
    countLabel.textContent = `${rows.filter(item => !item.row.hidden).length} / ${rows.length}件`;
  }
  let empty = editor.querySelector(".dictionary-filter-empty");
  if (!empty) { empty = document.createElement("p"); empty.className = "dictionary-filter-empty"; empty.textContent = "該当する項目がありません。検索や絞り込みを変更してください。"; editor.append(empty); }
  empty.hidden = rows.some(item => !item.row.hidden);
}

function normalizeDictionaryDraft() {
  for (const type of ["skill", "certification"]) renderDictionaryEditor(type, readDictionaryEditor(type));
  setDictionaryDirty(); renderDictionaryCounts(); filterDictionaryEditor();
  els.dictionaryStatus.hidden = false; els.dictionaryStatus.textContent = "表記の統一・重複の統合・汎用語の除外を行いました。「変更を保存」で反映します。";
}

function renderSkillCategoryEditor() {
  const editor = els.skillCategoryEditor;
  if (!editor) return;
  editor.innerHTML = "";
  const categories = getSkillCategoryEntries();
  categories.forEach((entry) => editor.appendChild(createSkillCategoryRow(entry)));
}

function createSkillCategoryRow(entry) {
  const row = document.createElement("div");
  row.className = "dictionary-row dictionary-category-row";
  row.dataset.dictionaryRow = "skill-category";

  const nameLabel = document.createElement("label");
  nameLabel.textContent = "カテゴリ";
  const name = document.createElement("input");
  name.dataset.dictionaryField = "category";
  name.type = "text";
  name.value = entry.category || "";
  nameLabel.appendChild(name);

  const colorLabel = document.createElement("label");
  colorLabel.textContent = "カラー";
  colorLabel.className = "dictionary-color-label";
  const color = document.createElement("input");
  color.dataset.dictionaryField = "color";
  color.type = "color";
  color.value = normalizeColor(entry.color) || getCategoryColor(entry.category) || "#25d6a2";
  colorLabel.appendChild(color);

  const deleteButton = document.createElement("button");
  deleteButton.className = "danger-button compact-button";
  deleteButton.dataset.deleteDictionaryRow = "skill-category";
  deleteButton.type = "button";
  deleteButton.textContent = "削除";

  row.append(nameLabel, colorLabel, deleteButton);
  return row;
}

function renderSettingsJobList() {
  if (!els.settingsJobList) return;
  if (settingsUi.tab !== "jobs") return;
  const companySelect = document.querySelector("#settingsJobCompany");
  const companyFilter = companySelect.value;
  companySelect.replaceChildren(new Option("すべての企業", ""));
  [...new Set(state.jobs.map(job => job.company))].sort(compareText).forEach(company => companySelect.add(new Option(company, company)));
  companySelect.value = companyFilter;
  const query = document.querySelector("#settingsJobSearch").value.trim().toLowerCase();
  const jobs = state.jobs.filter(job => (!companyFilter || job.company === companyFilter) && (!query || [job.title, job.company, ...(job.requiredSkills || []), ...(job.preferredSkills || [])].join(" ").toLowerCase().includes(query)));
  const pageCount = Math.max(1, Math.ceil(jobs.length / 25)); settingsUi.page = Math.max(1, Math.min(settingsUi.page, pageCount));
  document.querySelector("#settingsJobCount").textContent = `${jobs.length.toLocaleString("ja-JP")} / ${state.jobs.length.toLocaleString("ja-JP")}件`;
  document.querySelector("#settingsJobPage").textContent = `${settingsUi.page} / ${pageCount}`;
  document.querySelector("#settingsJobsPrevious").disabled = settingsUi.page === 1;
  document.querySelector("#settingsJobsNext").disabled = settingsUi.page === pageCount;
  els.settingsJobList.innerHTML = "";
  els.settingsJobList.classList.toggle("empty", jobs.length === 0);
  if (!jobs.length) {
    els.settingsJobList.textContent = "条件に合う求人がありません";
    return;
  }

  jobs.slice((settingsUi.page - 1) * 25, settingsUi.page * 25).forEach((job) => {
    const item = document.createElement("article");
    item.className = "settings-job-item";

    const body = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = job.title || "職種名未取得";
    const meta = document.createElement("p");
    meta.textContent = [
      job.company,
      getJobIncomeDisplay(job),
      job.location,
      formatJobRegisteredAt(job)
    ].filter(Boolean).join(" / ") || "詳細情報なし";
    body.append(title, meta);

    const button = document.createElement("button");
    button.className = "danger-button";
    button.type = "button";
    button.textContent = "削除";
    button.addEventListener("click", () => deleteJob(job));

    item.append(body, button);
    els.settingsJobList.appendChild(item);
  });
}

function formatJobRegisteredAt(job) {
  const value = job.crawledAt || job.createdAt || job.updatedAt;
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `登録日時: ${date.toLocaleString("ja-JP", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  })}`;
}

async function handleDictionarySave(event) {
  event.preventDefault();
  const saveButton = document.querySelector("#saveDictionaryButton"); if (saveButton.disabled) return;
  saveButton.disabled = true;
  const config = window.JobParserConfig;
  const before = { skillDictionary: config.skillDictionary, certificationDictionary: config.certificationDictionary, dictionaryMeta: config.dictionaryMeta, dictionaryCategories: config.dictionaryCategories };
  const skillCategoryEntries = readSkillCategoryEntries();
  const categoryColors = toCategoryColorMap(skillCategoryEntries);
  const skillEntries = readDictionaryEditor("skill", categoryColors);
  const certificationEntries = readDictionaryEditor("certification");
  const skillDictionary = skillEntries.map((entry) => entry.term);
  const certificationDictionary = certificationEntries.map((entry) => entry.term);
  window.JobParserConfig.skillDictionary = skillDictionary;
  window.JobParserConfig.certificationDictionary = certificationDictionary;
  window.JobParserConfig.dictionaryCategories = { skill: skillCategoryEntries };
  window.JobParserConfig.dictionaryMeta = buildDictionaryMeta([...skillEntries, ...certificationEntries]);
  renderDictionaryCounts();
  try {
    await saveDictionaryTerms(skillEntries, certificationEntries, skillCategoryEntries);
    els.dictionaryStatus.hidden = false;
    els.dictionaryStatus.textContent = state.supabase
      ? "辞書をDBに保存しました。解析とTOPのクラウド表示に反映されます。"
      : "辞書を保存しました。解析とTOPのクラウド表示に反映されます。";
    setDictionaryDirty(false); dictionaryUsageCache = null; renderDictionarySettings();
    render();
  } catch (error) {
    Object.assign(config, before);
    els.dictionaryStatus.hidden = false;
    els.dictionaryStatus.textContent = `辞書保存に失敗しました: ${error.message}`;
  } finally { saveButton.disabled = false; }
}

function handleDictionaryEditorClick(event) {
  const addType = event.target.closest("[data-add-dictionary-row]")?.dataset.addDictionaryRow;
  if (addType) {
    setDictionaryDirty();
    document.querySelector("#dictionarySearch").value = "";
    document.querySelector("#dictionaryCategoryFilter").value = "";
    document.querySelector("#dictionaryUsageFilter").value = "all";
    const editor = getDictionaryEditor(addType);
    const row = addType === "skill-category"
      ? createSkillCategoryRow({ category: "", color: "#25d6a2" })
      : createDictionaryRow({
          term: "",
          category: addType === "certification" ? "certification" : "general",
          color: getCategoryColor(addType === "certification" ? "certification" : "general")
        }, addType);
    editor?.prepend(row);
    row.querySelector("[data-dictionary-field='term'], [data-dictionary-field='category']")?.focus();
    return;
  }

  const deleteButton = event.target.closest("[data-delete-dictionary-row]");
  if (deleteButton) {
    setDictionaryDirty();
    const deletedType = deleteButton.dataset.deleteDictionaryRow;
    deleteButton.closest("[data-dictionary-row]")?.remove();
    if (deletedType === "skill-category") refreshSkillCategorySelects();
    renderDictionaryCounts();
    filterDictionaryEditor();
  }
}

function handleDictionaryEditorChange(event) {
  if (event.target.closest("[data-dictionary-row]")) { setDictionaryDirty(); filterDictionaryEditor(); }
  if (event.target.closest("[data-dictionary-row='skill-category'] [data-dictionary-field='category']")) refreshSkillCategorySelects();
  if (event.target.closest("[data-dictionary-field='term']")) renderDictionaryCounts();
}

function handleDictionaryEditorInput(event) {
  if (event.target.closest("[data-dictionary-row]")) setDictionaryDirty();
  if (event.target.closest("[data-dictionary-field='term']")) renderDictionaryCounts();
}

async function resetDictionarySettings() {
  if (!window.confirm("辞書を初期値に戻して保存しますか？現在の編集内容は置き換わります。")) return;
  const config = window.JobParserConfig;
  config.skillDictionary = [...(config.defaultSkillDictionary || [])];
  config.certificationDictionary = [...(config.defaultCertificationDictionary || [])];
  const skillEntries = normalizeDictionaryEntries(config.skillDictionary, "skill");
  const certificationEntries = normalizeDictionaryEntries(config.certificationDictionary, "certification");
  const categoryEntries = deriveSkillCategories(skillEntries);
  config.dictionaryCategories = { skill: categoryEntries };
  config.dictionaryMeta = buildDictionaryMeta([...skillEntries, ...certificationEntries]);
  localStorage.removeItem(DICTIONARY_STORAGE_KEY);
  try {
    await saveDictionaryTerms(skillEntries, certificationEntries, categoryEntries);
    renderDictionarySettings();
    setDictionaryDirty(false);
    els.dictionaryStatus.hidden = false;
    els.dictionaryStatus.textContent = state.supabase
      ? "辞書を初期値に戻してDBへ保存しました。"
      : "辞書を初期値に戻しました。";
    render();
  } catch (error) {
    els.dictionaryStatus.hidden = false;
    els.dictionaryStatus.textContent = `辞書の初期化に失敗しました: ${error.message}`;
  }
}

function parseDictionaryInput(value, type) {
  return normalizeDictionaryEntries(
    value
      .split(/\n/)
      .map((line) => {
        const [term, category, color] = line.split("|").map((item) => cleanText(item));
        return { term, category, color };
      }),
    type
  );
}

function readDictionaryEditor(type, categoryColors = new Map()) {
  const editor = getDictionaryEditor(type);
  if (!editor) return [];
  return normalizeDictionaryEntries([...editor.querySelectorAll("[data-dictionary-row]")]
    .map((row) => ({
      term: row.querySelector("[data-dictionary-field='term']")?.value || "",
      category: row.querySelector("[data-dictionary-field='category']")?.value || "",
      color: categoryColors.get(normalizeDictionaryKey(row.querySelector("[data-dictionary-field='category']")?.value || "")) || ""
    })), type);
}

function readSkillCategoryEntries() {
  if (!els.skillCategoryEditor) return [];
  return normalizeDictionaryCategories([...els.skillCategoryEditor.querySelectorAll("[data-dictionary-row='skill-category']")].map((row) => ({
    category: row.querySelector("[data-dictionary-field='category']")?.value || "",
    color: row.querySelector("[data-dictionary-field='color']")?.value || ""
  })));
}

function toCategoryColorMap(entries) {
  const map = new Map();
  normalizeDictionaryCategories(entries).forEach((entry) => {
    map.set(normalizeDictionaryKey(entry.category), entry.color);
  });
  return map;
}

function normalizeDictionaryCategories(entries = []) {
  const map = new Map();
  entries.forEach((entry) => {
    const category = cleanText(entry?.category);
    const color = normalizeColor(entry?.color);
    if (category && category !== "certification") {
      map.set(normalizeDictionaryKey(category), {
        category,
        color: color || getCategoryColor(category) || "#25d6a2"
      });
    }
  });
  return [...map.values()].sort((a, b) => a.category.localeCompare(b.category, "ja"));
}

function deriveSkillCategories(skillEntries) {
  return normalizeDictionaryCategories([
    ...getDefaultDictionaryCategories("skill"),
    ...normalizeDictionaryEntries(skillEntries, "skill")
      .map((entry) => ({
        category: entry.category,
        color: entry.color || getCategoryColor(entry.category)
      }))
  ]);
}

function applyCategoryColorsToDictionaryRows(rows, categoryEntries) {
  const categoryColors = toCategoryColorMap(categoryEntries);
  return rows.map((row) => ({
    ...row,
    color: row.type === "skill" || row.dictionary_type === "skill"
      ? categoryColors.get(normalizeDictionaryKey(row.category || "")) || row.color || getCategoryColor(row.category)
      : row.color
  }));
}

function getDictionaryEditor(type) {
  if (type === "skill") return els.skillDictionaryEditor;
  if (type === "skill-category") return els.skillCategoryEditor;
  return els.certificationDictionaryEditor;
}

function normalizeDictionaryEntries(entries, type) {
  const map = new Map();
  entries.forEach((entry) => {
    const normalized = typeof entry === "string"
      ? { term: cleanText(entry), category: "", color: "" }
      : {
          term: cleanText(entry?.term),
          category: cleanText(entry?.category),
          color: cleanText(entry?.color)
        };
    normalized.term = type === "skill" ? canonicalSkillTerm(normalized.term) : normalizeCertification(normalized.term);
    if (!normalized.term || /\uFFFD/.test(normalized.term) || (type === "skill" && (NOISE_SKILLS.has(normalized.term) || GENERIC_SKILL_TERMS.has(normalized.term) || isCertificationOnlySkill(normalized.term)))) return;
    if (!normalized.category) normalized.category = inferDictionaryCategory(normalized.term, type);
    if (!normalized.color) normalized.color = getCategoryColor(normalized.category);
    map.set(normalizeDictionaryKey(normalized.term), { ...normalized, type });
  });
  return [...map.values()];
}

function formatDictionaryInput(type) {
  const config = window.JobParserConfig || {};
  return (type === "skill" ? config.skillDictionary || [] : config.certificationDictionary || [])
    .map((term) => {
      const meta = config.dictionaryMeta?.[type]?.[normalizeDictionaryKey(term)] || {};
      return [term, meta.category, meta.color].filter(Boolean).join(" | ");
    })
    .join("\n");
}

function getDictionaryEntries(type) {
  const config = window.JobParserConfig || {};
  return normalizeDictionaryEntries(type === "skill" ? config.skillDictionary || [] : config.certificationDictionary || [], type)
    .map((entry) => {
      const meta = config.dictionaryMeta?.[type]?.[normalizeDictionaryKey(entry.term)] || {};
      return {
        ...entry,
        category: meta.category || entry.category,
        color: meta.color || entry.color
      };
    });
}

function getSkillCategoryEntries() {
  const config = window.JobParserConfig || {};
  const map = new Map();
  normalizeDictionaryCategories(config.dictionaryCategories?.skill || []).forEach((entry) => {
    map.set(normalizeDictionaryKey(entry.category), entry);
  });
  getDictionaryEntries("skill").forEach((entry) => {
    const category = entry.category || inferDictionaryCategory(entry.term, "skill");
    if (!category || category === "certification") return;
    const key = normalizeDictionaryKey(category);
    if (!map.has(key)) {
      map.set(key, {
        category,
        color: normalizeColor(entry.color) || getCategoryColor(category) || "#25d6a2"
      });
    }
  });
  Object.entries(getDefaultCategoryColors()).forEach(([category, color]) => {
    if (category === "certification") return;
    const key = normalizeDictionaryKey(category);
    if (!map.has(key)) map.set(key, { category, color });
  });
  return [...map.values()].sort((a, b) => a.category.localeCompare(b.category, "ja"));
}

function refreshSkillCategorySelects() {
  const categories = getCurrentSkillCategories();
  els.skillDictionaryEditor?.querySelectorAll("select[data-dictionary-field='category']").forEach((select) => {
    fillSkillCategorySelect(select, select.value);
  });
  return categories;
}

function fillSkillCategorySelect(select, selectedValue) {
  const categories = getCurrentSkillCategories();
  const current = cleanText(selectedValue);
  select.innerHTML = "";
  categories.forEach((category) => {
    const option = document.createElement("option");
    option.value = category;
    option.textContent = getCategoryDisplayName(category);
    select.appendChild(option);
  });
  if (current && !categories.includes(current)) {
    const option = document.createElement("option");
    option.value = current;
    option.textContent = current;
    select.appendChild(option);
  }
  select.value = current || categories[0] || "general";
}

function getCurrentSkillCategories() {
  const categories = new Set(getSkillCategoryEntries().map((entry) => entry.category));
  if (els.skillCategoryEditor) {
    [...els.skillCategoryEditor.querySelectorAll("[data-dictionary-field='category']")]
      .map((input) => cleanText(input.value))
      .filter(Boolean)
      .forEach((category) => categories.add(category));
  }
  return [...categories].sort((a, b) => a.localeCompare(b, "ja"));
}

function normalizeColor(value) {
  const color = cleanText(value);
  return /^#[0-9a-f]{6}$/i.test(color) ? color : "";
}

function normalizeDictionaryKey(term) {
  return normalizeSkill(term).toLowerCase();
}

function inferDictionaryCategory(term, type) {
  if (type === "certification") return "certification";
  return getWordCategoryClass(term, "skill").replace(/^word-/, "");
}

function getCategoryColor(category) {
  return getDefaultCategoryColors()[category] || "";
}

function getDefaultCategoryColors() {
  return {
    language: "#f89797",
    framework: "#fbbf7e",
    infra: "#7dd3fc",
    data: "#67e8f9",
    ai: "#c4b5fd",
    domain: "#93c5fd",
    process: "#a7f3d0",
    management: "#fde047",
    security: "#fca5a5",
    certification: "#d8b4fe",
    general: "#25d6a2"
  };
}

function getCategoryDisplayName(category) {
  return { language: "言語", framework: "フレームワーク", infra: "クラウド・インフラ", data: "データ", ai: "AI・機械学習", domain: "業務知識", process: "開発工程・手法", management: "プロジェクト・組織管理", security: "セキュリティ", certification: "資格", general: "その他" }[category] || category;
}

function getDefaultDictionaryCategories(type = "skill") {
  if (type !== "skill") return [];
  return Object.entries(getDefaultCategoryColors())
    .filter(([category]) => category !== "certification")
    .map(([category, color]) => ({ category, color }));
}

async function handleCrawl(event) {
  event.preventDefault();
  const button = els.crawlForm.querySelector("button[type=submit]");
  if (button.disabled) return;
  button.disabled = true;
  const url = els.crawlUrl.value.trim();
  const company = els.companyName.value.trim();
  const limit = Number.parseInt(els.crawlLimit.value, 10) || 10;

  setStatus("求人一覧ページを取得しています...");
  els.crawlPreview.innerHTML = "";

  try {
    const retrieved = await crawlJobs(url, company, limit);
    const jobs = retrieved.filter((job) => classifyJobDomain(job) !== "non-it" && !isSalesJob(job)).map(repairJobRequirements);
    const excluded = retrieved.length - jobs.length;
    if (!jobs.length) {
      setStatus(excluded ? `取得した${excluded}件はIT関連外または営業職のため取り込みませんでした。` : "求人情報を抽出できませんでした。ページ構造が変わっているか、取得先サイト側でアクセスが制限されている可能性があります。");
      return;
    }
    const summary = await saveJobs(jobs);
    renderJobList(els.crawlPreview, jobs);
    await refresh();
    setStatus(`${saveSummaryText(summary)}。${excluded ? `IT関連外・営業職の求人${excluded}件を除外しました。` : ""}TOPページに反映済みです。`);
  } catch (error) {
    setStatus(`取得に失敗しました: ${error.message}`);
  } finally {
    button.disabled = false;
  }
}

async function handleManualPreview(event) {
  event?.preventDefault();
  const text = els.manualText.value.trim();
  if (!text) {
    setInputStatus("求人票テキストを貼り付けてください。");
    return;
  }
  const job = parseManualJobText(text, els.manualCompanyName.value.trim());
  state.manualDraft = job;
  renderJobList(els.manualPreview, [job]);
  renderManualEditor(job);
  const duplicate = findDuplicateSkillProfileJob(job);
  setManualDuplicateWarning(duplicate);
  if (duplicate) {
    setInputStatus("解析しました。重複の可能性があります。保存前に内容を確認してください。");
    return;
  }
  setInputStatus("解析しました。必要に応じて編集してから保存してください。");
}

function findDuplicateSkillProfileJob(targetJob) {
  const normalized = normalizeClientJob(targetJob);
  return state.jobs.find((job) => sameJobIdentity(job, normalized) || jobContentKey(job) === jobContentKey(normalized)) || null;
}

function normalizeProfileList(values, normalizer) {
  return [...new Set(values.map(normalizer).filter(Boolean).map((value) => value.toLowerCase()))].sort();
}

async function saveManualDraft() {
  if (!state.manualDraft) {
    setInputStatus("先に求人票を解析してください。");
    return;
  }
  try {
    const job = readManualEditorJob();
    const duplicate = findDuplicateSkillProfileJob(job);
    setManualDuplicateWarning(duplicate);
    const summary = await saveJobs([job]);
    state.manualDraft = job;
    renderJobList(els.manualPreview, [job]);
    clearManualInput();
    setInputStatus(`${saveSummaryText(summary)}。次の求人票を入力できます。`);
    await refresh();
  } catch (error) {
    setInputStatus(`保存に失敗しました: ${error.message}`);
  }
}

async function crawlJobs(listUrl, company, limit) {
  if (!window.crawlJobsBrowser) {
    throw new Error("crawler.js が読み込まれていません。index.html と同じ階層に crawler.js を配置してください。");
  }
  return window.crawlJobsBrowser(listUrl, company, limit, setStatus);
}

function syncCompanySelect(select, input) {
  const isCustom = select.value === "custom";
  input.disabled = !isCustom;
  if (!isCustom) input.value = select.value;
  const companyField = input.closest?.("label");
  if (companyField) companyField.hidden = !isCustom;
  if (select === els.crawlCompanySelect) {
    const url = window.JobParserConfig?.companies?.[select.value]?.listUrl;
    els.crawlUrl.value = isCustom ? "" : url || "";
  }
  if (isCustom) input.focus();
}

function parseManualJobText(text, fallbackCompany, { forceCompany = false } = {}) {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  const detectedCompany = forceCompany && fallbackCompany ? canonicalCompanyName(fallbackCompany) : detectCompanyFromText(normalized, fallbackCompany);
  const parser = getCompanyParser(detectedCompany);
  const headings = parser.headings || {};
  const company = forceCompany && fallbackCompany ? canonicalCompanyName(fallbackCompany) : canonicalCompanyName(pickSection(normalized, headings.company, parser) || detectedCompany || fallbackCompany || "未設定");
  const title = pickManualTitle(normalized, parser);
  const description = pickSection(normalized, headings.description, parser) || "";
  const appealPoints = pickSection(normalized, headings.appealPoints, parser) || "";
  const referenceInfo = pickSection(normalized, headings.referenceInfo, parser) || "";
  let requiredSkillsRaw = pickSection(normalized, headings.requiredSkills, parser);
  let preferredSkillsRaw = pickSection(normalized, headings.preferredSkills, parser);
  const requiredLanguage = pickSection(normalized, headings.requiredLanguage, parser);
  let requiredCertifications = pickSection(normalized, headings.requiredCertifications, parser);
  const preferredLanguage = pickSection(normalized, headings.preferredLanguage, parser);
  let preferredCertifications = pickSection(normalized, headings.preferredCertifications, parser);
  if (company === "NEC") {
    const necQualifications = extractNecQualificationBlocks(normalized);
    requiredSkillsRaw = necQualifications.must || requiredSkillsRaw;
    preferredSkillsRaw = necQualifications.want || preferredSkillsRaw;
    requiredCertifications = necQualifications.must || requiredCertifications;
    preferredCertifications = necQualifications.want || preferredCertifications;
  }
  if (parser.qualificationMarkers) {
    const qualifications = extractMarkedQualificationBlocks(normalized, parser.qualificationMarkers);
    requiredSkillsRaw = qualifications.must || requiredSkillsRaw;
    preferredSkillsRaw = qualifications.want || preferredSkillsRaw;
    requiredCertifications = qualifications.must || requiredCertifications;
    preferredCertifications = qualifications.want || preferredCertifications;
  }
  const annualIncomeSource = pickSection(normalized, headings.income, parser)
    || findIncomeText(normalized)
    || "";
  const income = parseIncome(annualIncomeSource);
  const annualIncomeRaw = formatIncomeRaw(annualIncomeSource, income);
  let location = pickSection(normalized, headings.location, parser);
  location = cleanJobLocation(location);
  if (company === "トヨタ自動車株式会社") {
    location = extractLocationLines(location) || location;
  }
  const notes = referenceInfo || "";

  return {
    company,
    title,
    description,
    annualIncomeRaw,
    annualIncomeMin: income.min,
    annualIncomeMax: income.max,
    requiredSkills: extractSkillsFromText(requiredSkillsRaw, parser),
    preferredSkills: extractSkillsFromText([preferredSkillsRaw, preferredCertifications].filter(Boolean).join("\n"), parser),
    appealPoints,
    referenceInfo: buildRequirementReference(referenceInfo, [requiredSkillsRaw, requiredCertifications].filter(Boolean).join("\n"), [preferredSkillsRaw, preferredCertifications].filter(Boolean).join("\n")),
    requiredLanguage,
    requiredCertifications: extractCertificationsFromText(requiredCertifications).join(" / "),
    preferredLanguage,
    preferredCertifications: extractCertificationsFromText(preferredCertifications).join(" / "),
    location,
    notes,
    inputMethod: "manual",
    sourceUrl: `manual:${hashText(`${company}\n${title}\n${normalized.slice(0, 200)}`)}`,
    crawledAt: new Date().toISOString(),
    sourceDocument: { format: "manual", fullText: normalized, sourceUrl: "", fetchedAt: new Date().toISOString() }
  };
}

function extractNecQualificationBlocks(text) {
  const blocks = { must: [], want: [] };
  let current = "";
  let hasCurrentContent = false;
  const stopPattern = /^(待遇 \/ Salary & Benefits|勤務地 \/ Location|備考 \/ Notes|【求める人物像・ソフトスキル】|【採用形態・ランク】|【想定報酬】)$/;
  const rankPattern = /^(主任の場合|プロフェッショナル（課長相当）の場合)$/;

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (stopPattern.test(line)) break;
    if (line === "【MUST】") {
      current = "must";
      hasCurrentContent = false;
      continue;
    }
    if (line === "【WANT】") {
      current = "want";
      hasCurrentContent = false;
      continue;
    }
    if (rankPattern.test(line)) {
      if (hasCurrentContent) current = "";
      continue;
    }
    if (!current) continue;
    blocks[current].push(line);
    hasCurrentContent = true;
  }

  return {
    must: cleanText(blocks.must.join("\n")),
    want: cleanText(blocks.want.join("\n"))
  };
}

function extractMarkedQualificationBlocks(text, markers = {}) {
  const blocks = { must: [], want: [] };
  const mustMarkers = markers.must || ["MUST"];
  const wantMarkers = markers.want || ["WANT"];
  const stopMarkers = markers.stop || [];
  let current = "";

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (current && stopMarkers.some((marker) => isLabelLine(line, marker))) break;
    if (mustMarkers.some((marker) => line === marker || line.includes(marker))) {
      current = "must";
      continue;
    }
    if (wantMarkers.some((marker) => line === marker || line.includes(marker))) {
      current = "want";
      continue;
    }
    if (!current) continue;
    blocks[current].push(line);
  }

  return {
    must: cleanText(blocks.must.join("\n")),
    want: cleanText(blocks.want.join("\n"))
  };
}

function extractLocationLines(raw) {
  const matches = String(raw || "").match(/[^\s/、,]*(?:都|道|府|県)(?:（[^）]+）|\([^)]+\)|[^\s/、,]*)?/g) || [];
  return [...new Set(matches.map(cleanText).filter(Boolean))].join(" / ");
}

function renderManualEditor(job) {
  els.manualEditor.hidden = false;
  els.manualEditor.innerHTML = `
    <div class="panel-head editor-head">
      <h2>保存前編集</h2>
      <div class="manual-save-actions">
        <button class="primary-button" id="manualSaveButton" type="button">この内容で保存</button>
        <div id="manualDuplicateWarning" class="duplicate-warning" hidden></div>
      </div>
    </div>
    <div class="editor-grid">
      <label>企業名<input data-field="company" type="text"></label>
      <label>求人タイトル<input data-field="title" type="text"></label>
      <label>年収<input data-field="annualIncomeRaw" type="text"></label>
      <label>勤務地<input data-field="location" type="text"></label>
    </div>
    <label>職務内容<textarea data-field="description" rows="5"></textarea></label>
    <label>必須スキル<textarea data-field="requiredSkills" rows="4"></textarea></label>
    <label>歓迎スキル<textarea data-field="preferredSkills" rows="4"></textarea></label>
    <label>必要資格<textarea data-field="requiredCertifications" rows="3"></textarea></label>
    <label>歓迎資格<textarea data-field="preferredCertifications" rows="3"></textarea></label>
    <label>アピールポイント<textarea data-field="appealPoints" rows="5"></textarea></label>
    <label>補足<textarea data-field="notes" rows="5"></textarea></label>
  `;
  setEditorValue("company", job.company);
  setEditorValue("title", job.title);
  setEditorValue("annualIncomeRaw", job.annualIncomeRaw);
  setEditorValue("location", job.location);
  setEditorValue("description", job.description);
  setEditorValue("requiredSkills", (job.requiredSkills || []).join("\n"));
  setEditorValue("preferredSkills", (job.preferredSkills || []).join("\n"));
  setEditorValue("requiredCertifications", job.requiredCertifications);
  setEditorValue("preferredCertifications", job.preferredCertifications);
  setEditorValue("appealPoints", job.appealPoints);
  setEditorValue("notes", job.notes);
  els.manualEditor.querySelector("#manualSaveButton").addEventListener("click", saveManualDraft);
  els.manualEditor.addEventListener("input", updateManualDuplicateWarningFromEditor);
}

function updateManualDuplicateWarningFromEditor() {
  if (!state.manualDraft || els.manualEditor.hidden) return;
  const job = readManualEditorJob();
  setManualDuplicateWarning(findDuplicateSkillProfileJob(job));
}

function setManualDuplicateWarning(duplicate) {
  const warning = els.manualEditor.querySelector("#manualDuplicateWarning");
  if (!warning) return;
  warning.hidden = !duplicate;
  warning.textContent = duplicate
    ? `重複の可能性: ${duplicate.company || "企業名未設定"} / ${duplicate.title || "職種名未取得"}`
    : "";
}

function setEditorValue(field, value) {
  const input = els.manualEditor.querySelector(`[data-field="${field}"]`);
  if (input) input.value = value || "";
}

function readManualEditorJob() {
  const get = (field) => els.manualEditor.querySelector(`[data-field="${field}"]`)?.value.trim() || "";
  const parser = getCompanyParser(get("company") || state.manualDraft?.company);
  const annualIncomeSource = get("annualIncomeRaw");
  const income = parseIncome(annualIncomeSource);
  const annualIncomeRaw = formatIncomeRaw(annualIncomeSource, income);
  const job = {
    ...state.manualDraft,
    company: canonicalCompanyName(get("company") || "未設定"),
    title: get("title"),
    description: get("description"),
    annualIncomeRaw,
    annualIncomeMin: income.min,
    annualIncomeMax: income.max,
    location: get("location"),
    requiredSkills: splitEditorList(get("requiredSkills"), parser),
    preferredSkills: splitEditorList(get("preferredSkills"), parser),
    requiredCertifications: get("requiredCertifications"),
    preferredCertifications: get("preferredCertifications"),
    appealPoints: get("appealPoints"),
    notes: get("notes"),
    inputMethod: "manual"
  };
  job.sourceUrl = `manual:${hashText(`${job.company}\n${job.title}\n${job.description.slice(0, 120)}`)}`;
  return job;
}

function clearManualInput() {
  els.manualText.value = "";
  els.manualPreview.innerHTML = "解析した求人がここに表示されます";
  els.manualPreview.classList.add("empty");
  els.manualEditor.hidden = true;
  els.manualEditor.innerHTML = "";
  state.manualDraft = null;
}

function splitEditorList(value, parser = getCompanyParser()) {
  const ignorePattern = new RegExp(parser.ignoreSkillPatterns?.join("|") || "$^");
  return [...new Set(value.split(/\n|,|、/).map(normalizeSavedSkill).filter((skill) => isSavedSkillValid(skill, ignorePattern)))];
}

function getCompanyParser(company) {
  const config = window.JobParserConfig || {};
  const canonical = canonicalCompanyName(company);
  return config.companies?.[canonical] || config.companies?.[company] || config.companies?.[config.defaultCompany] || {
    headings: {},
    sectionHeadings: [],
    ignoreSkillPatterns: []
  };
}

function detectCompanyFromText(text, fallbackCompany) {
  if (/株式会社NTTデータグループ|NTTデータグループ|株式会社NTTデータ|NTTデータ株式会社|NTT\s*データ|NTT\s*DATA(?:\s*GROUP)?/i.test(text)) return canonicalCompanyName("株式会社NTTデータ");
  if (/日本アイ・ビー・エム株式会社|日本IBM|日本アイ・ビー・エムデジタルサービス|IJDS|IBM\s*Japan|IBM\s*Japan\s*Digital\s*Services|(?:^|[^A-Za-z0-9_])IBM(?:$|[^A-Za-z0-9_])/i.test(text)) return canonicalCompanyName("日本アイ・ビー・エム株式会社");
  if (/トヨタ自動車株式会社|トヨタ自動車|TOYOTA\s*MOTOR|Toyota\s*Motor/i.test(text)) return canonicalCompanyName("トヨタ自動車株式会社");
  if (/富士通株式会社|富士通\s*Japan\s*株式会社|Fujitsu\s*Japan|Fujitsu/i.test(text)) return canonicalCompanyName("富士通株式会社");
  if (/日本電気株式会社|(?:^|[^A-Za-z0-9_])NEC(?:-G)?(?:$|[^A-Za-z0-9_])|医療DX|厚生労働省/.test(text)) {
    return canonicalCompanyName("NEC");
  }
  if (/アクセンチュア|(?:^|[^A-Za-z0-9_])Accenture(?:$|[^A-Za-z0-9_])/i.test(text)) {
    return canonicalCompanyName("アクセンチュア株式会社");
  }
  if (/野村総合研究所|(?:^|[^A-Za-z0-9_])NRI(?:$|[^A-Za-z0-9_])/.test(text)) {
    return canonicalCompanyName("株式会社野村総合研究所");
  }
  if (/EC本部|トヨタ自動車|トヨタグループ|Teamcenter|TargetLink/.test(text)) {
    return canonicalCompanyName("株式会社トヨタシステムズ");
  }
  return canonicalCompanyName(fallbackCompany || "");
}

function canonicalCompanyName(name) {
  const raw = cleanCompanyName(name);
  if (!raw) return "";
  const companies = window.JobParserConfig?.companies || {};
  const normalizedRaw = normalizeCompanyKey(raw);
  for (const [canonical, parser] of Object.entries(companies)) {
    const names = [canonical, ...(parser.aliases || [])];
    if (names.some((candidate) => normalizeCompanyKey(candidate) === normalizedRaw)) {
      return canonical;
    }
  }
  return formatUnknownCompanyName(raw);
}

function isFujitsuParserCompany(name) {
  const key = normalizeCompanyKey(name);
  return key === "富士通"
    || key === "富士通japan"
    || key === "fujitsu"
    || key === "fujitsujapan"
    || key === "fujitsulimited";
}

function cleanCompanyName(name) {
  return String(name || "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .replace(/\s*(株式会社|有限会社)\s*/g, "$1")
    .trim();
}

function normalizeCompanyKey(name) {
  return cleanCompanyName(name)
    .toLowerCase()
    .replace(/[\s・._-]+/g, "")
    .replace(/^株式会社/, "")
    .replace(/株式会社$/, "");
}

function formatUnknownCompanyName(name) {
  const cleaned = cleanCompanyName(name);
  if (!/(株式会社|有限会社)/.test(cleaned)) return cleaned;
  return cleaned
    .replace(/\s+/g, "")
    .replace(/japan/i, "Japan");
}

function pickManualTitle(text, parser) {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const pattern = getTitlePattern(parser);
  const matches = lines.filter((line) => pattern.test(line));
  const matchIndex = Number.isInteger(parser.titleMatchIndex) ? parser.titleMatchIndex : 0;
  const titleLine = matches[matchIndex] || matches[0] || lines[0] || "";
  return titleLine.replace(/<\d+>\s*$/, "").trim();
}

function getTitlePattern(parser) {
  if (parser.titlePattern instanceof RegExp) return parser.titlePattern;
  if (typeof parser.titlePattern === "string" && parser.titlePattern) {
    return new RegExp(parser.titlePattern);
  }
  return /^【.+?】/;
}

function pickSection(text, labels = [], parser = getCompanyParser()) {
  const lines = text.split("\n");
  const headings = parser.sectionHeadings || [];
  const start = lines.findIndex((line) => labels.some((label) => {
    if (!label.includes("勤務地")) return isLabelLine(line, label);
    const trimmed = line.trim();
    return trimmed === label || [" ", "\t", ":", "："].some(separator => trimmed.startsWith(label + separator));
  }));
  if (start < 0) return "";
  const values = [];
  const inlineValue = getInlineLabelValue(lines[start], labels);
  if (inlineValue && !/^【[^】]+】$/.test(inlineValue)) values.push(inlineValue);
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (line && headings.some((heading) => line === heading || line.includes(heading))) break;
    values.push(lines[i]);
  }
  return cleanText(values.join("\n"));
}

function isLabelLine(line, label) {
  const trimmed = line.trim();
  return trimmed === label || trimmed.startsWith(`${label}\t`) || trimmed.startsWith(`${label} `) || trimmed.includes(label);
}

function getInlineLabelValue(line, labels = []) {
  const trimmed = line.trim();
  const label = labels.find((item) => isLabelLine(trimmed, item));
  if (!label) return "";
  const index = trimmed.indexOf(label);
  if (index < 0) return "";
  return trimmed
    .slice(index + label.length)
    .replace(/^[\s\t:：]+/, "")
    .trim();
}

function findIncomeText(text) {
  const match = text.match(/(?:年収|給与|想定年収|待遇).{0,80}?(\d{3,4}).{0,20}?万円?(?:.{0,20}?(\d{3,4}).{0,20}?万円?)?/);
  return match ? match[0] : "";
}

function parseIncome(raw) {
  // モデル年収例のようにクラス・役職別に複数のレンジが並ぶ表記は、生テキストを
  // 年収として扱わず、最も高いレンジ（下限が最大のレンジ）をその求人の年収とする。
  const model = parseModelIncome(raw);
  if (model) return model;
  const target = pickIncomeTarget(raw);
  const yenValues = (target.match(/\d[\d,]{4,}/g) || [])
    .map((value) => Number(value.replace(/,/g, "")))
    .filter((value) => value >= 10000)
    .map((value) => Math.round(value / 10000));
  const values = yenValues.length
    ? yenValues
    : (target.match(/\d{3,4}/g) || []).map(Number);
  return {
    min: values.length ? Math.min(...values) : null,
    max: values.length ? Math.max(...values) : null
  };
}

function parseModelIncome(raw) {
  const text = String(raw || "");
  const ranges = [];
  const pattern = /(\d{3,4})\s*万(?:円)?\s*[〜~～\-–]\s*(?:(\d{3,4})\s*万(?:円)?)?/g;
  for (const match of text.matchAll(pattern)) {
    const min = Number(match[1]);
    // 上限が開いているレンジ（「850万円～」）は下限と同値として扱う
    const max = match[2] ? Number(match[2]) : min;
    if (Number.isFinite(min) && Number.isFinite(max)) ranges.push({ min, max });
  }
  // レンジが1つだけなら通常のパースに任せる
  if (ranges.length < 2) return null;
  // 最も高いレンジ = 下限が最大のもの（同点なら上限が大きいほう）
  ranges.sort((a, b) => (b.min - a.min) || (b.max - a.max));
  return ranges[0];
}

function pickIncomeTarget(raw) {
  const lines = String(raw || "").split(/\n|。|■/).map((line) => line.trim()).filter(Boolean);
  const line = lines.find((item) => /年収|想定年収/.test(item)) || raw || "";
  const match = String(line).match(/(?:想定年収|年収)[\s\S]*/);
  const target = match ? match[0] : String(line);
  return target.split(/(?:月給|基本給|賃金形態|残業手当|通勤手当|退職金|社会保険|所定労働時間)/)[0].trim();
}

function formatIncomeRaw(raw, income) {
  if (!Number.isFinite(income.min) && !Number.isFinite(income.max)) return cleanText(raw);
  if (Number.isFinite(income.min) && Number.isFinite(income.max) && income.min !== income.max) {
    return `${income.min}-${income.max}万円`;
  }
  const value = Number.isFinite(income.min) ? income.min : income.max;
  return `${value}万円`;
}

function extractSkillsFromText(raw, parser = getCompanyParser()) {
  if (!raw) return [];
  raw = String(raw).normalize("NFKC").replace(/C♯/g, "C#");
  const certificateNames = new Set(extractCertificationsFromText(raw));
  const known = [...new Set((window.JobParserConfig?.skillDictionary || []).map(canonicalSkillTerm))];
  for (const name of certificateNames) for (const variant of getCertificationVariants(name)) raw = raw.replace(termPattern(variant, "gi"), " ");
  const ignorePattern = new RegExp(parser.ignoreSkillPatterns?.join("|") || "$^");
  const matches = [];
  for (const skill of known) {
    if (NOISE_SKILLS.has(skill) || GENERIC_SKILL_TERMS.has(skill) || isCertificationOnlySkill(skill)) continue;
    for (const variant of [skill, ...(window.JobParserConfig?.skillAliases?.[skill] || [])]) {
      for (const match of raw.matchAll(termPattern(variant, "gi"))) matches.push({ skill, start: match.index, end: match.index + match[0].length });
    }
  }
  const found = matches.filter(match => !matches.some(other => other.skill !== match.skill && other.start <= match.start && other.end >= match.end && other.end - other.start > match.end - match.start)).map(match => match.skill);
  const bulletItems = raw
    .split(/\n|・|●|■|,|、|;/)
    .map((item) => cleanText(item).replace(/^[\-\u30fb\s]+/, ""))
    .flatMap(extractSkillPhrases)
    .filter((item) => isSkillLikeText(item, ignorePattern));
  return filterSkillsByDictionary([...found, ...bulletItems]).filter((skill) => !NOISE_SKILLS.has(skill) && !isCertificationOnlySkill(skill) && !certificateNames.has(skill));
}

function isCertificationOnlySkill(skill) {
  if (["データベース", "ネットワーク"].includes(normalizeSkill(skill))) return false;
  const name = normalizeCertification(skill);
  const dictionary = window.JobParserConfig?.certificationDictionary;
  if (certificationSource !== dictionary || !certificationIndex) { certificationSource = dictionary; certificationIndex = new Set((dictionary || []).map(normalizeCertification)); }
  if (!/^(ITIL|システムアーキテクト|プロジェクトマネージャ)$/.test(name) && certificationIndex.has(name)) return true;
  return /^(PMP|CPIM|CSCP|CLTD|ITパスポート|基本情報技術者|応用情報技術者|データベーススペシャリスト|TOEIC\d*点以上|Azure認定)$/i.test(skill);
}

function extractSkillPhrases(item) {
  const cleaned = cleanText(item);
  if (!cleaned) return [];
  const phrases = [cleaned];
  const patterns = [
    /^(.+?)としての/,
    /^(.+?)を活用した/,
    /^(.+?)を扱った/,
    /^(.+?)の分析/,
    /^(.+?)の解析/,
    /^(.+?)に.*従事/
  ];
  patterns.forEach((pattern) => {
    const match = cleaned.match(pattern);
    if (match?.[1]) phrases.push(match[1]);
  });
  return phrases.map((phrase) => phrase.replace(/^(以下のいずれかの)?/, "").trim()).filter(Boolean);
}

function isSkillLikeText(item, ignorePattern) {
  if (!item || item.length < 2 || item.length > 24) return false;
  if (isExcludedSkillText(item)) return false;
  if (ignorePattern.test(item)) return false;
  if (/[のにをはがでへもとや]/.test(item)) return false;
  if (/[（）()]/.test(item)) return false;
  if (/[。！？!?]/.test(item)) return false;
  if (/(方|こと|もの|ため|場合|いずれか|下記|要件|満たす|お持ち|興味|ある|できる|したい|いただく|いただき|ください|経験がある|経験をお持ち|活用したこと|業界|会社|領域向け)$/.test(item)) return false;
  if (/(に関する|について|として|もしくは|または|および|ならびに|かつ|等において|どこかの|若手の方|経験あり|経験があり|経験を有する|担当経験|開発経験を|知見もしくは|業務知見もしくは)/.test(item)) return false;
  if (/(をお持ち|を活用|を担当|を推進|を支援|を行|を実施|を経験|を目指|に興味|に精通|に参画|に従事|に携わ|における|に向け|に至る|から|まで|より)/.test(item)) return false;
  if (/(下記|以下|上記|例|目安|歓迎|必須|応募|募集|求める|対象|職務|業務|待遇|勤務地|語学|資格|経験|知識|スキル).{4,}/.test(item)) return false;
  if (item.length > 14 && !/[A-Za-z0-9]/.test(item)) return false;
  return true;
}

function isExcludedSkillText(item) {
  const normalized = canonicalSkillTerm(item);
  if (!normalized) return true;
  return /\uFFFD/.test(normalized) || NOISE_SKILLS.has(normalized) || GENERIC_SKILL_TERMS.has(normalized) || isCertificationOnlySkill(normalized) || EXCLUDED_SKILL_PATTERNS.some((pattern) => pattern.test(normalized));
}

function extractCertificationsFromText(raw) {
  if (!raw) return [];
  raw = String(raw).normalize("NFKC").replace(/応用情報処理技術者/g, "応用情報技術者").replace(/基本情報処理技術者/g, "基本情報技術者");
  const dictionary = window.JobParserConfig?.certificationDictionary || [];
  const found = dictionary
    .filter((name) => !NON_CERTIFICATION_PRODUCTS.has(name.toLowerCase()))
    .filter((name) => {
      const matches = getCertificationVariants(normalizeCertification(name)).flatMap(variant => [...raw.matchAll(termPattern(variant, "gi"))]);
      return matches.some((match) => {
        if (!/^(プロジェクトマネージャ|システムアーキテクト|データベーススペシャリスト|ITIL)$/.test(name)) return true;
        const tail = raw.slice(match.index + match[0].length);
        if (/^(として|経験|の経験|ーとして)/.test(tail)) return false;
        if (raw.length < 160 && raw.split(/\s*\/\s*|\n/).includes(name)) return true;
        const before = raw.slice(Math.max(0, match.index - 35), match.index).split(/[。\n]/).pop();
        const after = tail.slice(0, 35).split(/[。\n]/)[0];
        return /資格|試験|情報処理技術者|認定|保有|取得|合格/.test(before + match[0] + after);
      });
    })
    .map(normalizeCertification)
    .filter(Boolean);
  for (const match of raw.matchAll(/TOEIC(?:\s*L&R)?(?:\s*(?:スコア|score))?\s*[:：]?\s*(\d{3})\s*(?:点)?\s*(以上|or higher)?/gi)) found.push(`TOEIC ${match[1]}点${match[2] ? "以上" : ""}`);
  return [...new Set(found)].filter((name, index, all) => !all.some((longer) => longer !== name && longer.toLowerCase().includes(name.toLowerCase())));
}

function normalizeCertification(certification) {
  const normalized = normalizeSkill(certification);
  if (!normalized) return "";
  const key = normalized.toLowerCase();
  if (EXCLUDED_CERTIFICATIONS.has(key)) return "";
  return CERTIFICATION_ALIASES[key] || normalized;
}

function hashText(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  }
  return Math.abs(hash).toString(36);
}

function normalizeSkill(skill) {
  return cleanText(String(skill || "").normalize("NFKC")).replace(/経験$/, "").replace(/スキル$/, "").trim();
}

function canonicalSkillTerm(value) {
  const term = normalizeSkill(value).replace(/C♯/g, "C#");
  const key = term.toLowerCase();
  const aliases = window.JobParserConfig?.skillAliases;
  if (skillAliasSource !== aliases || !skillAliasIndex) {
    skillAliasSource = aliases; skillAliasIndex = new Map();
    for (const [canonical, variants] of Object.entries(aliases || {})) for (const alias of [canonical, ...variants]) skillAliasIndex.set(normalizeSkill(alias).toLowerCase(), canonical);
  }
  return skillAliasIndex.get(key) || term;
}

function termPattern(term, flags = "i") {
  const literal = escapeRegExp(String(term).normalize("NFKC"));
  return new RegExp(/^[A-Za-z0-9]/.test(term) ? `(?<![A-Za-z0-9])${literal}(?![A-Za-z0-9+#])` : literal, flags);
}

function getCertificationVariants(name) {
  return [...new Set([name, ...Object.entries(CERTIFICATION_ALIASES).filter(([alias, canonical]) => canonical === name && !["データベース", "ネットワーク"].includes(alias)).map(([alias]) => alias)])];
}

function normalizeSavedSkill(skill) {
  const normalized = canonicalSkillTerm(skill);
  if (!normalized) return "";
  const dictionary = window.JobParserConfig?.skillDictionary || [];
  if (canonicalSkillSource !== dictionary || !canonicalSkillIndex) { canonicalSkillSource = dictionary; canonicalSkillIndex = new Map(dictionary.map(term => { const canonical = canonicalSkillTerm(term); return [canonical.toLowerCase(), canonical]; })); }
  return canonicalSkillIndex.get(normalized.toLowerCase()) || normalized;
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function setStatus(message) {
  els.crawlStatus.textContent = message;
}

function setInputStatus(message) {
  els.manualStatus.textContent = message;
}

function setSettingsJobStatus(message) {
  els.settingsJobStatus.hidden = false;
  els.settingsJobStatus.textContent = message;
}
