import "dotenv/config";
import express from "express";
import compression from "compression";
import { gzipSync } from "zlib";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_CATEGORY_IDS = [
  "General",
  "Greetings",
  "Travel",
  "Dining",
  "Business",
  "Shopping",
  "Emergency",
  "Technical",
];

const DEFAULT_CATEGORY_GUIDE = [
  "- Travel: flights, trips, hotels, directions, transport, bookings, movement or stay.",
  "- Business: work, meetings, clients, emails, deadlines, projects, finance.",
  "- Dining: food, restaurants, recipes, coffee, meals, ordering.",
  "- Emergency: urgent medical issues, injuries, safety threats, police, hospital, urgent help.",
  "- Greetings: hello, introductions, well wishes, small talk, social check-ins.",
  "- Technical: software, code, computers, phones, internet, engineering, repairs, equipment.",
  "- Shopping: buying items, groceries, prices, stores, orders, retail.",
  "- General: everyday thoughts, reminders, personal notes that do not clearly fit above.",
].join("\n");

const ALLOWED_TTS_VOICES = new Set(["Kore", "Zephyr", "Puck", "Charon", "Fenrir"]);
let ttsCooldownUntil = 0;

// Module-scope Gemini clients (default + dedicated v1beta for audio models)
const sharedAi = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    })
  : null;

const audioAi = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: "v1beta",
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    })
  : null;

function sanitizeStringList(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim().slice(0, maxLen))
        .filter(Boolean)
    )
  ).slice(0, maxItems);
}

function buildCategoryList(customCategories: unknown): { list: string[]; custom: string[] } {
  const custom = sanitizeStringList(customCategories, 50, 60);
  const list = Array.from(new Set([...DEFAULT_CATEGORY_IDS, ...custom]));
  return { list, custom };
}

function resolveCanonicalCategory(rawCategory: unknown, allowed: string[]): string {
  if (typeof rawCategory !== "string") return "General";
  const cleaned = rawCategory.trim().toLowerCase();
  const exact = allowed.find((c) => c.toLowerCase() === cleaned);
  if (exact) return exact;
  const partial = allowed.find(
    (c) => cleaned.includes(c.toLowerCase()) || c.toLowerCase().includes(cleaned)
  );
  return partial || "General";
}

function mapLanguageToBcp47(langName: unknown): string {
  const cleaned = typeof langName === "string" ? langName.trim().toLowerCase() : "";
  if (cleaned === "urdu" || cleaned === "ur") return "ur-PK";
  if (cleaned === "italian" || cleaned === "it") return "it-IT";
  if (cleaned === "pashto" || cleaned === "ps") return "ps-AF";
  return "en-US";
}

function containsDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

async function convertDevanagariToUrdu(text: string): Promise<string> {
  if (!sharedAi || !containsDevanagari(text)) return text;
  try {
    const conversion = await sharedAi.interactions.create({
      model: "gemini-helium",
      input: `Convert the following text from Devanagari (Hindi) script directly into proper Urdu Perso-Arabic script (اردو). Keep the EXACT spoken words and meaning (do NOT translate into English or another language). Output ONLY the Urdu script text.\n\nText:\n"""${text}"""`,
      generation_config: {
        thinking_level: "minimal",
      },
      store: false,
    });
    const converted = conversion.output_text?.trim();
    return converted ? converted.slice(0, 4999) : text;
  } catch (err) {
    console.warn("Devanagari-to-Urdu conversion failed:", err);
    return text;
  }
}

function buildPolishSchema(allowed: string[]) {
  return {
    type: "object" as const,
    properties: {
      text: {
        type: "string" as const,
        description:
          "The cleaned note text in the exact original spoken language and proper script (never translated, never Hindi Devanagari).",
      },
      detectedLanguage: {
        type: "string" as const,
        description:
          "Spoken language name: English, Urdu, Italian, or Pashto (never Hindi for Urdu speech).",
      },
      category: {
        type: "string" as const,
        description: `The single best matching category chosen strictly from: ${allowed.join(", ")}.`,
      },
    },
    required: ["text", "detectedLanguage", "category"],
  };
}

function getApiErrorStatusAndMessage(err: unknown): { status: number; message: string } {
  const e = err as { status?: number; message?: string } | undefined;
  const status = typeof e?.status === "number" && e.status >= 400 && e.status < 600 ? e.status : 500;
  const raw = typeof e?.message === "string" ? e.message : "Failed to process request with AI.";
  return { status, message: raw };
}

async function runPolishAndCategorize(body: Record<string, unknown>) {
  if (!sharedAi) {
    throw Object.assign(new Error("API key is not configured. Check Settings > Secrets."), {
      status: 500,
    });
  }

  const rawText = typeof body?.text === "string" ? body.text.trim() : "";
  if (!rawText) {
    throw Object.assign(new Error("Note text is required."), { status: 400 });
  }

  const trimmedText = rawText.slice(0, 4999);
  const hasDevanagari = containsDevanagari(trimmedText);
  const safeLang =
    typeof body?.spokenLanguage === "string" && body.spokenLanguage.trim()
      ? body.spokenLanguage.trim().slice(0, 40)
      : "Auto-Detect";
  const cleanupEnabled = body?.cleanupEnabled !== false;
  const vocabulary = sanitizeStringList(body?.customVocabulary, 100, 60);
  const { list: allowedCategories, custom } = buildCategoryList(body?.customCategories);

  const customGuide =
    custom.length > 0
      ? `\nCustom user categories (prefer these when relevant): ${custom.join(", ")}`
      : "";
  const vocabHint =
    vocabulary.length > 0
      ? `\nCustom vocabulary (use these exact spellings if matching words/names appear): ${vocabulary.join(", ")}`
      : "";
  const langHint = hasDevanagari
    ? 'The input mistakenly contains Hindi/Devanagari script. This app uses Urdu (NOT Hindi). Convert it strictly into proper Urdu Perso-Arabic script (اردو) and return detectedLanguage as "Urdu".'
    : safeLang === "Auto-Detect" || safeLang.toLowerCase() === "auto"
    ? "Identify the language of the note (commonly English, Urdu, Italian, or Pashto). Never classify Urdu speech as Hindi."
    : `The user selected ${safeLang}; confirm it unless the text is clearly in another supported language (English, Urdu, Italian, or Pashto).`;

  const scriptGuard = `CRITICAL SCRIPT RULE:
- NEVER output Hindi/Devanagari script (देवनागरी/हिन्दी) or Roman Urdu.
- Urdu MUST always be written in authentic Urdu Perso-Arabic script (اردو — e.g., سلام، میرا نام، میں آپ کو ابھی کال کرتا ہوں).
- Pashto MUST always be written in authentic Pashto Perso-Arabic script (پښتو — using پ، چ، ځ، څ، ړ، ښ، ڼ، گ، ی).
- Keep English in English and Italian in Italian.`;

  const cleanupInstructions = cleanupEnabled
    ? `1. Lightly clean up the note in the EXACT same spoken language and proper native script (NEVER translate):
   - If the text contains Devanagari/Hindi script, convert it accurately word-for-word into proper Urdu Perso-Arabic script (اردو).
   - Remove filler words and hesitations (e.g., "um", "uh", "like", "er", or spoken equivalents).
   - Resolve obvious spoken self-corrections (e.g., "at 5 no wait 6" -> "at 6").
   - Fix punctuation and capitalization while preserving natural meaning and tone.
   - Apply any matching custom vocabulary spellings accurately.
   - If the text is already clean and in the right script, keep it nearly verbatim.`
    : hasDevanagari
    ? `1. Convert the Devanagari/Hindi script accurately word-for-word into proper Urdu Perso-Arabic script (اردو) without translating or rewriting.`
    : `1. Return the exact original note text verbatim without rewriting or translating (only fix obvious spacing if needed).`;

  const prompt = `You are a fast voice-to-notes editor and categorizer.
IMPORTANT: NEVER translate the note into another language.
${scriptGuard}
${langHint}${vocabHint}

Instructions:
${cleanupInstructions}
2. Return the detected spoken language name in "detectedLanguage" (strictly "English", "Urdu", "Italian", or "Pashto" when applicable — never "Hindi").
3. Pick the single best matching "category" from this exact list:
${DEFAULT_CATEGORY_GUIDE}${customGuide}

Note:
"""${trimmedText}"""

Return ONLY valid JSON matching the schema.`;

  const interaction = await sharedAi.interactions.create({
    model: "gemini-helium",
    input: prompt,
    generation_config: {
      thinking_level: "minimal",
    },
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: buildPolishSchema(allowedCategories),
    },
    store: false,
  });

  const output = interaction.output_text?.trim() || "";
  if (!output) {
    throw Object.assign(new Error("No response returned from AI editor."), { status: 502 });
  }

  const parsed = JSON.parse(output);
  let finalText =
    (cleanupEnabled || hasDevanagari) && typeof parsed?.text === "string" && parsed.text.trim()
      ? parsed.text.trim().slice(0, 4999)
      : trimmedText;

  if (containsDevanagari(finalText)) {
    finalText = await convertDevanagariToUrdu(finalText);
  }

  const parsedLang =
    typeof parsed?.detectedLanguage === "string" && parsed.detectedLanguage.trim()
      ? parsed.detectedLanguage.trim().slice(0, 60)
      : safeLang === "Auto-Detect"
      ? "Detected"
      : safeLang;
  const resolvedLang =
    hasDevanagari || parsedLang.toLowerCase() === "hindi" ? "Urdu" : parsedLang;

  return {
    text: finalText,
    detectedLanguage: resolvedLang,
    category: resolveCanonicalCategory(parsed?.category, allowedCategories),
  };
}

function parseMetaHeader(headerValue: unknown): Record<string, unknown> {
  if (typeof headerValue !== "string" || !headerValue.trim()) return {};
  try {
    return JSON.parse(decodeURIComponent(headerValue)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Global gzip compression for JSON APIs and static assets (skips /api/notes/tts which manages gzip itself)
  app.use(
    compression({
      threshold: 512,
      filter: (req, res) => {
        if (req.path === "/api/notes/tts") return false;
        return compression.filter(req, res);
      },
    })
  );

  app.use(express.json({ limit: "2mb" }));

  // Health check
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", env: process.env.NODE_ENV });
  });

  // Stage 1: Fast dedicated STT via gemini-3.5-transcribe (accepts raw binary audio to avoid +33% base64 upload bloat)
  app.post(
    "/api/notes/transcribe",
    express.raw({
      type: ["audio/*", "application/octet-stream"],
      limit: "15mb",
    }),
    async (req, res) => {
      if (!audioAi) {
        res.status(500).json({ error: "API key is not configured. Check Settings > Secrets." });
        return;
      }

      if (!Buffer.isBuffer(req.body) || req.body.length < 16) {
        res.status(400).json({ error: "Missing or invalid audio data." });
        return;
      }

      const meta = parseMetaHeader(req.headers["x-note-meta"]);
      const rawMime =
        typeof meta.mimeType === "string" && meta.mimeType.trim()
          ? meta.mimeType
          : typeof req.headers["content-type"] === "string"
          ? req.headers["content-type"]
          : "audio/webm";
      const normalizedMimeType = rawMime.split(";")[0].trim() || "audio/webm";
      const safeLang =
        typeof meta.spokenLanguage === "string" && meta.spokenLanguage.trim()
          ? meta.spokenLanguage.trim().slice(0, 40)
          : "Auto-Detect";
      const vocabulary = sanitizeStringList(meta.customVocabulary, 100, 60);

      const langKey = safeLang.toLowerCase();
      const langHint =
        safeLang === "Auto-Detect" || langKey === "auto"
          ? "The speaker speaks ONLY English, Urdu (اردو), Italian, or Pashto (پښتو). CRITICAL: If the speech is Urdu or sounds similar to Hindi/Hindustani, ALWAYS transcribe it in Urdu Perso-Arabic script (اردو — e.g., سلام، میرا نام، میں جا رہا ہوں). NEVER output Hindi Devanagari script (देवनागरी/हिन्दी) and NEVER output Roman Urdu. For Pashto, ALWAYS use Pashto Perso-Arabic script (پښتو — using پ، چ، ځ، څ، ړ، ښ، ڼ، گ، ی). Do not translate."
          : langKey === "urdu"
          ? "Transcribe strictly in Urdu using the Perso-Arabic Urdu script (اردو — e.g., سلام، میں، آپ، شکریہ). CRITICAL: NEVER output Hindi Devanagari script (देवनागरी/हिन्दी) and NEVER output Roman Urdu. Do not translate."
          : langKey === "pashto"
          ? "Transcribe strictly in Pashto using the Pashto Perso-Arabic script (پښتو — including پ، چ، ځ، څ، ړ، ښ، ڼ، گ، ی). CRITICAL: NEVER output Hindi Devanagari script and NEVER output Roman Pashto. Do not translate."
          : `Transcribe strictly in ${safeLang} using standard Latin script. Do not translate.`;
      const vocabHint =
        vocabulary.length > 0 ? ` Useful names/terms to spell accurately: ${vocabulary.join(", ")}.` : "";

      const base64Audio = req.body.toString("base64");

      try {
        const interaction = await audioAi.interactions.create({
          model: "gemini-3.5-transcribe",
          input: [
            {
              type: "audio",
              data: base64Audio,
              mime_type: normalizedMimeType,
            },
            {
              type: "text",
              text: `Transcribe this audio accurately. ${langHint}${vocabHint} Output only the transcribed text.`,
            },
          ],
          store: false,
        });

        let transcribedText = interaction.output_text?.trim() || "";
        if (!transcribedText) {
          res.status(422).json({ error: "Could not detect speech in that recording. Please try again." });
          return;
        }

        if (containsDevanagari(transcribedText)) {
          transcribedText = await convertDevanagariToUrdu(transcribedText);
        }

        res.json({ text: transcribedText.slice(0, 4999) });
      } catch (err) {
        console.error("Transcribe error:", err);
        const { status, message } = getApiErrorStatusAndMessage(err);
        res.status(status).json({ error: message });
      }
    }
  );

  // Stage 2: Fast Wispr-style cleanup, Urdu script guard, language detection, and categorization
  app.post("/api/notes/polish", async (req, res) => {
    try {
      const result = await runPolishAndCategorize(req.body ?? {});
      res.json(result);
    } catch (err) {
      console.error("Polish error:", err);
      const { status, message } = getApiErrorStatusAndMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/notes/categorize", async (req, res) => {
    try {
      const result = await runPolishAndCategorize(req.body ?? {});
      res.json(result);
    } catch (err) {
      console.error("Categorize error:", err);
      const { status, message } = getApiErrorStatusAndMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // Natural neural TTS playback using gemini-3.8-flash-lite-tts (raw binary WAV + optional gzip + 429 cooldown)
  app.post("/api/notes/tts", async (req, res) => {
    if (!audioAi) {
      res.status(500).json({ error: "API key is not configured. Check Settings > Secrets." });
      return;
    }

    if (Date.now() < ttsCooldownUntil) {
      res.status(429).json({
        error: "Daily AI voice limit reached. Using device voice instead.",
        code: "rate_limit",
      });
      return;
    }

    const { text, language, voice } = req.body ?? {};
    const trimmedText = typeof text === "string" ? text.trim().slice(0, 2000) : "";
    if (!trimmedText) {
      res.status(400).json({ error: "Text is required for audio playback." });
      return;
    }

    const safeVoice =
      typeof voice === "string" && ALLOWED_TTS_VOICES.has(voice) ? voice : "Kore";
    const bcp47 = mapLanguageToBcp47(language);

    try {
      const interaction = await audioAi.interactions.create({
        model: "gemini-3.8-flash-lite-tts",
        input: [
          {
            type: "text",
            text: trimmedText,
            annotations: [
              {
                type: "speech_metadata",
                style: "Natural, warm, clear, human-like reading pace",
              },
            ],
          },
        ],
        response_format: { type: "audio" },
        generation_config: {
          speech_config: [
            {
              language: bcp47,
              voice: safeVoice,
            },
          ],
        },
        store: false,
      });

      const audio = interaction.output_audio;
      if (!audio?.data) {
        res.status(502).json({ error: "No audio returned from voice engine." });
        return;
      }

      ttsCooldownUntil = 0;
      const wavBuffer = Buffer.from(audio.data, "base64");
      const mimeType = audio.mime_type || "audio/wav";
      const acceptsGzip = String(req.headers["accept-encoding"] || "").includes("gzip");

      res.setHeader("Content-Type", mimeType);
      res.setHeader("Vary", "Accept-Encoding");
      res.setHeader("Cache-Control", "private, max-age=604800");

      if (acceptsGzip && wavBuffer.length > 2048) {
        const gzipped = gzipSync(wavBuffer, { level: 6 });
        if (gzipped.length < wavBuffer.length) {
          res.setHeader("Content-Encoding", "gzip");
          res.setHeader("Content-Length", String(gzipped.length));
          res.send(gzipped);
          return;
        }
      }

      res.setHeader("Content-Length", String(wavBuffer.length));
      res.send(wavBuffer);
    } catch (err) {
      const { status, message } = getApiErrorStatusAndMessage(err);
      const isRateLimit =
        status === 429 || /rate limit|too_many_requests|quota/i.test(message);

      if (isRateLimit) {
        ttsCooldownUntil = Date.now() + 15 * 60 * 1000;
        console.warn("TTS rate limit reached; falling back to device voice for 15 minutes.");
        res.status(429).json({
          error: "Daily AI voice limit reached. Using device voice instead.",
          code: "rate_limit",
        });
        return;
      }

      console.error("TTS error:", message);
      res.status(status).json({ error: message });
    }
  });

  // Vite middleware for development (HMR disabled to prevent iframe WS errors)
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, "dist")));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(__dirname, "dist", "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
