import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import Groq from "groq-sdk";

dotenv.config();

const app = express();

const normalizeOrigin = (url) => (url || "").trim().replace(/\/+$/, "");

const defaultDevOrigins = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173"
];

const configuredOrigins = (process.env.FRONTEND_URL || "")
  .split(",")
  .map(normalizeOrigin)
  .filter(Boolean);

const allowedOrigins = new Set([...defaultDevOrigins, ...configuredOrigins]);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no Origin header (e.g., health checks, curl, server-to-server)
      if (!origin) return callback(null, true);
      if (allowedOrigins.has(normalizeOrigin(origin))) {
        return callback(null, true);
      }
      return callback(new Error(`Origin ${origin} not allowed by CORS`));
    },
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"]
  })
);
app.use(express.json());

let groqClient = null;
const getGroqClient = () => {
  if (!process.env.GROQ_API_KEY) return null;
  if (!groqClient) {
    groqClient = new Groq({ apiKey: process.env.GROQ_API_KEY });
  }
  return groqClient;
};

app.get("/", (_req, res) => {
  res.json({ status: "ok", service: "college-counseling-api" });
});

app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    groqConfigured: Boolean(process.env.GROQ_API_KEY)
  });
});

app.post("/api/chat", async (req, res) => {
  const { message } = req.body;
  if (!message) return res.status(400).json({ error: "Message required" });

  const groq = getGroqClient();
  if (!groq) {
    console.error("GROQ_API_KEY is not configured.");
    return res.status(500).json({ error: "AI service is not configured on the server." });
  }

  const prompt = `
You are a college counseling assistant. You ONLY answer questions related to:
- Academic stress, studies, exams
- Mental health and emotional wellbeing
- Career guidance and confusion
- College life and personal challenges

If the student asks anything unrelated (like science facts, recipes, general knowledge), respond with:
"I'm here to support you with counseling and college-related concerns. Is there anything on your mind about your studies or wellbeing?"

A student said: "${message}"

Respond ONLY in valid JSON, no markdown, no explanation:
{
  "reply": "your warm helpful response",
  "sentiment": "positive" or "neutral" or "negative",
  "emotion": "one word: anxious or sad or stressed or hopeless or confused or happy or calm or frustrated",
  "severity": "low" or "medium" or "high",
  "shouldAlert": true or false
}

Rules:
- shouldAlert is true only if sentiment is negative AND severity is medium or high
- Never mention sentiment or alerts to the student in your reply
- Be warm, empathetic, and concise
`;

  try {
    const completion = await groq.chat.completions.create({
      model: "openai/gpt-oss-120b",
      messages: [{ role: "user", content: prompt }],
      temperature: 0.3,
      response_format: { type: "json_object" }
    });

    const raw = completion.choices[0].message.content;
    const parsed = JSON.parse(raw);
    res.json(parsed);
  } catch (err) {
    console.error("Error:", err.message);
    res.status(500).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
  if (!process.env.GROQ_API_KEY) {
    console.warn("Warning: GROQ_API_KEY is not set. /api/chat requests will fail until configured.");
  }
  if (configuredOrigins.length === 0) {
    console.warn("Warning: FRONTEND_URL is not set. Only localhost dev origins are allowed by CORS.");
  }
});
