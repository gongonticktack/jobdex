"use strict";

/*
 * 統計ページ（stats.html）専用スクリプト。
 * 求人を Supabase から全件取得し、職種カテゴリ・スキル・資格の
 * 件数ランキングをブラウザ側で集計して SVG で描く。
 * 推移グラフは job_lifecycle_events（追加・終了の履歴）から組み立てる
 * 「各月末時点の掲載中」の値をもとに、職種・スキル・資格とも構成比を
 * 100%積み上げで表示する（件数は総数の増加に引っ張られるため）。
 * 職種は1求人=1カテゴリなので分母は掲載中総数。スキル・資格は1求人が
 * 複数項目を持つため、分母はその月の項目出現総数とし、上位10項目＋その他で
 * 100%になるよう積み上げる。
 * 集計ロジック（StatsLogic）は DOM に依存しないので Node でも検証できる。
 * 棒グラフの行と推移グラフの凡例はクリックでき、その項目の条件を
 * クエリパラメータで渡して求人一覧（index.html）へ移動する。
 */

const StatsLogic = (() => {
  // 職種カテゴリの丸めルール。タイトルに含まれるキーワードで判定し、
  // 上から順に最初に一致したカテゴリへ振り分ける（どれにも当たらなければ「その他」）。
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
  const OTHER_CATEGORY = "その他";
  const compiledRules = JOB_CATEGORY_RULES.map((rule) => ({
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

  function categorizeTitle(title) {
    const text = String(title || "").normalize("NFKC");
    for (const rule of compiledRules) {
      if (rule.regexes.some((regex) => regex.test(text))) return rule.name;
    }
    return OTHER_CATEGORY;
  }

  // app.js の normalizeSkill と同じ整形（NFKC化・空白圧縮・末尾の「経験」「スキル」を除去）。
  function normalizeSkillName(skill) {
    return String(skill || "").normalize("NFKC").replace(/\s+/g, " ").trim()
      .replace(/経験$/, "").replace(/スキル$/, "").trim();
  }

  // company-parsers.js の skillAliases を使って表記ゆれを代表表記へ寄せる（app.js の canonicalSkillTerm 相当）。
  function buildSkillCanonicalizer(aliases) {
    const index = new Map();
    for (const [canonical, variants] of Object.entries(aliases || {})) {
      for (const alias of [canonical, ...(variants || [])]) {
        index.set(normalizeSkillName(alias).toLowerCase(), canonical);
      }
    }
    return (skill) => {
      const term = normalizeSkillName(skill).replace(/C♯/g, "C#");
      if (!term) return "";
      return index.get(term.toLowerCase()) || term;
    };
  }

  // required_skills は JSON 配列（文字列で入っている行もあるため両対応）。
  function parseSkillList(value) {
    if (Array.isArray(value)) return value.map((item) => String(item ?? "")).filter(Boolean);
    if (typeof value === "string") {
      const text = value.trim();
      if (!text) return [];
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) return parsed.map((item) => String(item ?? "")).filter(Boolean);
      } catch { /* JSON でなければ区切り文字で分割する */ }
      return text.split(/[,、/・\n]/).map((item) => item.trim()).filter(Boolean);
    }
    return [];
  }

  // app.js の CERTIFICATION_ALIASES と同じ代表表記への寄せ。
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

  function normalizeCertificationName(certification) {
    const normalized = normalizeSkillName(certification);
    if (!normalized) return "";
    const key = normalized.toLowerCase();
    if (EXCLUDED_CERTIFICATIONS.has(key)) return "";
    return CERTIFICATION_ALIASES[key] || normalized;
  }

  // 資格文字列（"PMP / ITIL" 形式）を分割・正規化し、求人単位で重複と包含関係を除く。
  function splitCertifications(value) {
    if (Array.isArray(value)) return [...new Set(value.flatMap((item) => splitCertifications(item)))];
    const text = String(value || "").normalize("NFKC")
      .replace(/応用情報処理技術者/g, "応用情報技術者")
      .replace(/基本情報処理技術者/g, "基本情報技術者");
    if (!text.trim()) return [];
    const parts = text.split(/\s*\/\s*|、|・|，|,|\n/).map((part) => part.trim()).filter(Boolean);
    const normalized = [...new Set(parts.map(normalizeCertificationName).filter(Boolean))];
    return normalized.filter((name, _index, all) =>
      !all.some((other) => other !== name && other.toLowerCase().includes(name.toLowerCase())));
  }

  function jobCertifications(job) {
    return [...new Set([
      ...splitCertifications(job.required_certifications),
      ...splitCertifications(job.preferred_certifications)
    ])];
  }

  function monthKeyOf(isoDate) {
    const key = String(isoDate || "").slice(0, 7);
    return /^\d{4}-\d{2}$/.test(key) ? key : "";
  }

  // データの実期間に合わせて、最小月から最大月までの連続した月リストを作る。
  function buildMonthRange(jobs) {
    const keys = jobs.map((job) => monthKeyOf(job.created_at)).filter(Boolean);
    return monthRangeFromKeys(keys);
  }

  function monthRangeFromKeys(keys) {
    if (!keys.length) return [];
    const min = keys.reduce((a, b) => (a < b ? a : b));
    const max = keys.reduce((a, b) => (a > b ? a : b));
    const months = [];
    let [year, month] = min.split("-").map(Number);
    const [endYear, endMonth] = max.split("-").map(Number);
    while (year < endYear || (year === endYear && month <= endMonth)) {
      months.push(`${year}-${String(month).padStart(2, "0")}`);
      month += 1;
      if (month > 12) { month = 1; year += 1; }
    }
    return months;
  }

  function sortRanking(map) {
    return [...map.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ja"));
  }

  // 項目ごとの「全期間ランキング」と「月別推移（上位 topN）」を作る共通処理。
  // itemsOf(job) は求人1件が持つ項目名の配列（重複なし）を返す。
  function buildDimension(jobs, months, itemsOf, topN) {
    const counts = new Map();
    const perMonth = new Map();
    const monthIndex = new Map(months.map((month, index) => [month, index]));
    for (const job of jobs) {
      const items = itemsOf(job);
      const idx = monthIndex.get(monthKeyOf(job.created_at));
      for (const item of items) {
        counts.set(item, (counts.get(item) || 0) + 1);
        if (idx !== undefined) {
          if (!perMonth.has(item)) perMonth.set(item, new Array(months.length).fill(0));
          perMonth.get(item)[idx] += 1;
        }
      }
    }
    const ranking = sortRanking(counts);
    const series = ranking.slice(0, topN).map(({ name }) => ({
      name,
      values: perMonth.get(name) || new Array(months.length).fill(0)
    }));
    return { ranking, series };
  }

  // 履歴イベント（added/ended）から、上位項目の「各月末時点の掲載中総数（累積）」を作る。
  // itemsOf(event) はイベント1件が持つ項目名の配列（求人と同じ形のフィールドを使う）。
  function buildCumulativeSeries(events, months, itemsOf, topNames) {
    const monthIndex = new Map(months.map((month, index) => [month, index]));
    const deltas = new Map(topNames.map((name) => [name, new Array(months.length).fill(0)]));
    for (const event of events) {
      const idx = monthIndex.get(monthKeyOf(event.event_date));
      if (idx === undefined) continue;
      const sign = event.event_type === "ended" ? -1 : 1;
      for (const item of itemsOf(event)) {
        if (deltas.has(item)) deltas.get(item)[idx] += sign;
      }
    }
    return topNames.map((name) => {
      const delta = deltas.get(name);
      const values = [];
      let running = 0;
      for (let i = 0; i < months.length; i += 1) {
        running += delta[i];
        values.push(Math.max(0, running));
      }
      return { name, values };
    });
  }

  // 履歴イベント全体から「各月末時点の掲載中総数」の推移を作る（割合表示の分母）。
  function buildMonthlyTotals(events, months) {
    const monthIndex = new Map(months.map((month, index) => [month, index]));
    const delta = new Array(months.length).fill(0);
    for (const event of events) {
      const idx = monthIndex.get(monthKeyOf(event.event_date));
      if (idx === undefined) continue;
      delta[idx] += event.event_type === "ended" ? -1 : 1;
    }
    const totals = [];
    let running = 0;
    for (let i = 0; i < months.length; i += 1) {
      running += delta[i];
      totals.push(Math.max(0, running));
    }
    return totals;
  }

  function aggregateJobs(jobs, { skillAliases, events } = {}) {
    const canonicalSkill = buildSkillCanonicalizer(skillAliases);
    // app.js の compactSkillList と同じ整理：より具体的なスキルがある求人では汎用語を落とす。
    // 一覧側の絞り込み結果と件数を一致させるため、集計でも同じルールを適用する。
    const compactSkills = (skills) => skills.filter((skill) =>
      !(skill === "クラウド" && skills.some((name) => ["AWS", "Azure", "GCP", "OCI"].includes(name)))
      && !(skill === "AI" && skills.some((name) => ["機械学習", "生成AI"].includes(name))));
    const skillSetOf = (field) => (job) =>
      compactSkills([...new Set(parseSkillList(job[field]).map(canonicalSkill).filter(Boolean))]);
    const jobById = new Map(jobs.map((job) => [job.id, job]));
    // 履歴イベントは仕事内容を持たないため、現存する求人は job_id で本文を引いて判定する。
    const categoryOf = (job) => [categorizeJob(jobById.get(job.job_id) || job)];

    // 推移グラフの月軸は履歴イベントの期間（無ければ求人の登録日）で決める。
    const hasEvents = Array.isArray(events) && events.length > 0;
    const months = hasEvents
      ? monthRangeFromKeys([
          ...jobs.map((job) => monthKeyOf(job.created_at)),
          ...events.map((event) => monthKeyOf(event.event_date))
        ].filter(Boolean))
      : buildMonthRange(jobs);

    const categoryDimension = buildDimension(jobs, months, categoryOf, 5);
    // 「その他」は件数順にかかわらずランキング末尾に置く。
    categoryDimension.ranking.sort((a, b) =>
      (a.name === OTHER_CATEGORY ? 1 : 0) - (b.name === OTHER_CATEGORY ? 1 : 0) || b.count - a.count);

    const requiredSkills = buildDimension(jobs, months, skillSetOf("required_skills"), 5);
    const preferredSkills = buildDimension(jobs, months, skillSetOf("preferred_skills"), 5);
    const certifications = buildDimension(jobs, months, (job) => jobCertifications(job), 5);

    // 履歴がある場合、推移は「その月に登録された件数」ではなく
    // 「各月末時点で掲載中だった総数（追加−終了の累積）」に差し替える。
    if (hasEvents) {
      const topNames = (dimension) => dimension.series.map((s) => s.name);
      categoryDimension.series = buildCumulativeSeries(events, months, categoryOf, topNames(categoryDimension));
      requiredSkills.series = buildCumulativeSeries(events, months, skillSetOf("required_skills"), topNames(requiredSkills));
      preferredSkills.series = buildCumulativeSeries(events, months, skillSetOf("preferred_skills"), topNames(preferredSkills));
      certifications.series = buildCumulativeSeries(events, months, (job) => jobCertifications(job), topNames(certifications));
    }

    // 割合表示の分母（月ごと）と、職種の全カテゴリ系列（構成比の積み上げ表示用）。
    // 履歴がある月は「月末時点の掲載中総数」、無い場合は「その月の登録件数」を分母にする。
    // 職種は1求人=1カテゴリなので、全カテゴリの割合を積み上げると100%になる。
    let monthTotals;
    let categoryAllSeries;
    if (hasEvents) {
      monthTotals = buildMonthlyTotals(events, months);
      categoryAllSeries = buildCumulativeSeries(
        events, months, categoryOf, categoryDimension.ranking.map((entry) => entry.name));
    } else {
      const monthIndex = new Map(months.map((month, index) => [month, index]));
      monthTotals = new Array(months.length).fill(0);
      for (const job of jobs) {
        const idx = monthIndex.get(monthKeyOf(job.created_at));
        if (idx !== undefined) monthTotals[idx] += 1;
      }
      categoryAllSeries = buildDimension(jobs, months, categoryOf, categoryDimension.ranking.length).series;
    }
    categoryDimension.allSeries = categoryAllSeries;

    // スキル・資格も職種と同じ構成比表示にするため、全項目の系列を用意する
    // （順序はランキング順＝件数の多い順）。
    const allNames = (dimension) => dimension.ranking.map((entry) => entry.name);
    if (hasEvents) {
      requiredSkills.allSeries = buildCumulativeSeries(events, months, skillSetOf("required_skills"), allNames(requiredSkills));
      preferredSkills.allSeries = buildCumulativeSeries(events, months, skillSetOf("preferred_skills"), allNames(preferredSkills));
      certifications.allSeries = buildCumulativeSeries(events, months, (job) => jobCertifications(job), allNames(certifications));
    } else {
      requiredSkills.allSeries = buildDimension(jobs, months, skillSetOf("required_skills"), requiredSkills.ranking.length).series;
      preferredSkills.allSeries = buildDimension(jobs, months, skillSetOf("preferred_skills"), preferredSkills.ranking.length).series;
      certifications.allSeries = buildDimension(jobs, months, (job) => jobCertifications(job), certifications.ranking.length).series;
    }

    // 職種ごとの提示年収レンジ（下限・上限それぞれの中央値と、中央値平均）。
    // 年収は求人データの annual_income_min/max をそのまま集計する。
    const median = (values) => {
      if (!values.length) return null;
      const sorted = [...values].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
    };
    const incomeByCategory = new Map();
    for (const job of jobs) {
      const name = categorizeJob(job);
      if (!incomeByCategory.has(name)) incomeByCategory.set(name, { mins: [], maxs: [], mids: [] });
      const entry = incomeByCategory.get(name);
      const min = Number.isFinite(job.annual_income_min) ? job.annual_income_min : null;
      const max = Number.isFinite(job.annual_income_max) ? job.annual_income_max : null;
      if (min !== null) entry.mins.push(min);
      if (max !== null) entry.maxs.push(max);
      if (min !== null || max !== null) entry.mids.push(((min ?? max) + (max ?? min)) / 2);
    }
    for (const entry of categoryDimension.ranking) {
      const income = incomeByCategory.get(entry.name);
      entry.income = income && income.mids.length ? {
        count: income.mids.length,
        minMedian: median(income.mins),
        maxMedian: median(income.maxs),
        average: Math.round(income.mids.reduce((sum, v) => sum + v, 0) / income.mids.length)
      } : null;
    }

    const withCertification = jobs.filter((job) => jobCertifications(job).length > 0).length;
    const withRequiredCertification = jobs.filter((job) => splitCertifications(job.required_certifications).length > 0).length;

    return {
      total: jobs.length,
      months,
      monthTotals,
      categories: categoryDimension,
      skills: { required: requiredSkills, preferred: preferredSkills },
      certifications,
      certificationCoverage: {
        withCertification,
        withRequiredCertification,
        ratio: jobs.length ? withCertification / jobs.length : 0
      }
    };
  }

  return {
    JOB_CATEGORY_RULES,
    OTHER_CATEGORY,
    FDE_CATEGORY,
    isFdeJob,
    categorizeJob,
    categorizeTitle,
    normalizeSkillName,
    buildSkillCanonicalizer,
    parseSkillList,
    normalizeCertificationName,
    splitCertifications,
    jobCertifications,
    monthKeyOf,
    buildMonthRange,
    buildMonthlyTotals,
    aggregateJobs
  };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = StatsLogic;
}

/* ================= ブラウザ側（描画・取得） ================= */
if (typeof document !== "undefined") {
  // チャートの先頭色はカラーパレット（palette.js が CSS変数へ適用）に連動させる
  const rootStyle = getComputedStyle(document.documentElement);
  const themeColor = (name, fallback) => rootStyle.getPropertyValue(name).trim() || fallback;
  const SERIES_COLORS = [themeColor("--accent", "#25d6a2"), themeColor("--accent-blue", "#51a7ff"), themeColor("--warn", "#ffd18a"), "#ff8fa3", "#b79cff"];
  // 構成比の積み上げ表示はカテゴリ数が多いので、パレット色の後ろに識別しやすい色を足す。
  const STACK_COLORS = [...SERIES_COLORS,
    "#4ecdc4", "#f6bd60", "#84a98c", "#e07a5f", "#81b29a", "#f2cc8f", "#577590",
    "#90be6d", "#ef6f6c", "#277da1", "#9b5de5", "#00bbf9", "#c77dff", "#6a994e"];
  const BAR_COLORS = { category: SERIES_COLORS[0], skill: SERIES_COLORS[1], certification: SERIES_COLORS[2] };
  const state = { supabase: null, stats: null };

  const els = {
    status: document.querySelector("#statsStatus"),
    totalJobs: document.querySelector("#totalJobs"),
    period: document.querySelector("#statsPeriod"),
    certCoverage: document.querySelector("#certCoverageMetric"),
    skillKinds: document.querySelector("#skillKinds"),
    categoryBars: document.querySelector("#categoryBars"),
    categoryLines: document.querySelector("#categoryLines"),
    categoryNote: document.querySelector("#categoryNote"),
    categoryIncome: document.querySelector("#categoryIncome"),
    skillType: document.querySelector("#skillTypeSelect"),
    skillBars: document.querySelector("#skillBars"),
    skillLines: document.querySelector("#skillLines"),
    certSummary: document.querySelector("#certSummary"),
    certBars: document.querySelector("#certBars"),
    certLines: document.querySelector("#certLines")
  };

  document.addEventListener("DOMContentLoaded", () => {
    els.skillType.addEventListener("change", renderSkills);
    loadAndRender().catch(showError);
  });

  async function loadSupabaseConfig() {
    const response = await fetch("supabase-config.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`supabase-config.json を読み込めませんでした (HTTP ${response.status})`);
    const config = await response.json();
    const url = config?.supabase?.url;
    const key = config?.supabase?.key;
    if (!url || !key) throw new Error("supabase.url と supabase.key が必要です");
    return { url: url.replace(/\/$/, ""), key };
  }

  async function supabaseFetch(path, extraHeaders = {}) {
    const init = {
      headers: {
        apikey: state.supabase.key,
        authorization: `Bearer ${state.supabase.key}`,
        "content-type": "application/json",
        ...extraHeaders
      }
    };
    // Reads go through the Worker's /api/db proxy for edge caching; fall back
    // to a direct request when the proxy is not serving this page.
    let response = await fetch(`/api/db/${path}`, init);
    if (!response.ok && !(response.headers.get("content-type") || "").includes("json")) {
      response = await fetch(`${state.supabase.url}/rest/v1/${path}`, init);
    }
    const text = await response.text();
    const body = text ? JSON.parse(text) : null;
    if (!response.ok) {
      const detail = body?.message || body?.hint || response.statusText;
      throw new Error(`Supabase ${response.status}: ${detail} (${path})`);
    }
    return { body, headers: response.headers };
  }

  async function supabaseRequest(path) {
    const { body } = await supabaseFetch(path);
    return body;
  }

  // Fetches all pages of a query: the first page also returns the total count
  // (count=exact), then the remaining pages load in parallel batches.
  async function fetchAllPages(buildPath, pageSize, onProgress) {
    const first = await supabaseFetch(buildPath(pageSize, 0), { prefer: "count=exact" });
    const rows = [...(Array.isArray(first.body) ? first.body : [])];
    if (onProgress) onProgress(rows.length);
    const total = Number((first.headers.get("content-range") || "").split("/")[1]);
    if (!Number.isFinite(total)) {
      let offset = pageSize;
      let previousSize = rows.length;
      while (previousSize >= pageSize) {
        const page = await supabaseRequest(buildPath(pageSize, offset));
        rows.push(...page);
        if (onProgress) onProgress(rows.length);
        previousSize = page.length;
        offset += pageSize;
      }
      return rows;
    }
    const offsets = [];
    for (let offset = pageSize; offset < total; offset += pageSize) offsets.push(offset);
    const concurrency = 4;
    for (let index = 0; index < offsets.length; index += concurrency) {
      const pages = await Promise.all(offsets.slice(index, index + concurrency)
        .map((offset) => supabaseRequest(buildPath(pageSize, offset))));
      pages.forEach((page) => rows.push(...page));
      if (onProgress) onProgress(rows.length);
    }
    return rows;
  }

  async function fetchAllJobs(onProgress) {
    const columns = "id,title,description,appeal_points,annual_income_min,annual_income_max,required_skills,preferred_skills,required_certifications,preferred_certifications,created_at";
    return fetchAllPages(
      (limit, offset) => `jobs?select=${columns}&order=id.asc&limit=${limit}&offset=${offset}`,
      500,
      onProgress
    );
  }

  // 追加・終了の履歴イベントを全件取得する（推移グラフの累積計算用）。
  async function fetchAllEvents(onProgress) {
    const columns = "job_id,title,required_skills,preferred_skills,required_certifications,preferred_certifications,event_type,event_date";
    return fetchAllPages(
      (limit, offset) => `job_lifecycle_events?select=${columns}&order=event_date.asc,id.asc&limit=${limit}&offset=${offset}`,
      1000,
      onProgress
    );
  }

  async function loadAndRender() {
    setStatus("集計中… 求人を取得しています。");
    state.supabase = await loadSupabaseConfig();
    const jobs = await fetchAllJobs((count) => setStatus(`集計中… ${count}件取得済み`));
    let events = [];
    try {
      events = await fetchAllEvents();
    } catch (error) {
      console.warn("履歴イベントを取得できなかったため登録月ベースで表示します", error);
    }
    state.stats = StatsLogic.aggregateJobs(jobs, {
      skillAliases: window.JobParserConfig?.skillAliases || {},
      events
    });
    renderAll();
    setStatus(`集計完了：全${state.stats.total}件（推移は構成比の100%積み上げ表示）`);
  }

  function showError(error) {
    console.error(error);
    els.status.hidden = false;
    els.status.classList.add("is-error");
    els.status.innerHTML = "";
    const message = document.createElement("span");
    message.textContent = `統計データを取得できませんでした：${error.message}`;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "ghost-button compact-button";
    retry.textContent = "再試行";
    retry.addEventListener("click", () => {
      els.status.classList.remove("is-error");
      loadAndRender().catch(showError);
    });
    els.status.append(message, retry);
  }

  function setStatus(message) {
    els.status.hidden = false;
    els.status.classList.remove("is-error");
    els.status.textContent = message;
  }

  function formatMonth(month) {
    const [year, mon] = month.split("-");
    return `${year}/${mon}`;
  }

  function renderAll() {
    const stats = state.stats;
    els.totalJobs.textContent = stats.total.toLocaleString("ja-JP");
    els.period.textContent = stats.months.length
      ? `${formatMonth(stats.months[0])} 〜 ${formatMonth(stats.months[stats.months.length - 1])}`
      : "-";
    const coverage = stats.certificationCoverage;
    els.certCoverage.textContent = stats.total
      ? `${coverage.withCertification}件（${Math.round(coverage.ratio * 100)}%）`
      : "-";
    els.skillKinds.textContent = stats.skills.required.ranking.length.toLocaleString("ja-JP");

    renderBarChart(els.categoryBars, stats.categories.ranking, BAR_COLORS.category, stats.total, selectCategory);
    renderStackedAreaChart(els.categoryLines, stats.months, stats.categories.allSeries, stats.monthTotals, selectCategory);
    els.categoryNote.textContent = stats.categories.ranking.length
      ? `FDEは職種名と仕事内容（AI等を顧客・現場の業務へ組み込むか）で判定し、他はタイトルのキーワードで ${StatsLogic.JOB_CATEGORY_RULES.length} カテゴリに丸めています（全${stats.categories.ranking.length}区分・その他を含む）。`
      : "";
    renderCategoryIncome(stats);

    renderSkills();

    els.certSummary.textContent = stats.total
      ? `資格指定あり求人は ${coverage.withCertification} 件（全体の ${Math.round(coverage.ratio * 100)}%）、うち必須指定は ${coverage.withRequiredCertification} 件です。`
      : "データがありません";
    renderBarChart(els.certBars, stats.certifications.ranking.slice(0, 15), BAR_COLORS.certification, stats.total, selectCertification);
    renderCompositionChart(els.certLines, stats.certifications, selectCertification);
  }

  // 職種ごとの構成比と提示年収レンジの比較表。行クリックでその職種の一覧へ移動する。
  function renderCategoryIncome(stats) {
    if (!els.categoryIncome) return;
    const rows = stats.categories.ranking.map((entry) => {
      const pct = stats.total ? Math.round((entry.count / stats.total) * 1000) / 10 : 0;
      const income = entry.income;
      const range = income && income.minMedian !== null && income.maxMedian !== null
        ? `${income.minMedian.toLocaleString("ja-JP")}〜${income.maxMedian.toLocaleString("ja-JP")}万円`
        : "-";
      const average = income ? `${income.average.toLocaleString("ja-JP")}万円` : "-";
      return `<tr class="is-clickable" tabindex="0" data-category="${escapeXml(entry.name)}" title="${escapeXml(entry.name)}の求人一覧を見る">
        <td>${escapeXml(entry.name)}</td><td>${entry.count.toLocaleString("ja-JP")}件</td><td>${pct}%</td>
        <td>${range}</td><td>${average}</td></tr>`;
    }).join("");
    els.categoryIncome.classList.toggle("empty", !rows);
    els.categoryIncome.innerHTML = rows
      ? `<div class="table-scroll"><table class="stats-table">
          <thead><tr><th>職種</th><th>件数</th><th>構成比</th><th>年収レンジ（中央値）</th><th>平均年収</th></tr></thead>
          <tbody>${rows}</tbody></table></div>`
      : "データがありません";
    els.categoryIncome.querySelectorAll("[data-category]").forEach((row) => {
      const activate = () => selectCategory(row.dataset.category);
      row.addEventListener("click", activate);
      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); activate(); }
      });
    });
  }

  function renderSkills() {
    if (!state.stats) return;
    const type = els.skillType.value === "preferred" ? "preferred" : "required";
    const dimension = state.stats.skills[type];
    renderBarChart(els.skillBars, dimension.ranking.slice(0, 15), BAR_COLORS.skill, state.stats.total, selectSkill);
    renderCompositionChart(els.skillLines, dimension, selectSkill);
  }

  // 統計の項目クリックで、その条件を適用した求人一覧（index.html）へ移動する。
  // 一覧側は app.js の applyUrlFilters がパラメータを読んで同じ絞り込みを再現する。
  function goToJobList(params) {
    const query = new URLSearchParams(params).toString();
    location.href = `index.html?${query}#dashboard`;
  }

  const selectCategory = (name) => goToJobList({ category: name });
  const selectCertification = (name) => goToJobList({ cert: name });

  function selectSkill(name) {
    const type = els.skillType.value === "preferred" ? "preferred" : "required";
    goToJobList({ skill: name, skillType: type });
  }

  function escapeXml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;"
    }[ch]));
  }

  function truncateLabel(name, maxLength = 16) {
    return name.length > maxLength ? `${name.slice(0, maxLength - 1)}…` : name;
  }

  // 横棒グラフ（ランキング）。件数ラベルを必ず付ける。
  // onSelect があれば行全体をクリック可能にし、その項目の求人一覧へ移動する。
  function renderBarChart(container, items, color, total, onSelect) {
    container.innerHTML = "";
    if (!items.length) {
      container.classList.add("empty");
      container.textContent = "データがありません";
      return;
    }
    container.classList.remove("empty");
    const width = 760;
    const labelWidth = 200;
    const valueWidth = 132;
    const rowHeight = 30;
    const barHeight = 17;
    const height = items.length * rowHeight + 6;
    const max = Math.max(...items.map((item) => item.count), 1);
    const barArea = width - labelWidth - valueWidth;
    const rows = items.map((item, index) => {
      const y = index * rowHeight + 4;
      const barWidth = Math.max(2, (item.count / max) * barArea);
      const pct = total ? Math.round((item.count / total) * 1000) / 10 : 0;
      const clickable = onSelect
        ? ` class="chart-row is-clickable" tabindex="0" role="link" aria-label="${escapeXml(item.name)}の求人一覧を見る"`
        : ` class="chart-row"`;
      const hitArea = onSelect
        ? `<rect class="chart-hit" x="0" y="${y - 3}" width="${width}" height="${rowHeight}" fill="transparent"></rect>`
        : "";
      return `
        <g${clickable}>
          <title>${escapeXml(item.name)}：${item.count}件（${pct}%）</title>
          ${hitArea}
          <text class="chart-label" x="${labelWidth - 10}" y="${y + barHeight - 4}" text-anchor="end">${escapeXml(truncateLabel(item.name))}</text>
          <rect class="chart-bar" x="${labelWidth}" y="${y}" width="${barWidth}" height="${barHeight}" rx="4" fill="${color}" opacity="${index === 0 ? 1 : 0.82}"></rect>
          <text class="chart-value" x="${labelWidth + barWidth + 8}" y="${y + barHeight - 4}">${item.count.toLocaleString("ja-JP")}件（${pct}%）</text>
        </g>`;
    }).join("");
    container.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="件数ランキング">${rows}</svg>`;
    if (onSelect) {
      container.querySelectorAll(".chart-row").forEach((row, index) => {
        const activate = () => onSelect(items[index].name);
        row.addEventListener("click", activate);
        row.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            activate();
          }
        });
      });
    }
  }

  // 割合の表示形式（10%以上は整数、未満は小数1桁）。
  function formatPct(value) {
    return value >= 10 ? `${Math.round(value)}%` : `${Math.round(value * 10) / 10}%`;
  }

  // 構成比グラフ（職種と同じ100%積み上げ面グラフ）でスキル・資格の推移を描く。
  // 全項目の系列から上位 COMPOSITION_TOP_N 項目を取り、残りを「その他」に
  // まとめる。分母はその月の項目出現総数（全系列の合計）で、積み上げが
  // 100%になる。「その他」は絞り込み対象ではないのでクリックしても移動しない。
  const COMPOSITION_TOP_N = 10;
  function renderCompositionChart(container, dimension, onSelect) {
    const allSeries = dimension.allSeries || dimension.series;
    const totals = allSeries.reduce(
      (acc, item) => item.values.map((value, index) => (acc[index] || 0) + value),
      []);
    const top = allSeries.slice(0, COMPOSITION_TOP_N);
    const rest = allSeries.slice(COMPOSITION_TOP_N);
    const series = top.map((item) => ({ name: item.name, values: [...item.values] }));
    if (rest.length) {
      series.push({
        name: "その他",
        values: totals.map((total, index) => total - top.reduce((sum, item) => sum + item.values[index], 0))
      });
    }
    const select = onSelect
      ? (name) => { if (name !== "その他") onSelect(name); }
      : null;
    renderStackedAreaChart(container, state.stats.months, series, totals, select);
  }

  // 100%積み上げ面グラフ（構成比の時間遷移）。series は件数系列、totals は月ごとの分母。
  // 各月の割合が合計100%になる前提の系列（職種カテゴリ）専用。
  // 凡例には最新の割合を付け、onSelect があればクリックでその項目の求人一覧へ移動する。
  function renderStackedAreaChart(container, months, series, totals, onSelect) {
    container.innerHTML = "";
    const visible = series.filter((item) => item.values.some((value) => value > 0));
    if (!months.length || !visible.length || !totals.some((total) => total > 0)) {
      container.classList.add("empty");
      container.textContent = "データがありません";
      return;
    }
    container.classList.remove("empty");

    const shares = visible.map((item) => ({
      name: item.name,
      values: item.values.map((value, index) => (totals[index] ? (value / totals[index]) * 100 : 0))
    }));
    let lastIdx = months.length - 1;
    while (lastIdx > 0 && !totals[lastIdx]) lastIdx -= 1;

    const legend = document.createElement("div");
    legend.className = "chart-legend";
    shares.forEach((item, index) => {
      const chip = document.createElement("span");
      chip.className = `legend-item${onSelect ? " is-clickable" : ""}`;
      const swatch = document.createElement("i");
      swatch.style.background = STACK_COLORS[index % STACK_COLORS.length];
      const label = document.createElement("span");
      label.textContent = `${item.name} ${formatPct(item.values[lastIdx])}`;
      chip.append(swatch, label);
      if (onSelect) {
        chip.title = `${item.name}の求人一覧を見る`;
        chip.tabIndex = 0;
        chip.setAttribute("role", "link");
        const activate = () => onSelect(item.name);
        chip.addEventListener("click", activate);
        chip.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            activate();
          }
        });
      }
      legend.appendChild(chip);
    });
    container.appendChild(legend);

    const width = 760;
    const height = 264;
    const padding = { left: 46, right: 16, top: 22, bottom: 32 };
    const plotWidth = width - padding.left - padding.right;
    const plotHeight = height - padding.top - padding.bottom;
    // 月が1つだけのときは帯として描けるよう同じ値を2点に広げる。
    const xs = months.length === 1
      ? [padding.left + plotWidth / 2 - 60, padding.left + plotWidth / 2 + 60]
      : months.map((_, index) => padding.left + (index / (months.length - 1)) * plotWidth);
    const expand = (values) => (months.length === 1 ? [values[0], values[0]] : values);
    const yFor = (value) => padding.top + plotHeight - (value / 100) * plotHeight;

    let grid = "";
    for (let step = 0; step <= 4; step += 1) {
      const value = step * 25;
      const y = yFor(value);
      grid += `<line x1="${padding.left}" y1="${y}" x2="${width - padding.right}" y2="${y}" class="chart-grid"></line>`;
      grid += `<text class="chart-axis" x="${padding.left - 8}" y="${y + 4}" text-anchor="end">${formatPct(value)}</text>`;
    }
    const xLabels = months.map((month, index) => {
      if (months.length > 8 && index % Math.ceil(months.length / 8) !== 0) return "";
      const x = months.length === 1 ? xs[0] + 60 : xs[index];
      return `<text class="chart-axis" x="${x}" y="${height - 8}" text-anchor="middle">${formatMonth(month)}</text>`;
    }).join("");

    const cumulative = new Array(months.length).fill(0);
    const areas = shares.map((item, seriesIndex) => {
      const color = STACK_COLORS[seriesIndex % STACK_COLORS.length];
      const top = expand(item.values.map((value, index) => cumulative[index] + value));
      const bottom = expand([...cumulative]);
      item.values.forEach((value, index) => { cumulative[index] += value; });
      const topPath = top.map((value, index) => `${index === 0 ? "M" : "L"}${xs[index]},${yFor(value)}`).join(" ");
      const bottomPath = bottom.map((_, i) => {
        const idx = bottom.length - 1 - i;
        return `L${xs[idx]},${yFor(bottom[idx])}`;
      }).join(" ");
      return `<path d="${topPath} ${bottomPath} Z" fill="${color}" fill-opacity="0.88"><title>${escapeXml(item.name)}：${formatMonth(months[lastIdx])}時点 ${formatPct(item.values[lastIdx])}</title></path>`;
    }).join("");

    const svg = document.createElement("div");
    svg.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="構成比の推移">${grid}${xLabels}${areas}</svg>`;
    container.appendChild(svg);
  }

  function niceCeil(value) {
    if (value <= 5) return 5;
    const digits = Math.pow(10, Math.floor(Math.log10(value)));
    const scaled = value / digits;
    const nice = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 2.5 ? 2.5 : scaled <= 5 ? 5 : 10;
    return nice * digits;
  }
}
