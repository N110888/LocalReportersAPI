import { getEnv } from '../config/env';
import { NEWS_CATEGORIES, type NewsCategory } from '../constants/categories';
import type { UserRole } from '../constants/roles';
import {
  JournalistProfile,
  NewsSubmission,
  SubmissionRecipient
} from '../models';
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError
} from '../utils/errors';

export interface LeadTriageResult {
  provider: 'heuristic' | 'gemini';
  suggestedCategory: NewsCategory;
  summary: string;
  keyClaimsToVerify: string[];
  verificationChecklist: string[];
  disclaimer: string;
}

const EDITORIAL_DISCLAIMER =
  'AI-assisted triage only; citizen submissions remain unverified leads and journalists are solely responsible for independent verification and editorial decisions.';

const CATEGORY_KEYWORDS: Array<{ category: NewsCategory; keywords: string[] }> = [
  { category: 'crime', keywords: ['police', 'theft', 'robbery', 'assault', 'fir', 'arrest', 'fraud'] },
  { category: 'agriculture', keywords: ['crop', 'farmer', 'paddy', 'irrigation', 'fertilizer', 'msp'] },
  { category: 'education', keywords: ['school', 'college', 'teacher', 'exam', 'student', 'university'] },
  { category: 'health', keywords: ['hospital', 'clinic', 'doctor', 'ambulance', 'medicine', 'outbreak'] },
  { category: 'civic_issues', keywords: ['water', 'road', 'drainage', 'streetlight', 'power', 'garbage', 'traffic', 'pipeline', 'municipal', 'pumping'] },
  { category: 'politics', keywords: ['election', 'minister', 'mla', 'mp', 'assembly', 'party', 'rally'] },
  { category: 'business', keywords: ['market', 'industry', 'bank', 'trade', 'factory', 'loan'] },
  { category: 'environment', keywords: ['pollution', 'river', 'forest', 'flood', 'dumping', 'mining'] },
  { category: 'sports', keywords: ['cricket', 'tournament', 'stadium', 'athlete', 'match'] },
  { category: 'culture', keywords: ['festival', 'temple', 'heritage', 'arts', 'tradition'] }
];

function runHeuristicTriage(title: string, description: string): LeadTriageResult {
  const combined = `${title} ${description}`.toLowerCase();

  let suggestedCategory: NewsCategory = 'civic_issues';
  let bestHits = 0;
  for (const entry of CATEGORY_KEYWORDS) {
    const hits = entry.keywords.reduce(
      (acc, kw) => (combined.includes(kw) ? acc + 1 : acc),
      0
    );
    if (hits > bestHits) {
      bestHits = hits;
      suggestedCategory = entry.category;
    }
  }

  const sentences = description
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const summary =
    sentences.slice(0, 2).join(' ').slice(0, 280) ||
    `${title.trim()}: ${description.trim().slice(0, 180)}`;

  const keyClaimsToVerify = [
    `Confirm exact incident location and timeline mentioned in "${title.trim()}"`,
    ...(sentences[0] ? [`Verify primary claim: "${sentences[0].slice(0, 140)}"`] : []),
    'Cross-check any named officials, institutions, or affected public services'
  ];

  const verificationChecklist = [
    'Independently visit or contact on-ground witnesses in the locality',
    'Verify authenticity and timestamps of any attached photos, videos, or PDFs',
    'Seek official response or right-of-reply before editorial publication',
    'Protect confidential source identity if source restricted contact'
  ];

  return {
    provider: 'heuristic',
    suggestedCategory,
    summary,
    keyClaimsToVerify,
    verificationChecklist,
    disclaimer: EDITORIAL_DISCLAIMER
  };
}

async function runGeminiTriage(
  title: string,
  description: string,
  apiKey: string,
  model: string
): Promise<LeadTriageResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const prompt = [
      'You are an editorial triage assistant for local journalists. Do NOT write a publishable news article.',
      `Return strict JSON with keys: suggestedCategory (one of ${NEWS_CATEGORIES.join(', ')}), summary (<= 250 chars), keyClaimsToVerify (array of 2-4 concise strings), verificationChecklist (array of 3-4 concise strings).`,
      `Title: ${title}`,
      `Description: ${description}`
    ].join('\n');

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json' }
      }),
      signal: controller.signal
    });

    if (!response.ok) {
      return runHeuristicTriage(title, description);
    }

    const payload = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return runHeuristicTriage(title, description);
    }

    const parsed = JSON.parse(rawText) as Partial<LeadTriageResult>;
    const validCat = NEWS_CATEGORIES.includes(parsed.suggestedCategory as NewsCategory)
      ? (parsed.suggestedCategory as NewsCategory)
      : 'civic_issues';

    return {
      provider: 'gemini',
      suggestedCategory: validCat,
      summary: String(parsed.summary || '').slice(0, 300) || title,
      keyClaimsToVerify: Array.isArray(parsed.keyClaimsToVerify)
        ? parsed.keyClaimsToVerify.slice(0, 5).map(String)
        : [],
      verificationChecklist: Array.isArray(parsed.verificationChecklist)
        ? parsed.verificationChecklist.slice(0, 5).map(String)
        : [],
      disclaimer: EDITORIAL_DISCLAIMER
    };
  } catch {
    return runHeuristicTriage(title, description);
  } finally {
    clearTimeout(timer);
  }
}

export async function triageNewsLead(
  userId: string,
  userRole: UserRole,
  input: { submissionId?: string; title?: string; description?: string }
): Promise<LeadTriageResult> {
  if (!['journalist', 'admin', 'org_admin'].includes(userRole)) {
    throw new ForbiddenError(
      'AI triage tools are restricted to journalists and administrators',
      'ROLE_FORBIDDEN'
    );
  }

  let title = input.title?.trim() ?? '';
  let description = input.description?.trim() ?? '';

  if (input.submissionId) {
    const submission = await NewsSubmission.findById(input.submissionId)
      .select('title description')
      .lean();
    if (!submission) {
      throw new NotFoundError('Submission not found', 'SUBMISSION_NOT_FOUND');
    }

    if (userRole === 'journalist') {
      const profile = await JournalistProfile.findOne({
        userId,
        registrationStatus: 'approved'
      })
        .select('_id')
        .lean();
      if (!profile) {
        throw new ForbiddenError('Approved journalist profile required', 'FORBIDDEN');
      }
      const isRecipient = await SubmissionRecipient.exists({
        submissionId: submission._id,
        journalistProfileId: profile._id
      });
      if (!isRecipient) {
        throw new ForbiddenError(
          'You are not an assigned recipient for this submission',
          'SUBMISSION_FORBIDDEN'
        );
      }
    }

    title = submission.title;
    description = submission.description;
  }

  if (!title || !description) {
    throw new BadRequestError(
      'Provide either submissionId or both title and description',
      'TRIAGE_INPUT_REQUIRED'
    );
  }

  const env = getEnv();
  if (env.AI_PROVIDER_MODE === 'gemini' && env.GEMINI_API_KEY.trim()) {
    return runGeminiTriage(title, description, env.GEMINI_API_KEY, env.GEMINI_MODEL);
  }

  return runHeuristicTriage(title, description);
}
