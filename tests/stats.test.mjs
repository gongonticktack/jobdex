import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const StatsLogic = require("../stats.js");

test("FDE: 明示的な職種名で判定する", () => {
  assert.equal(StatsLogic.isFdeJob({ title: "Forward Deployed Engineer" }), true);
  assert.equal(StatsLogic.isFdeJob({ title: "AI活用推進（FDE）" }), true);
  assert.equal(StatsLogic.categorizeJob({ title: "Customer Engineer, Google Cloud" }), "FDE");
});

test("FDE: 仕事内容（AI×顧客・現場への組み込み）で判定する", () => {
  assert.equal(StatsLogic.isFdeJob({
    title: "生成AIエンジニア",
    description: "顧客伴走で業務課題を解決し、社内RAGを業務に組み込む"
  }), true);
  assert.equal(StatsLogic.isFdeJob({
    title: "ソリューションエンジニア",
    description: "工場の画像認識による検査自動化を現場実装し、活用定着まで支援する"
  }), true);
});

test("FDE: 一般的な受託開発・研究開発は対象外", () => {
  assert.equal(StatsLogic.isFdeJob({
    title: "システムエンジニア",
    description: "顧客向け業務システムの設計・開発"
  }), false);
  assert.equal(StatsLogic.isFdeJob({
    title: "生成AIの研究開発",
    description: "顧客伴走の知見を活かした研究"
  }), false);
});

test("職種集計: FDEの構成比と年収レンジが他職種と並ぶ", () => {
  const jobs = [
    { id: 1, title: "Forward Deployed Engineer", description: "", annual_income_min: 900, annual_income_max: 1500, created_at: "2026-12-01" },
    { id: 2, title: "生成AIエンジニア", description: "顧客伴走で導入支援", annual_income_min: 700, annual_income_max: 1100, created_at: "2026-12-01" },
    { id: 3, title: "システムエンジニア", description: "業務システム開発", annual_income_min: 500, annual_income_max: 800, created_at: "2026-12-01" }
  ];
  const stats = StatsLogic.aggregateJobs(jobs, { skillAliases: {}, events: [] });
  const fde = stats.categories.ranking.find((entry) => entry.name === "FDE");
  assert.equal(fde.count, 2);
  assert.equal(fde.income.minMedian, 800);
  assert.equal(fde.income.maxMedian, 1300);
  assert.equal(fde.income.average, 1050);
});
