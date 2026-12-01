// rag.js — the RAG pipeline for the Family Medicine demo website.
//
//   data/patients.json
//        -> Chunking        (one chunk per patient/page; splits further only if a
//                             record is unusually long, so patient records never merge)
//        -> Embeddings      (Ollama, local — OLLAMA_EMBED_MODEL, e.g. nomic-embed-text)
//        -> Vector store    (in-memory cosine-similarity index, rebuilt at startup)
//        -> Retrieval       (top-K most similar chunks; restricted to one patient's
//                             chunk when the question names a specific patient)
//        -> LLM             (Ollama, local — OLLAMA_CHAT_MODEL, e.g. llama3.2:3b)
//        -> Answer + Reference (patient + page, taken from chunk metadata — never invented)
//
// This file talks to Ollama only, never OpenAI. All Ollama calls are server-side;
// the frontend never sees OLLAMA_BASE_URL or any model config.

const fs = require("fs");
const path = require("path");

const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || "http://localhost:11434";
const EMBED_MODEL = process.env.OLLAMA_EMBED_MODEL || "nomic-embed-text";
const CHAT_MODEL = process.env.OLLAMA_CHAT_MODEL || "llama3.2:3b";
const MAX_CHUNK_CHARS = 1200; // records here are short, so this is a safety ceiling, not the normal path

let vectorStore = []; // [{ id, patient, page, text, embedding }]
let patientList = []; // [{ id, name, page }] — used to detect "which patient" references
let indexReady = false;
let indexError = null;
let ollamaAvailable = false;
let retryTimer = null;

/** Split a long text into smaller pieces without ever crossing a patient boundary. */
function chunkText(text, maxChars) {
  if (text.length <= maxChars) return [text];
  const parts = text.split(/\n\n+/);
  const chunks = [];
  let current = "";
  for (const part of parts) {
    if ((current + "\n\n" + part).length > maxChars && current) {
      chunks.push(current.trim());
      current = part;
    } else {
      current = current ? current + "\n\n" + part : part;
    }
  }
  if (current) chunks.push(current.trim());
  return chunks;
}

function loadPatientRecords() {
  const dataPath = path.join(__dirname, "..", "data", "patients.json");
  const raw = fs.readFileSync(dataPath, "utf-8");
  const parsed = JSON.parse(raw);
  return { sourceFile: parsed.source_file, patients: parsed.patients };
}

/** Ping Ollama to see if it's running and reachable. */
async function checkOllama() {
  try {
    const res = await fetch(`${OLLAMA_BASE_URL}/api/tags`);
    ollamaAvailable = res.ok;
  } catch {
    ollamaAvailable = false;
  }
  return ollamaAvailable;
}

async function embed(text) {
  const res = await fetch(`${OLLAMA_BASE_URL}/api/embeddings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: EMBED_MODEL, prompt: text }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(
      `Ollama embedding request failed (${res.status}): ${errText}. ` +
        `Is Ollama running and has '${EMBED_MODEL}' been pulled? Run: ollama pull ${EMBED_MODEL}`
    );
  }
  const data = await res.json();
  if (!data.embedding) throw new Error("Ollama returned no embedding — check OLLAMA_EMBED_MODEL is a valid embedding model.");
  return data.embedding;
}

async function embedAll(texts) {
  // Ollama's /api/embeddings endpoint takes one prompt at a time, so we embed sequentially.
  const out = [];
  for (const t of texts) out.push(await embed(t));
  return out;
}

function cosineSimilarity(a, b) {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/** Build the vector store once at startup (or on retry) by embedding every chunk. */
async function initVectorStore() {
  await checkOllama();
  if (!ollamaAvailable) {
    indexError = `Can't reach Ollama at ${OLLAMA_BASE_URL}. Start it with "ollama serve" and make sure the models are pulled.`;
    scheduleRetry();
    throw new Error(indexError);
  }

  const { sourceFile, patients } = loadPatientRecords();
  const records = [];

  for (const p of patients) {
    const pieces = chunkText(p.text, MAX_CHUNK_CHARS);
    pieces.forEach((piece, idx) => {
      records.push({
        id: `${p.id}-${idx}`,
        patient: p.name,
        page: p.page, // preserved page number for citation — never invented
        sourceFile,
        text: piece,
      });
    });
  }

  const embeddings = await embedAll(records.map((r) => r.text));
  records.forEach((r, i) => (r.embedding = embeddings[i]));

  vectorStore = records;
  patientList = patients.map((p) => ({ id: p.id, name: p.name, page: p.page }));
  indexReady = true;
  indexError = null;
  console.log(`RAG index ready: ${records.length} chunks from ${patients.length} patient records (Ollama embeddings: ${EMBED_MODEL}).`);
}

/** If Ollama wasn't reachable at startup, keep quietly retrying so the app self-heals. */
function scheduleRetry() {
  if (retryTimer) return;
  retryTimer = setInterval(async () => {
    if (indexReady) {
      clearInterval(retryTimer);
      retryTimer = null;
      return;
    }
    try {
      await initVectorStore();
      clearInterval(retryTimer);
      retryTimer = null;
    } catch {
      // still unavailable — keep waiting silently, health endpoint reports the state
    }
  }, 15000);
}

/**
 * Detect an explicit reference to one specific patient in the question
 * ("Patient 3", "patient3", or the patient's name). When found, retrieval
 * is restricted to that patient's own chunk(s) only, so the model can never
 * blend in another patient's facts.
 */
function detectPatientReference(question) {
  const q = question.toLowerCase();

  const byNumber = q.match(/patient\s*#?\s*(\d+)/i);
  if (byNumber) {
    const idx = Number(byNumber[1]) - 1;
    if (patientList[idx]) return patientList[idx].name;
  }

  for (const p of patientList) {
    const [first, last] = p.name.toLowerCase().split(" ");
    if ((first && q.includes(first)) || (last && q.includes(last))) return p.name;
  }
  return null;
}

async function retrieve(query, topK = 3) {
  const pinnedPatient = detectPatientReference(query);

  if (pinnedPatient) {
    // Restrict to only this patient's chunks — guarantees no mixing.
    return vectorStore
      .filter((r) => r.patient === pinnedPatient)
      .map((r) => ({ ...r, score: 1 }));
  }

  const queryEmbedding = await embed(query);
  const scored = vectorStore.map((r) => ({
    ...r,
    score: cosineSimilarity(queryEmbedding, r.embedding),
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

async function askLLM(question, contextChunks) {
  const context = contextChunks
    .map((c) => `[Patient: ${c.patient} — Page ${c.page}]\n${c.text}`)
    .join("\n\n---\n\n");

  const systemPrompt = `You are the Family Medicine Assistant for a clinic demo website. Answer the user's question using ONLY the patient record chunks provided below.

Rules — follow all of them:
- Use only the retrieved patient record(s) below. Do not use outside/general medical knowledge to fill gaps.
- Never combine or confuse information from different patients. Each chunk is labeled with exactly one patient's name — keep facts attributed to the correct patient.
- Never invent medical information, medications, diagnoses, patient names, references, or page numbers.
- If the requested information is not present in the retrieved context, say plainly that it is not available in the knowledge base — do not guess.
- If the user describes an emergency or severe/urgent symptoms, tell them to seek urgent professional medical care immediately instead of trying to diagnose them.
- You are an AI assistant, not a doctor. Do not claim to be one.

After your answer, do not fabricate a reference section yourself — the application adds the reference automatically from the retrieved chunk metadata.

Context:
${context}`;

  const res = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: CHAT_MODEL,
      stream: false,
      options: { temperature: 0.2 },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: question },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(
      `Ollama chat request failed (${res.status}): ${errText}. ` +
        `Is '${CHAT_MODEL}' pulled? Run: ollama pull ${CHAT_MODEL}`
    );
  }
  const data = await res.json();
  return data.message?.content ?? "";
}

/** Full pipeline: retrieve relevant chunks, ask the LLM, return answer + real references. */
async function answerQuestion(question) {
  if (!indexReady) throw new Error(indexError || "The knowledge base is not ready yet.");

  const topChunks = await retrieve(question, 3);

  if (topChunks.length === 0) {
    return {
      answer: "I couldn't find that information in the knowledge base.",
      references: [],
    };
  }

  const answer = await askLLM(question, topChunks);

  const references = topChunks.map((c) => ({
    file: c.sourceFile,
    page: c.page,
    patient: c.patient,
    score: Number(c.score.toFixed(3)),
  }));

  return { answer, references };
}

module.exports = {
  initVectorStore,
  answerQuestion,
  isReady: () => indexReady,
  getInitError: () => indexError,
  isOllamaAvailable: () => ollamaAvailable,
  checkOllama,
};
