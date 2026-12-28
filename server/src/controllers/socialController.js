const { fetchSocialPlatformData, missingPlatforms } = require('../utils/socialPlatformFetch');
const { analyzeSocialWithGemini, getGeminiConfig } = require('../services/geminiService');

async function respondWithPlatformData(req, res, next) {
  try {
    const credentials = req.body?.credentials || req.query?.credentials
      ? (typeof req.body?.credentials === 'object' ? req.body.credentials : {})
      : {};

    const missing = missingPlatforms(credentials);
    if (missing.length === 5) {
      console.warn('[social-analytics] No platform credentials (env or manual):', missing.join(', '));
    }

    const { data, meta } = await fetchSocialPlatformData(credentials);

    res.json({
      success: true,
      data,
      meta: {
        ...meta,
        warnings: missing.length && meta.connectedPlatforms === 0
          ? missing.map((p) => `${p}: add server env vars or enter API keys in AI Analyzer`)
          : undefined,
      },
    });
  } catch (err) {
    console.error('[social-analytics] Unexpected error:', err.message);
    next(err);
  }
}

exports.getSocialAnalytics = respondWithPlatformData;
exports.postSocialAnalytics = respondWithPlatformData;

// @desc    Run Gemini Pro AI time-based social media updates & analysis
// @route   POST /api/platform-data/ai-analysis
exports.runSocialAiAnalysis = async (req, res, next) => {
  try {
    const {
      platform = 'all',
      timeframe = '30d',
      startDate,
      endDate,
      credentials = {},
      summary = {},
    } = req.body || {};

    const { data } = await fetchSocialPlatformData(
      typeof credentials === 'object' && credentials ? credentials : {}
    );

    const [aiResult, geminiCfg] = await Promise.all([
      analyzeSocialWithGemini({
        platform,
        timeframe,
        startDate,
        endDate,
        rawData: data,
        summary,
      }),
      getGeminiConfig(),
    ]);

    res.json({
      success: true,
      platform,
      period: { timeframe, startDate: startDate || null, endDate: endDate || null },
      geminiStatus: {
        configured: geminiCfg.configured,
        model: geminiCfg.model,
        maskedKey: geminiCfg.maskedKey,
        source: geminiCfg.source,
      },
      ai: aiResult,
    });
  } catch (err) {
    console.error('[social-ai-analysis] failed:', err.message);
    next(err);
  }
};
