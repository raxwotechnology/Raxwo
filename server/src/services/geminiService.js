const axios = require('axios');
const SiteSetting = require('../models/SiteSetting');

const DEFAULT_MODEL_PRIORITY = [
  'gemini-2.5-pro',
  'gemini-1.5-pro',
  'gemini-2.5-flash',
  'gemini-2.0-flash',
];

function maskKey(key) {
  const k = String(key || '').trim();
  if (!k) return '';
  if (k.length <= 10) return '****';
  return `${k.slice(0, 4)}...${k.slice(-4)}`;
}

function isPlaceholderKey(key) {
  const k = String(key || '').trim();
  if (!k) return true;
  return /^(your_api_key_here|your[-_ ]?api[-_ ]?key|changeme|placeholder|none|null|undefined|xxx+)$/i.test(k);
}

async function getGeminiConfig() {
  const rawEnvKey = String(process.env.GEMINI_API_KEY || '').trim();
  const envKey = isPlaceholderKey(rawEnvKey) ? '' : rawEnvKey;
  const envModel = String(process.env.GEMINI_MODEL || '').trim();

  let dbKey = '';
  let dbModel = '';
  try {
    const doc = await SiteSetting.findOne().select('+geminiApiKey geminiModel').lean();
    const rawDbKey = String(doc?.geminiApiKey || '').trim();
    dbKey = isPlaceholderKey(rawDbKey) ? '' : rawDbKey;
    dbModel = String(doc?.geminiModel || '').trim();
  } catch (_) {
    // DB might be temporarily unavailable
  }

  const apiKey = dbKey || envKey;
  const preferredModel = dbModel || envModel || 'gemini-2.5-pro';
  const source = dbKey ? 'settings' : envKey ? 'env' : 'none';

  return {
    apiKey,
    configured: Boolean(apiKey),
    model: preferredModel,
    maskedKey: maskKey(apiKey),
    source,
  };
}

function buildModelTryList(preferredModel) {
  const clean = String(preferredModel || '').trim();
  const list = [];
  if (clean) list.push(clean);
  for (const m of DEFAULT_MODEL_PRIORITY) {
    if (!list.includes(m)) list.push(m);
  }
  return list;
}

function extractJsonObject(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (_) {
    // Strip markdown code fences if present
    const stripped = text.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/\s*```$/i, '').trim();
    try {
      return JSON.parse(stripped);
    } catch (__) {
      const start = stripped.indexOf('{');
      const end = stripped.lastIndexOf('}');
      if (start !== -1 && end > start) {
        try {
          return JSON.parse(stripped.slice(start, end + 1));
        } catch (___) {
          return null;
        }
      }
      return null;
    }
  }
}

async function callGeminiGenerateContent({ apiKey, model, prompt, timeoutMs = 25000 }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    contents: [
      {
        role: 'user',
        parts: [{ text: prompt }],
      },
    ],
    generationConfig: {
      temperature: 0.35,
      topP: 0.9,
      responseMimeType: 'application/json',
    },
  };

  const resp = await axios.post(url, body, {
    timeout: timeoutMs,
    headers: { 'Content-Type': 'application/json' },
  });

  const text = resp.data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  return { rawText: text, rawResponse: resp.data };
}

/**
 * Verifies a Gemini API key by running a tiny prompt against preferred/fallback models.
 */
async function testGeminiApiKey(apiKey, preferredModel = 'gemini-2.5-pro') {
  const key = String(apiKey || '').trim();
  if (!key) {
    return { ok: false, error: 'API key is required' };
  }

  const models = buildModelTryList(preferredModel);
  let lastError = 'Failed to reach Gemini API';

  for (const model of models) {
    try {
      await callGeminiGenerateContent({
        apiKey: key,
        model,
        prompt: 'Reply strictly with JSON: {"status":"ok"}',
        timeoutMs: 12000,
      });
      return { ok: true, modelUsed: model };
    } catch (err) {
      const apiMsg = err.response?.data?.error?.message || err.message || 'Unknown error';
      lastError = apiMsg;
      const status = err.response?.status;
      // Stop immediately on invalid API key (no point trying other models)
      if (status === 400 && /api key/i.test(apiMsg)) {
        return { ok: false, error: apiMsg };
      }
      if (status === 401 || status === 403) {
        if (/api key|permission|unauthenticated/i.test(apiMsg)) {
          return { ok: false, error: apiMsg };
        }
      }
    }
  }

  return { ok: false, error: lastError };
}

/**
 * Deterministic statistical fallback when Gemini API key is absent or fails.
 */
function buildStatisticalAnalysis(payload) {
  const past = payload.pastThreeMonths || [];
  const next = payload.nextThreeMonthsForecast || [];
  const current = payload.currentMonth || {};
  const rangeSummary = payload.selectedRange?.summary || {};

  const pastRevTotal = past.reduce((s, m) => s + Number(m.revenue || 0), 0);
  const pastExpTotal = past.reduce((s, m) => s + Number(m.expenses || 0), 0);
  const pastProfitTotal = past.reduce((s, m) => s + Number(m.profit || 0), 0);
  const nextProfitTotal = next.reduce((s, m) => s + Number(m.projectedProfit || 0), 0);

  const avgPastProfit = past.length ? pastProfitTotal / past.length : 0;
  const avgNextProfit = next.length ? nextProfitTotal / next.length : 0;
  const hasAnyData = pastRevTotal > 0 || pastExpTotal > 0 || Number(current.revenue || 0) > 0 || Number(current.expenses || 0) > 0;

  let trend = 'stable';
  if (!hasAnyData) trend = 'no_data';
  else if (avgNextProfit > avgPastProfit * 1.05) trend = 'upward';
  else if (avgNextProfit < avgPastProfit * 0.95) trend = 'downward';

  const healthScore = !hasAnyData
    ? 50
    : Math.max(
        15,
        Math.min(
          98,
          Math.round(
            55 +
              (pastProfitTotal > 0 ? 20 : -20) +
              (Number(rangeSummary.marginPct || 0) > 20 ? 15 : Number(rangeSummary.marginPct || 0) > 5 ? 8 : -10) +
              (trend === 'upward' ? 8 : trend === 'downward' ? -8 : 0),
          ),
        ),
      );

  const fmtLkr = (n) => `LKR ${Math.round(Number(n || 0)).toLocaleString('en-LK')}`;

  return {
    executiveSummary: !hasAnyData
      ? 'No paid revenue or expense entries were recorded during the past 3 months. Record paid invoices, finance entries, and payroll so Gemini Pro can generate a precise trend-backed profit forecast.'
      : `Over the past 3 months, total revenue was ${fmtLkr(pastRevTotal)} against ${fmtLkr(pastExpTotal)} in expenses, producing a net profit of ${fmtLkr(pastProfitTotal)}. Statistical projections estimate ${fmtLkr(nextProfitTotal)} in net profit over the next 3 months (${trend} trend).`,
    pastThreeMonthsInsight: !hasAnyData
      ? 'Past 3 months show LKR 0 in recorded paid invoices and operating expenses. Connect paid invoices and finance entries for accurate historical baselines.'
      : `Average monthly profit over the past 3 months was ${fmtLkr(avgPastProfit)} (Total: ${fmtLkr(pastProfitTotal)}). ${pastExpTotal > pastRevTotal ? 'Expenses exceeded revenue during this window; review fixed costs and payroll ratios.' : 'Revenue stayed ahead of expenses, keeping net profit positive.'}`,
    currentMonthInsight: `Current month (${current.label || 'Current'}) stands at ${fmtLkr(current.revenue)} revenue, ${fmtLkr(current.expenses)} expenses, and ${fmtLkr(current.profit)} net profit to date.`,
    nextThreeMonthsForecast: next.map((m) => ({
      month: m.label,
      projectedRevenue: Math.round(Number(m.projectedRevenue || 0)),
      projectedExpense: Math.round(Number(m.projectedExpense || 0)),
      projectedProfit: Math.round(Number(m.projectedProfit || 0)),
      confidence: hasAnyData ? 'medium' : 'low',
      rationale: hasAnyData
        ? 'Projected using weighted 3-month moving average and month-over-month trend slope.'
        : 'Insufficient historical financial transactions to project reliably.',
    })),
    trend,
    profitHealthScore: healthScore,
    keyDrivers: hasAnyData
      ? [
          `Paid invoice revenue + recorded finance income over past 3 months: ${fmtLkr(pastRevTotal)}`,
          `Operating expenses + approved/paid payroll over past 3 months: ${fmtLkr(pastExpTotal)}`,
          `Unpaid/partial invoice pipeline currently open: ${fmtLkr(payload.pipeline?.unpaidInvoicesTotal || 0)}`,
          `Active recurring subscriptions value: ${fmtLkr(payload.pipeline?.activeSubscriptionsTotal || 0)}`,
        ]
      : [
          'No paid invoices recorded in the past 3 months',
          'Add Finance Entries (income/expenses) and mark Invoices as paid to unlock deeper profit trends',
          `Pending/unpaid invoice pipeline: ${fmtLkr(payload.pipeline?.unpaidInvoicesTotal || 0)}`,
        ],
    risks: hasAnyData
      ? [
          ...(pastProfitTotal < 0 ? ['Negative net profit over the past 3 months requires immediate cost control.'] : []),
          ...(Number(payload.pipeline?.unpaidInvoicesTotal || 0) > 0
            ? [`Delayed collections: ${fmtLkr(payload.pipeline.unpaidInvoicesTotal)} remains unpaid across open invoices.`]
            : []),
          'Statistical fallback does not account for seasonal demand spikes — connect Gemini Pro for deeper strategic commentary.',
        ]
      : [
          'Missing historical revenue/expense records reduces forecast accuracy.',
          'Connect a Gemini Pro API key to enable full AI narrative analysis.',
        ],
    recommendations: [
      'Connect your Gemini Pro API key using the "Connect Gemini API" button for live AI-powered profit forecasting.',
      'Follow up on unpaid and partial invoices to convert open pipeline into realized cash flow.',
      'Record monthly operating expenses and finalize approved payroll runs to maintain accurate margin tracking.',
      'Review monthly profit margins across the selected date range and set quarterly targets for team leaders.',
    ],
  };
}

/**
 * Generates structured profit analysis & 3-month forecast using Gemini Pro API,
 * falling back cleanly to statistical analysis if unconfigured or unavailable.
 */
async function analyzeProfitWithGemini(financialPayload) {
  const cfg = await getGeminiConfig();
  const fallbackAnalysis = buildStatisticalAnalysis(financialPayload);

  if (!cfg.configured) {
    return {
      provider: 'statistical_fallback',
      modelUsed: 'statistical-engine',
      geminiConfigured: false,
      geminiError: 'Gemini API key is not configured yet. Showing statistical forecast.',
      analysis: fallbackAnalysis,
      generatedAt: new Date().toISOString(),
    };
  }

  const prompt = `You are a senior CFO and financial analyst for Raxwo Pvt Ltd (a Sri Lankan software & IT services company, currency: LKR).
Analyze the following actual financial data carefully and provide an accurate, grounded profit analysis for the PAST 3 MONTHS and a realistic forecast for the NEXT 3 MONTHS.

IMPORTANT RULES:
- Use ONLY numbers consistent with the provided data (never invent huge revenues if data is 0 or small).
- Return strictly valid JSON matching the exact schema below.
- Do not include markdown or extra commentary outside the JSON object.
- Keep all text concise, clear, and executive-ready in English (plain ASCII characters, no emojis).
- For nextThreeMonthsForecast, keep the exact 3 month labels provided in the input data.

FINANCIAL DATA (LKR):
${JSON.stringify({
    referenceMonth: financialPayload.referenceMonth,
    selectedRange: financialPayload.selectedRange,
    pastThreeMonths: financialPayload.pastThreeMonths,
    currentMonth: financialPayload.currentMonth,
    statisticalNextThreeMonthsBaseline: financialPayload.nextThreeMonthsForecast,
    pipeline: financialPayload.pipeline,
  }, null, 2)}

REQUIRED JSON SCHEMA:
{
  "executiveSummary": "2-3 sentence summary of overall profit performance and 3-month outlook",
  "pastThreeMonthsInsight": "2-3 sentence analysis of the past 3 months revenue, expenses, and net profit",
  "currentMonthInsight": "1-2 sentence insight on the current month to date",
  "nextThreeMonthsForecast": [
    {
      "month": "<exact label from statisticalNextThreeMonthsBaseline>",
      "projectedRevenue": 0,
      "projectedExpense": 0,
      "projectedProfit": 0,
      "confidence": "high | medium | low",
      "rationale": "short 1 sentence reason for this month's projection"
    }
  ],
  "trend": "upward | downward | stable | no_data",
  "profitHealthScore": 0,
  "keyDrivers": ["driver 1", "driver 2", "driver 3"],
  "risks": ["risk 1", "risk 2"],
  "recommendations": ["actionable recommendation 1", "actionable recommendation 2", "actionable recommendation 3", "actionable recommendation 4"]
}`;

  const models = buildModelTryList(cfg.model);
  let lastError = 'Gemini API call failed';

  for (const model of models) {
    try {
      const { rawText } = await callGeminiGenerateContent({
        apiKey: cfg.apiKey,
        model,
        prompt,
        timeoutMs: 28000,
      });

      const parsed = extractJsonObject(rawText);
      if (!parsed || typeof parsed !== 'object') {
        lastError = `Model ${model} returned non-JSON output`;
        continue;
      }

      // Normalize fields safely so UI and PDF never crash
      const expectedForecasts = financialPayload.nextThreeMonthsForecast || [];
      const aiForecasts = Array.isArray(parsed.nextThreeMonthsForecast) && parsed.nextThreeMonthsForecast.length === 3
        ? parsed.nextThreeMonthsForecast.map((f, idx) => ({
            month: String(f.month || expectedForecasts[idx]?.label || `Month +${idx + 1}`),
            projectedRevenue: Math.max(0, Math.round(Number(f.projectedRevenue ?? expectedForecasts[idx]?.projectedRevenue ?? 0))),
            projectedExpense: Math.max(0, Math.round(Number(f.projectedExpense ?? expectedForecasts[idx]?.projectedExpense ?? 0))),
            projectedProfit: Math.round(Number(f.projectedProfit ?? (Number(f.projectedRevenue || 0) - Number(f.projectedExpense || 0)))),
            confidence: ['high', 'medium', 'low'].includes(String(f.confidence).toLowerCase())
              ? String(f.confidence).toLowerCase()
              : 'medium',
            rationale: String(f.rationale || 'AI-projected based on historical trend and open pipeline.'),
          }))
        : fallbackAnalysis.nextThreeMonthsForecast;

      const normalized = {
        executiveSummary: String(parsed.executiveSummary || fallbackAnalysis.executiveSummary),
        pastThreeMonthsInsight: String(parsed.pastThreeMonthsInsight || fallbackAnalysis.pastThreeMonthsInsight),
        currentMonthInsight: String(parsed.currentMonthInsight || fallbackAnalysis.currentMonthInsight),
        nextThreeMonthsForecast: aiForecasts,
        trend: ['upward', 'downward', 'stable', 'no_data'].includes(String(parsed.trend))
          ? String(parsed.trend)
          : fallbackAnalysis.trend,
        profitHealthScore: Math.max(0, Math.min(100, Math.round(Number(parsed.profitHealthScore ?? fallbackAnalysis.profitHealthScore)))),
        keyDrivers: Array.isArray(parsed.keyDrivers) && parsed.keyDrivers.length ? parsed.keyDrivers.map(String) : fallbackAnalysis.keyDrivers,
        risks: Array.isArray(parsed.risks) && parsed.risks.length ? parsed.risks.map(String) : fallbackAnalysis.risks,
        recommendations: Array.isArray(parsed.recommendations) && parsed.recommendations.length ? parsed.recommendations.map(String) : fallbackAnalysis.recommendations,
      };

      return {
        provider: 'gemini',
        modelUsed: model,
        geminiConfigured: true,
        geminiError: null,
        analysis: normalized,
        generatedAt: new Date().toISOString(),
      };
    } catch (err) {
      const apiMsg = err.response?.data?.error?.message || err.message || 'Unknown Gemini error';
      lastError = apiMsg;
      const status = err.response?.status;
      // Don't keep trying if API key itself is invalid
      if (status === 400 && /api key/i.test(apiMsg)) break;
    }
  }

  return {
    provider: 'statistical_fallback',
    modelUsed: 'statistical-engine',
    geminiConfigured: true,
    geminiError: lastError,
    analysis: fallbackAnalysis,
    generatedAt: new Date().toISOString(),
  };
}

function buildSocialFallbackAnalysis({ platform = 'all', timeframe = '30d', startDate, endDate, summary = {} }) {
  const f = Number(summary.activeTotal || 0);
  const engRate = Number(summary.engRate || 0);
  const isVideo = platform === 'youtube' || platform === 'tiktok';
  const periodLabel = startDate && endDate ? `${startDate} to ${endDate}` : `Last ${timeframe}`;

  return {
    executiveSummary: `Social performance summary for ${platform.toUpperCase()} (${periodLabel}): Total audience is ${f.toLocaleString()} with ${engRate}% engagement rate. Connect Gemini Pro API for live period-by-period AI insights and content updates.`,
    periodicUpdates: [
      {
        period: periodLabel,
        focus: 'Audience & Engagement Baseline',
        update: `Tracked ${f.toLocaleString()} total audience across ${platform === 'all' ? 'all connected platforms' : platform}.`,
        impact: 'medium',
      },
      {
        period: 'Upcoming Week',
        focus: 'Content Consistency',
        update: isVideo
          ? 'Publish 3-4 short-form videos/Reels and optimize thumbnails for higher click-through.'
          : 'Increase short-form video and carousel posts to 60% of your weekly schedule.',
        impact: 'high',
      },
      {
        period: 'Next 30 Days',
        focus: 'Conversion & Community',
        update: 'Reply to comments within 2 hours and add clear CTAs to convert reach into leads.',
        impact: 'high',
      },
    ],
    aiRecommendations: [
      {
        type: 'content',
        title: 'Best Content Type',
        desc: isVideo
          ? 'Videos between 8-12 minutes and vertical shorts under 45 seconds drive the highest retention.'
          : 'Reels and educational carousel posts outperform static single-image posts in organic reach.',
      },
      {
        type: 'timing',
        title: 'Optimal Posting Time',
        desc: 'Audience activity peaks on Tuesdays and Thursdays between 6:00 PM and 8:00 PM.',
      },
      {
        type: 'seo',
        title: 'Hashtag & Discovery Strategy',
        desc: 'Combine 3 broad industry tags with 5 niche Sri Lankan / B2B tags to boost organic discovery.',
      },
      {
        type: 'engagement',
        title: 'Engagement Boost',
        desc: 'Posts that ask a direct question in the first line of the caption generate higher comment velocity.',
      },
    ],
    doList: [
      'Post consistently 4-5 times per week during peak audience hours',
      'Repurpose top-performing content across Instagram, Facebook, and LinkedIn',
      'Engage with comments and DMs within 1-2 hours of publishing',
      'Include a clear call-to-action (CTA) in every caption',
    ],
    dontList: [
      'Do not post without tracking saves, shares, and watch-time retention',
      'Do not rely solely on promotional posts — follow an 80/20 value-to-promo ratio',
      'Do not neglect profile bio keywords and link tracking',
      'Do not ignore negative feedback — respond promptly and professionally',
    ],
    strategies: isVideo
      ? [
          'Batch-record 4-6 videos per session for consistent weekly publishing',
          'Use high-contrast text overlays on thumbnails and first 3-second hooks',
          'Add end-screens and pinned comments to drive traffic to services',
          'Create recurring weekly series to build subscriber habit',
        ]
      : [
          'Increase Reels/short-form video share to 60% of monthly posts',
          'Publish weekly case studies and client wins on LinkedIn and Facebook',
          'Run interactive polls and Q&A stories to boost algorithm signals',
          'Audit top-performing posts every 2 weeks and double down on winning formats',
        ],
    nextPeriodForecast: {
      projectedFollowerGrowthPct: f > 0 ? 4.5 : 0,
      projectedEngagementRate: Number((engRate > 0 ? engRate * 1.1 : 2.5).toFixed(2)),
      keyFocus: 'Consistent short-form video + rapid comment engagement',
    },
  };
}

/**
 * Generates time-based social media updates, recommendations, and forecasts via Gemini Pro API.
 */
async function analyzeSocialWithGemini({ platform = 'all', timeframe = '30d', startDate, endDate, rawData = {}, summary = {} }) {
  const cfg = await getGeminiConfig();
  const fallback = buildSocialFallbackAnalysis({ platform, timeframe, startDate, endDate, summary });

  if (!cfg.configured) {
    return {
      provider: 'statistical_fallback',
      modelUsed: 'statistical-engine',
      geminiConfigured: false,
      geminiError: 'Gemini API key is not configured yet. Showing baseline insights.',
      analysis: fallback,
      generatedAt: new Date().toISOString(),
    };
  }

  const periodLabel = startDate && endDate ? `${startDate} to ${endDate}` : `Last ${timeframe}`;
  const prompt = `You are a senior Social Media Strategist & Growth Analyst for Raxwo Pvt Ltd (a Sri Lankan software & IT services company).
Analyze the live social media metrics below for the selected platform ("${platform}") and time period ("${periodLabel}") and provide accurate, timely, actionable updates and recommendations.

IMPORTANT RULES:
- Ground your analysis strictly in the provided platform numbers (do not invent fake follower counts).
- Return strictly valid JSON matching the exact schema below.
- Keep all text concise, practical, and in plain ASCII English (no emojis, no markdown).

SOCIAL DATA:
${JSON.stringify({
    selectedPlatform: platform,
    timeframe,
    dateRange: { startDate: startDate || null, endDate: endDate || null },
    summary,
    platforms: rawData,
  }, null, 2)}

REQUIRED JSON SCHEMA:
{
  "executiveSummary": "2-3 sentence summary of social performance and momentum for the selected period",
  "periodicUpdates": [
    {
      "period": "e.g. Week 1 / Current Period / Upcoming Week",
      "focus": "short 2-4 word focus area",
      "update": "1-2 sentence concrete update or action for this time window",
      "impact": "high | medium | low"
    }
  ],
  "aiRecommendations": [
    { "type": "content", "title": "Best Content Type", "desc": "1-2 sentence advice" },
    { "type": "timing", "title": "Optimal Posting Time", "desc": "1-2 sentence advice" },
    { "type": "seo", "title": "Hashtag & Discovery Strategy", "desc": "1-2 sentence advice" },
    { "type": "engagement", "title": "Engagement Boost", "desc": "1-2 sentence advice" }
  ],
  "doList": ["do 1", "do 2", "do 3", "do 4"],
  "dontList": ["dont 1", "dont 2", "dont 3", "dont 4"],
  "strategies": ["strategy 1", "strategy 2", "strategy 3", "strategy 4"],
  "nextPeriodForecast": {
    "projectedFollowerGrowthPct": 0,
    "projectedEngagementRate": 0,
    "keyFocus": "short 1 sentence focus for next period"
  }
}`;

  const models = buildModelTryList(cfg.model);
  let lastError = 'Gemini API call failed';

  for (const model of models) {
    try {
      const { rawText } = await callGeminiGenerateContent({
        apiKey: cfg.apiKey,
        model,
        prompt,
        timeoutMs: 28000,
      });

      const parsed = extractJsonObject(rawText);
      if (!parsed || typeof parsed !== 'object') {
        lastError = `Model ${model} returned non-JSON output`;
        continue;
      }

      const normalized = {
        executiveSummary: String(parsed.executiveSummary || fallback.executiveSummary),
        periodicUpdates: Array.isArray(parsed.periodicUpdates) && parsed.periodicUpdates.length
          ? parsed.periodicUpdates.map((u) => ({
              period: String(u.period || periodLabel),
              focus: String(u.focus || 'Growth Update'),
              update: String(u.update || ''),
              impact: ['high', 'medium', 'low'].includes(String(u.impact).toLowerCase()) ? String(u.impact).toLowerCase() : 'medium',
            }))
          : fallback.periodicUpdates,
        aiRecommendations: Array.isArray(parsed.aiRecommendations) && parsed.aiRecommendations.length
          ? parsed.aiRecommendations.map((r, i) => ({
              type: ['content', 'timing', 'seo', 'engagement'].includes(String(r.type)) ? String(r.type) : (fallback.aiRecommendations[i]?.type || 'content'),
              title: String(r.title || fallback.aiRecommendations[i]?.title || 'Insight'),
              desc: String(r.desc || ''),
            }))
          : fallback.aiRecommendations,
        doList: Array.isArray(parsed.doList) && parsed.doList.length ? parsed.doList.map(String) : fallback.doList,
        dontList: Array.isArray(parsed.dontList) && parsed.dontList.length ? parsed.dontList.map(String) : fallback.dontList,
        strategies: Array.isArray(parsed.strategies) && parsed.strategies.length ? parsed.strategies.map(String) : fallback.strategies,
        nextPeriodForecast: {
          projectedFollowerGrowthPct: Number(parsed.nextPeriodForecast?.projectedFollowerGrowthPct ?? fallback.nextPeriodForecast.projectedFollowerGrowthPct),
          projectedEngagementRate: Number(parsed.nextPeriodForecast?.projectedEngagementRate ?? fallback.nextPeriodForecast.projectedEngagementRate),
          keyFocus: String(parsed.nextPeriodForecast?.keyFocus || fallback.nextPeriodForecast.keyFocus),
        },
      };

      return {
        provider: 'gemini',
        modelUsed: model,
        geminiConfigured: true,
        geminiError: null,
        analysis: normalized,
        generatedAt: new Date().toISOString(),
      };
    } catch (err) {
      const apiMsg = err.response?.data?.error?.message || err.message || 'Unknown Gemini error';
      lastError = apiMsg;
      const status = err.response?.status;
      if (status === 400 && /api key/i.test(apiMsg)) break;
    }
  }

  return {
    provider: 'statistical_fallback',
    modelUsed: 'statistical-engine',
    geminiConfigured: true,
    geminiError: lastError,
    analysis: fallback,
    generatedAt: new Date().toISOString(),
  };
}

function buildDomainFallback({ domainType, contextData = {} }) {
  const domainTitles = {
    website: 'Website SEO & Performance',
    social: `Social Media (${contextData.platform || 'Multi-Platform'})`,
    marketing: `Marketing & Campaign (${contextData.platform || 'Multi-Channel'})`,
    suggestions: 'Overall Business & Digital Growth',
  };
  const label = domainTitles[domainType] || 'AI Domain';

  if (domainType === 'website') {
    const seo = Number(contextData.seoScore || 0);
    const speed = Number(contextData.speedScore || 0);
    return {
      executiveSummary: `Baseline ${label} assessment for ${contextData.domain || 'your website'}: SEO score is ${seo}/100 and speed score is ${speed}/100. Connect Gemini Pro API for deep URL-specific traffic and conversion predictions.`,
      whatWillHappenNext: [
        { timeframe: 'Next 30 Days', prediction: seo < 75 ? 'Organic search impressions may remain flat until missing meta tags and heading hierarchy are fixed.' : 'Strong technical SEO baseline will support steady organic crawl indexing.', confidence: 'medium' },
        { timeframe: 'Next 60 Days', prediction: speed < 70 ? 'Higher mobile bounce rates are likely if page load time is not optimized.' : 'Good load speed will help retain mobile visitors.', confidence: 'medium' },
        { timeframe: 'Next 90 Days', prediction: 'Consistent on-page optimization and fresh service landing pages can lift qualified inbound leads.', confidence: 'low' },
      ],
      whatYouShouldDoNext: [
        { priority: 'high', timeline: 'This Week', action: 'Fix missing meta descriptions, H1/H2 structure, and image alt attributes flagged in the audit.', expectedImpact: 'Higher search click-through rate' },
        { priority: 'high', timeline: 'Next 2 Weeks', action: 'Compress images to WebP and enable caching to improve mobile speed score.', expectedImpact: 'Lower bounce rate' },
        { priority: 'medium', timeline: 'Next 30 Days', action: 'Add clear inquiry CTAs and structured schema markup on key service pages.', expectedImpact: 'More client inquiries' },
      ],
      keyRisks: [
        'Unoptimized metadata and slow mobile pages reduce Google ranking visibility.',
        'Connect Gemini Pro API for tailored competitive SEO forecasting.',
      ],
    };
  }

  return {
    executiveSummary: `Baseline ${label} forecast based on your current platform metrics. Connect Gemini Pro API for tailored predictions on what will happen next and a prioritized action roadmap.`,
    whatWillHappenNext: [
      { timeframe: 'Next 30 Days', prediction: 'Audience growth and engagement will track your current posting cadence and response speed.', confidence: 'medium' },
      { timeframe: 'Next 60 Days', prediction: 'Short-form video and interactive formats will drive the majority of organic reach.', confidence: 'medium' },
      { timeframe: 'Next 90 Days', prediction: 'Consistent cross-channel funnels can convert engaged followers into recurring client leads.', confidence: 'low' },
    ],
    whatYouShouldDoNext: [
      { priority: 'high', timeline: 'This Week', action: 'Audit your top 5 performing posts/campaigns and schedule 3-5 similar high-retention pieces.', expectedImpact: '+15-25% organic reach' },
      { priority: 'high', timeline: 'Next 2 Weeks', action: 'Set up rapid comment/DM follow-ups and clear lead-capture CTAs.', expectedImpact: 'Higher lead conversion' },
      { priority: 'medium', timeline: 'Next 30 Days', action: 'Reallocate effort toward the highest-engagement platform identified in your metrics.', expectedImpact: 'Better ROI on time & ad spend' },
    ],
    keyRisks: [
      'Irregular posting or slow audience replies can reduce algorithmic reach.',
      'Connect Gemini Pro API for live, data-backed predictions.',
    ],
  };
}

/**
 * Generates Gemini Pro predictions ("What Will Happen Next") and prioritized action plans
 * ("What You Should Do Next") for Website, Social, Marketing, and Overall AI Suggestions tabs.
 */
async function analyzeDomainWithGemini({ domainType = 'suggestions', contextData = {} }) {
  const validTypes = ['website', 'social', 'marketing', 'suggestions'];
  const type = validTypes.includes(domainType) ? domainType : 'suggestions';
  const cfg = await getGeminiConfig();
  const fallback = buildDomainFallback({ domainType: type, contextData });

  if (!cfg.configured) {
    return {
      provider: 'statistical_fallback',
      modelUsed: 'statistical-engine',
      geminiConfigured: false,
      geminiError: 'Gemini API key is not configured yet. Showing baseline predictions.',
      analysis: fallback,
      generatedAt: new Date().toISOString(),
    };
  }

  const domainRole = {
    website: 'Senior Technical SEO, Web Performance & Conversion Strategist',
    social: 'Senior Social Media Growth Analyst',
    marketing: 'Senior Digital Marketing & Performance Director',
    suggestions: 'Chief Digital & Business Growth Strategist for Raxwo Pvt Ltd (Sri Lankan IT & software company)',
  }[type];

  const prompt = `You are a ${domainRole}.
Analyze the real diagnostic/performance data below for the "${type.toUpperCase()}" domain and provide:
1) Accurate forward-looking predictions ("whatWillHappenNext") for the next 30, 60, and 90 days.
2) A concrete, prioritized action plan ("whatYouShouldDoNext") explaining exactly what should be done next.

IMPORTANT RULES:
- Ground every prediction and action strictly in the provided data.
- Return strictly valid JSON matching the exact schema below.
- Keep all text concise, practical, and in plain ASCII English (no emojis, no markdown).

DATA:
${JSON.stringify(contextData || {}, null, 2)}

REQUIRED JSON SCHEMA:
{
  "executiveSummary": "2-3 sentence summary of current state and outlook",
  "whatWillHappenNext": [
    { "timeframe": "Next 30 Days", "prediction": "1-2 sentence prediction", "confidence": "high | medium | low" },
    { "timeframe": "Next 60 Days", "prediction": "1-2 sentence prediction", "confidence": "high | medium | low" },
    { "timeframe": "Next 90 Days", "prediction": "1-2 sentence prediction", "confidence": "high | medium | low" }
  ],
  "whatYouShouldDoNext": [
    { "priority": "high | medium | low", "timeline": "This Week | Next 2 Weeks | Next 30 Days", "action": "specific action to take", "expectedImpact": "short expected outcome" }
  ],
  "keyRisks": ["risk 1", "risk 2"]
}`;

  const models = buildModelTryList(cfg.model);
  let lastError = 'Gemini API call failed';

  for (const model of models) {
    try {
      const { rawText } = await callGeminiGenerateContent({
        apiKey: cfg.apiKey,
        model,
        prompt,
        timeoutMs: 28000,
      });

      const parsed = extractJsonObject(rawText);
      if (!parsed || typeof parsed !== 'object') {
        lastError = `Model ${model} returned non-JSON output`;
        continue;
      }

      const normalized = {
        executiveSummary: String(parsed.executiveSummary || fallback.executiveSummary),
        whatWillHappenNext: Array.isArray(parsed.whatWillHappenNext) && parsed.whatWillHappenNext.length
          ? parsed.whatWillHappenNext.map((p, i) => ({
              timeframe: String(p.timeframe || fallback.whatWillHappenNext[i]?.timeframe || 'Next 30 Days'),
              prediction: String(p.prediction || ''),
              confidence: ['high', 'medium', 'low'].includes(String(p.confidence).toLowerCase()) ? String(p.confidence).toLowerCase() : 'medium',
            }))
          : fallback.whatWillHappenNext,
        whatYouShouldDoNext: Array.isArray(parsed.whatYouShouldDoNext) && parsed.whatYouShouldDoNext.length
          ? parsed.whatYouShouldDoNext.map((a) => ({
              priority: ['high', 'medium', 'low'].includes(String(a.priority).toLowerCase()) ? String(a.priority).toLowerCase() : 'medium',
              timeline: String(a.timeline || 'This Week'),
              action: String(a.action || ''),
              expectedImpact: String(a.expectedImpact || 'Improved performance'),
            }))
          : fallback.whatYouShouldDoNext,
        keyRisks: Array.isArray(parsed.keyRisks) && parsed.keyRisks.length ? parsed.keyRisks.map(String) : fallback.keyRisks,
      };

      return {
        provider: 'gemini',
        modelUsed: model,
        geminiConfigured: true,
        geminiError: null,
        analysis: normalized,
        generatedAt: new Date().toISOString(),
      };
    } catch (err) {
      const apiMsg = err.response?.data?.error?.message || err.message || 'Unknown Gemini error';
      lastError = apiMsg;
      const status = err.response?.status;
      if (status === 400 && /api key/i.test(apiMsg)) break;
    }
  }

  return {
    provider: 'statistical_fallback',
    modelUsed: 'statistical-engine',
    geminiConfigured: true,
    geminiError: lastError,
    analysis: fallback,
    generatedAt: new Date().toISOString(),
  };
}

module.exports = {
  getGeminiConfig,
  testGeminiApiKey,
  analyzeProfitWithGemini,
  analyzeSocialWithGemini,
  analyzeDomainWithGemini,
  maskKey,
};
