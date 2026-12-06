/*! toonflowTool:{"name":"shotCostLedger","displayName":"漫剧镜头成本台账","version":"1.0.0","description":"按镜头算整集预算、重试上限支出和每个可用视频秒的实际成本，支持 API 和租卡路线的共同案例对照。","author":"","github":"","prompt":"从用户明确给出的报价、预算或真实试片记录取数。未核实的费用保留未知。先核算同镜头的试片，再基于可用率和重试上限估算整集。","readme":"# 漫剧镜头成本台账\n\n面向短剧、漫剧和 AI 视频制作。一个镜头的报价只够回答这一条要多少钱。整集需要同时考虑生成时长、最终采用时长、可用率，以及每镜最多能重试几次。\n\n## 两个 Toonflow Agent 工具\n\n- `estimateShotBudget` 按镜头组估算整集支出。支持按单次、按生成秒数和最低时长或计费步长、按 GPU 小时。通过就停止重试，分别报告期望支出、重试用满支出和预期缺镜数。\n- `compareShotTrials` 汇总已经跑过的小样。同一个案例 ID 表示同一个分镜、定帧版本和验收标准。保留失败样本，分别计算各路线数据与共同案例数据。没有确认的账单费用留空，明确没有扣费才填 0。\n\n## 对话示例\n\n- 「这一集 12 镜，每镜成片 4 秒，每次生成 5 秒，单价 0.10 元每秒。试片通过率 50%，最多试两次，额外固定开销 2 元。算期望支出和预算上限。」\n- 「把同一港湾镜头的 API 和租卡记录做对照。挂掉的任务是否扣费有两条还没查到，先标未知。」\n\n只计算用户提供的数据。币种按一次核算统一。按 GPU 小时的估算使用单次推理占卡时长，起租和加载等计一次的费用可作为固定成本输入。按量计费的模型如果有参考视频附加费，可用核实后的单次总费用录入。\n","configRules":[],"components":[]} */
// @bun
// projects/shot-cost-ledger/src/index.ts
function numeric(value, label, min, max) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label}\u5FC5\u987B\u662F ${min} \u5230 ${max} \u4E4B\u95F4\u7684\u6570\u503C\u3002`);
  }
  return value;
}
function integer(value, label, min, max) {
  const result = numeric(value, label, min, max);
  if (!Number.isInteger(result))
    throw new Error(`${label}\u5FC5\u987B\u662F\u6574\u6570\u3002`);
  return result;
}
function text(value, label) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 100) {
    throw new Error(`${label}\u5FC5\u987B\u4E3A 1 \u81F3 100 \u5B57\u7B26\u3002`);
  }
  return value.trim();
}
function currency(value) {
  if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value)) {
    throw new Error("\u8BF7\u4F7F\u7528\u4E00\u79CD\u4E09\u5B57\u6BCD\u5E01\u79CD\uFF0C\u4F8B\u5982 CNY \u6216 USD\u3002\u82E5\u539F\u59CB\u8D26\u5355\u5E01\u79CD\u4E0D\u540C\uFF0C\u5148\u4F7F\u7528\u540C\u4E00\u6362\u7B97\u53E3\u5F84\u3002");
  }
  return value;
}
var rounded = (value) => Number(value.toFixed(8));
function attemptCost(billing) {
  if (!billing)
    throw new Error("\u9700\u8981\u63D0\u4F9B\u8BA1\u8D39\u65B9\u5F0F\u3002");
  const rate = numeric(billing.rate, "\u5355\u4EF7", 0, 1e6);
  switch (billing.unit) {
    case "attempt":
      return { cost: rate, billedSeconds: null };
    case "gpuHour": {
      const seconds = numeric(billing.renderSeconds, "\u6BCF\u6B21 GPU \u63A8\u7406\u79D2\u6570", 0.001, 86400);
      return { cost: rate * seconds / 3600, billedSeconds: null };
    }
    case "second": {
      const duration = numeric(billing.billedSeconds, "\u6BCF\u6B21\u751F\u6210\u79D2\u6570", 0.001, 86400);
      const minimum = numeric(billing.minimumSeconds ?? 0, "\u6700\u4F4E\u8BA1\u8D39\u79D2\u6570", 0, 86400);
      const increment = numeric(billing.incrementSeconds ?? 0, "\u8BA1\u8D39\u6B65\u957F", 0, 86400);
      const base = Math.max(duration, minimum);
      const billedSeconds = increment ? rounded(Math.ceil(base / increment - 0.0000000001) * increment) : base;
      return { cost: billedSeconds * rate, billedSeconds };
    }
    default:
      throw new Error("\u8BA1\u8D39\u65B9\u5F0F\u5FC5\u987B\u4E3A second\u3001attempt \u6216 gpuHour\u3002");
  }
}
function estimateBudget(request) {
  const unit = currency(request.currency);
  const fixed = numeric(request.fixedCost ?? 0, "\u56FA\u5B9A\u6210\u672C", 0, 1e6);
  const budget = request.budget === undefined ? null : numeric(request.budget, "\u9884\u7B97\u4E0A\u9650", 0, 1e6);
  if (!Array.isArray(request.groups) || request.groups.length < 1 || request.groups.length > 60) {
    throw new Error("\u8BF7\u63D0\u4F9B 1 \u81F3 60 \u4E2A\u955C\u5934\u7EC4\u3002");
  }
  let expectedSpend = fixed;
  let atCapSpend = fixed;
  let expectedUsableSeconds = 0;
  let expectedShortfall = 0;
  const labels = new Set;
  const groups = request.groups.map((group) => {
    const label = text(group?.label, "\u955C\u5934\u7EC4\u540D\u79F0");
    if (labels.has(label))
      throw new Error(`\u955C\u5934\u7EC4\u540D\u79F0\u91CD\u590D\uFF1A${label}`);
    labels.add(label);
    const count = integer(group.shots, "\u955C\u5934\u6570", 1, 1000);
    const length = numeric(group.usableSeconds, "\u6BCF\u955C\u8BA1\u5212\u91C7\u7528\u79D2\u6570", 0.001, 600);
    const probability = numeric(group.passRate, "\u5355\u6B21\u901A\u8FC7\u7387", 0, 1);
    const cap = integer(group.maxAttempts, "\u6BCF\u955C\u6700\u591A\u5C1D\u8BD5\u6570", 1, 30);
    const { cost, billedSeconds } = attemptCost(group.billing);
    const miss = 1 - probability;
    let expectedAttempts = 0;
    for (let attempt = 0;attempt < cap; attempt++)
      expectedAttempts += miss ** attempt;
    const acceptance = 1 - miss ** cap;
    const spend = count * cost * expectedAttempts;
    const maximum = count * cost * cap;
    expectedSpend += spend;
    atCapSpend += maximum;
    expectedUsableSeconds += count * length * acceptance;
    expectedShortfall += count * (1 - acceptance);
    return {
      label,
      shots: count,
      billedSeconds,
      costPerAttempt: rounded(cost),
      expectedAttemptsPerShot: rounded(expectedAttempts),
      passWithinCap: rounded(acceptance),
      expectedSpend: rounded(spend),
      maxSpend: rounded(maximum),
      expectedUnfilledShots: rounded(count * (1 - acceptance))
    };
  });
  return {
    currency: unit,
    groups,
    fixedCost: fixed,
    expectedSpend: rounded(expectedSpend),
    maxSpend: rounded(atCapSpend),
    expectedUsableSeconds: rounded(expectedUsableSeconds),
    expectedUnfilledShots: rounded(expectedShortfall),
    modeledCostPerExpectedUsableSecond: expectedUsableSeconds ? rounded(expectedSpend / expectedUsableSeconds) : null,
    budget,
    expectedHeadroom: budget === null ? null : rounded(budget - expectedSpend),
    cappedHeadroom: budget === null ? null : rounded(budget - atCapSpend),
    assumption: "\u6BCF\u955C\u901A\u8FC7\u540E\u505C\u6B62\uFF0C\u6309\u540C\u7EC4\u6052\u5B9A\u4E14\u72EC\u7ACB\u7684\u5355\u6B21\u901A\u8FC7\u7387\u4F30\u7B97\u3002\u6700\u5927\u652F\u51FA\u6309\u6BCF\u955C\u7528\u5B8C\u5C1D\u8BD5\u4E0A\u9650\u8BA1\u7B97\u3002\u53EF\u7528\u79D2\u6570\u53EA\u8BA1\u9884\u8BA1\u901A\u8FC7\u7684\u955C\u5934\u3002"
  };
}
function summarize(attempts) {
  const accepted = attempts.filter((attempt) => attempt.outcome === "accepted");
  const failed = attempts.filter((attempt) => attempt.outcome === "failed").length;
  const unknownCostCount = attempts.filter((attempt) => attempt.cost === undefined).length;
  const spend = attempts.reduce((sum, attempt) => sum + (attempt.cost ?? 0), 0);
  const usableSeconds = accepted.reduce((sum, attempt) => sum + (attempt.usableSeconds ?? 0), 0);
  return {
    attempts: attempts.length,
    accepted: accepted.length,
    failed,
    passRate: rounded(accepted.length / attempts.length),
    usableSeconds: rounded(usableSeconds),
    unknownCostCount,
    knownSpend: rounded(spend),
    costPerUsableSecond: unknownCostCount === 0 && usableSeconds > 0 ? rounded(spend / usableSeconds) : null
  };
}
function compareTrials(request) {
  const unit = currency(request.currency);
  if (!Array.isArray(request.attempts) || request.attempts.length < 1 || request.attempts.length > 300) {
    throw new Error("\u8BF7\u63D0\u4F9B 1 \u81F3 300 \u6B21\u8BD5\u7247\u8BB0\u5F55\u3002");
  }
  const byRoute = new Map;
  for (const attempt of request.attempts) {
    const route = text(attempt?.route, "\u8DEF\u7EBF\u540D\u79F0");
    const caseId = text(attempt.caseId, "\u6D4B\u8BD5\u6848\u4F8B\u6807\u8BC6");
    if (!["accepted", "rejected", "failed"].includes(attempt.outcome)) {
      throw new Error(`\u6848\u4F8B ${caseId} \u7684\u7ED3\u679C\u5FC5\u987B\u4E3A accepted\u3001rejected \u6216 failed\u3002`);
    }
    const cost = attempt.cost === undefined ? undefined : numeric(attempt.cost, "\u5B9E\u9645\u5355\u6B21\u6210\u672C", 0, 1e6);
    const usableSeconds = attempt.outcome === "accepted" ? numeric(attempt.usableSeconds, "\u901A\u8FC7\u8BD5\u7247\u7684\u53EF\u7528\u79D2\u6570", 0.001, 600) : 0;
    const row = { route, caseId, outcome: attempt.outcome, cost, usableSeconds };
    if (!byRoute.has(route))
      byRoute.set(route, []);
    byRoute.get(route).push(row);
  }
  const routes = [...byRoute.entries()];
  const observed = routes.map(([, attempts]) => new Set(attempts.map((attempt) => attempt.caseId)));
  const matched = routes.length < 2 ? [] : [...observed[0]].filter((caseId) => observed.every((coverage) => coverage.has(caseId))).sort();
  const matchedCases = new Set(matched);
  const results = routes.map(([route, attempts]) => ({
    route,
    all: summarize(attempts),
    matched: matched.length ? summarize(attempts.filter((attempt) => matchedCases.has(attempt.caseId))) : null
  }));
  return {
    currency: unit,
    matchedCaseCount: matched.length,
    matchedCases: matched,
    results,
    comparisonBasis: matched.length ? "\u5339\u914D\u7EC4\u53EA\u8BA1\u6240\u6709\u8DEF\u7EBF\u90FD\u8BD5\u8FC7\u7684\u6848\u4F8B\u3002\u8BF7\u786E\u8BA4\u5404\u7EC4\u7528\u540C\u4E00\u5206\u955C\u3001\u53C2\u8003\u7248\u672C\u548C\u9A8C\u6536\u6807\u51C6\u3002\u6837\u672C\u91CF\u4E0D\u540C\u6216\u6709\u672A\u77E5\u6210\u672C\u65F6\uFF0C\u4E0D\u636E\u6B64\u5BA3\u79F0\u67D0\u8DEF\u7EBF\u66F4\u4FBF\u5B9C\u3002" : "\u5F53\u524D\u6CA1\u6709\u53EF\u6A2A\u5411\u6BD4\u8F83\u7684\u5171\u540C\u6848\u4F8B\uFF0C\u5404\u8DEF\u7EBF\u6570\u636E\u53EA\u4F5C\u72EC\u7ACB\u8BB0\u5F55\u3002"
  };
}
var string = { type: "string", minLength: 1, maxLength: 100 };
var money = { type: "number", minimum: 0, maximum: 1e6 };
var seconds = { type: "number", exclusiveMinimum: 0, maximum: 600 };
var currencyField = { type: "string", pattern: "^[A-Z]{3}$", description: "\u540C\u4E00\u5E01\u79CD\uFF0C\u5982 CNY \u6216 USD" };
function object(properties, required) {
  return { type: "object", properties, required, additionalProperties: false };
}
var estimateParams = object({
  currency: currencyField,
  fixedCost: { ...money, description: "\u5DF2\u77E5\u5355\u6B21\u56FA\u5B9A\u5F00\u9500\uFF0C\u4F8B\u5982\u8D77\u79DF\u3001\u52A0\u8F7D\u548C\u7D20\u6750\u9884\u5904\u7406" },
  budget: money,
  groups: {
    type: "array",
    minItems: 1,
    maxItems: 60,
    items: object({
      label: string,
      shots: { type: "integer", minimum: 1, maximum: 1000 },
      usableSeconds: seconds,
      passRate: { type: "number", minimum: 0, maximum: 1 },
      maxAttempts: { type: "integer", minimum: 1, maximum: 30 },
      billing: object({
        unit: { enum: ["second", "attempt", "gpuHour"] },
        rate: money,
        billedSeconds: { type: "number", exclusiveMinimum: 0, maximum: 86400 },
        minimumSeconds: { type: "number", minimum: 0, maximum: 86400 },
        incrementSeconds: { type: "number", minimum: 0, maximum: 86400 },
        renderSeconds: { type: "number", exclusiveMinimum: 0, maximum: 86400 }
      }, ["unit", "rate"])
    }, ["label", "shots", "usableSeconds", "passRate", "maxAttempts", "billing"])
  }
}, ["currency", "groups"]);
var compareParams = object({
  currency: currencyField,
  attempts: {
    type: "array",
    minItems: 1,
    maxItems: 300,
    items: object({
      caseId: { ...string, description: "\u540C\u4E00\u5206\u955C\u3001\u53C2\u8003\u548C\u9A8C\u6536\u6807\u51C6\u5171\u7528\u4E00\u4E2A ID" },
      route: string,
      outcome: { enum: ["accepted", "rejected", "failed"] },
      usableSeconds: seconds,
      cost: { ...money, description: "\u771F\u5B9E\u8D26\u5355\u8D39\u7528\uFF0C\u672A\u77E5\u65F6\u7701\u7565\uFF0C\u660E\u786E\u672A\u6536\u8D39\u586B 0" }
    }, ["caseId", "route", "outcome"])
  }
}, ["currency", "attempts"]);
function result(details) {
  return { content: [{ type: "text", text: JSON.stringify(details) }], details };
}
var plugin = {
  validateConfig(config) {
    if (Object.keys(config).length)
      throw new Error("\u6B64\u5DE5\u5177\u6CA1\u6709\u5168\u5C40\u914D\u7F6E\uFF0C\u8D39\u7387\u6309\u672C\u6B21\u8F93\u5165\u8BA1\u7B97\u3002");
    return {};
  },
  createTools() {
    return [{
      name: "estimateShotBudget",
      label: "\u4F30\u7B97\u6574\u96C6\u751F\u6210\u9884\u7B97",
      description: "\u6309\u5DF2\u77E5\u8D39\u7387\u3001\u955C\u5934\u6570\u3001\u901A\u8FC7\u7387\u548C\u91CD\u8BD5\u4E0A\u9650\uFF0C\u8BA1\u7B97\u671F\u671B\u652F\u51FA\u3001\u91CD\u8BD5\u7528\u6EE1\u652F\u51FA\u53CA\u4ECD\u53EF\u80FD\u7F3A\u5931\u7684\u955C\u5934\u3002\u8D39\u7387\u548C\u901A\u8FC7\u7387\u5FC5\u987B\u6765\u81EA\u7528\u6237\u7ED9\u51FA\u7684\u62A5\u4EF7\u3001\u5047\u8BBE\u6216\u8BD5\u7247\u6570\u636E\u3002",
      parameters: estimateParams,
      executionMode: "sequential",
      async execute(_id, params, signal) {
        signal?.throwIfAborted();
        return result(estimateBudget(params));
      }
    }, {
      name: "compareShotTrials",
      label: "\u6838\u7B97\u8DE8\u6A21\u578B\u8BD5\u7247",
      description: "\u7528\u76F8\u540C\u5206\u955C\u4E0E\u53C2\u8003\u7248\u672C\u7684\u6848\u4F8B ID \u805A\u5408\u591A\u6761\u751F\u6210\u8DEF\u7EBF\uFF0C\u62A5\u544A\u901A\u8FC7\u7387\u3001\u5B9E\u4ED8\u6210\u672C\u3001\u6BCF\u53EF\u7528\u79D2\u6210\u672C\u3001\u7F3A\u5931\u8D39\u7528\u53CA\u5171\u540C\u6848\u4F8B\u3002\u6CA1\u6709\u8BA1\u8D39\u8BB0\u5F55\u7684\u5931\u8D25\u8BF7\u6C42\u4ECD\u53EF\u8FDB\u5165\u5206\u6BCD\uFF0C\u8D39\u7528\u672A\u77E5\u65F6\u4FDD\u7559\u672A\u77E5\u3002",
      parameters: compareParams,
      executionMode: "sequential",
      async execute(_id, params, signal) {
        signal?.throwIfAborted();
        return result(compareTrials(params));
      }
    }];
  }
};
var src_default = plugin;
export {
  compareTrials,
  src_default as default,
  estimateBudget
};
