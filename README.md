# Nile Family Medicine — demo clinic website
https://family-medicine-rag-system.vercel.app/#assistant
A demo Family Medicine clinic website with a doctor directory, appointment booking,
and an AI medical assistant backed by a RAG pipeline over synthetic patient records.
Runs entirely locally — **no paid API required**, thanks to [Ollama](https://ollama.com).

> **Demo disclaimer**: every doctor, patient, and appointment in this project is
> fictional/synthetic, created for UI and RAG demonstration purposes. This project
> is **not production-ready for real patient data** — it has no authentication,
> authorization, encryption at rest, audit logging, database security, or
> consent/privacy controls, and hasn't been reviewed for healthcare compliance
> (e.g. HIPAA/GDPR). Do not point it at real patients or real appointments.

## Requirements

- Node.js 18+
- [Ollama](https://ollama.com) installed and running locally

## Installation

```bash
npm install
```

## Ollama setup

Pull the two local models this project uses:

```bash
ollama pull llama3.2:3b
ollama pull nomic-embed-text
```

- `llama3.2:3b` — lightweight chat model that answers questions, runs fine on a normal laptop.
- `nomic-embed-text` — embedding model used for retrieval.

Make sure Ollama is running before you start the website:

```bash
ollama serve
```

(On macOS/Windows desktop installs, Ollama usually runs in the background automatically
once installed — you only need `ollama serve` if it isn't already running.)

## Environment

```bash
cp .env.example .env
```

`.env` supports:

```env
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_CHAT_MODEL=llama3.2:3b
OLLAMA_EMBED_MODEL=nomic-embed-text
PORT=3000
```

No API key is needed — everything runs locally. These values are read server-side only;
the frontend never sees them and never calls Ollama directly.

## Start

```bash
npm start
```

Then open **http://localhost:3000**.

The server starts immediately even if Ollama isn't reachable yet — the website and
appointment booking work regardless. The assistant comes online automatically
(it retries quietly every 15s) once Ollama is reachable and the models are pulled.

## Features

- **Home** — clinic branding, hero, services, doctor preview, "how it works", patient info.
- **Doctors** — directory of fictional Family Medicine doctors with specialty, experience, bio, and available days.
- **Book an Appointment** — 4-step flow: choose doctor → choose date & time → enter patient details → confirmation.
- **My Appointments** — look up appointments by email or phone; cancel upcoming ones (the slot reopens immediately).
- **AI Medical Assistant** — a RAG chatbot answering questions about the five synthetic patient records, with a status indicator and page/patient references on every answer.
- **Ollama-powered local AI** — no OpenAI, no API key, everything runs on your machine.
- **Synthetic data only** — patients, doctors, and appointments are all demo data.

## Architecture

```
Browser
   │
   ▼
Express backend (server/)
   ├── RAG  (server/rag.js)         data/patients.json → chunks → Ollama embeddings
   │                                  → in-memory vector store → retrieval → Ollama chat
   │
   ├── Doctors  (server/doctors.js)  data/doctors.json → directory + availability
   │
   └── Appointments (server/appointments.js) → data/appointments.json (JSON file store)
```

The frontend (`public/`) only ever talks to this Express server over `/api/*` — it
never calls Ollama directly, and no Ollama configuration is present in any frontend file.

### RAG pipeline (unchanged in shape, Ollama-powered)

```
data/patients.json
      ↓ chunking (one chunk per patient — never merged across patients)
      ↓ embeddings — Ollama, model: nomic-embed-text (or OLLAMA_EMBED_MODEL)
      ↓ in-memory vector store (cosine similarity)
      ↓ top-3 retrieval — restricted to a single patient's chunk when the
      │  question names that patient (e.g. "Patient 3", "Salma Adel")
      ↓ LLM — Ollama, model: llama3.2:3b (or OLLAMA_CHAT_MODEL)
      ↓ answer + references (patient + page, taken only from chunk metadata)
```

### Preventing patient mixing

Every retrieved chunk carries `patient`, `page`, and `text` metadata. When a question
names a specific patient, retrieval is restricted to only that patient's chunk(s) —
other patients' records are never even sent to the model for that question. The
system prompt additionally instructs the model to never combine information across
patients, never invent medications/diagnoses/names/references, and to say plainly
when something isn't in the retrieved context.

## API

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | `{ ready, ollama, indexReady }` — overall/Ollama/index status |
| POST | `/api/chat` | `{ message }` → `{ answer, references }` |
| GET | `/api/doctors` | List of doctors |
| GET | `/api/doctors/:id/availability?date=YYYY-MM-DD` | Slots with `available: true/false` |
| POST | `/api/appointments` | Create an appointment (see body fields below) |
| GET | `/api/appointments?email=&phone=` | Look up appointments (one of email/phone required) |
| DELETE | `/api/appointments/:id` | Cancel an appointment (slot reopens) |

`POST /api/appointments` body:
```json
{
  "doctorId": "dr-sara-ahmed",
  "date": "2026-08-27",
  "time": "10:30",
  "patientName": "John Smith",
  "ageOrDob": "1990-04-12",
  "phone": "555-0100",
  "email": "john@example.com",
  "reason": "Routine check-up",
  "notes": ""
}
```
Requires at least one of `phone`/`email`. Server validates the doctor, date, time,
and that the slot is actually free before booking (re-checked at write time to guard
against double-booking two near-simultaneous requests).

## Error handling

- If Ollama isn't running, `/api/chat` returns `503` with a friendly message
  ("AI assistant is temporarily unavailable...") instead of crashing the server.
- Doctor directory and appointment booking work fully even when Ollama is down.
- `/api/health` reports `{ ready, ollama, indexReady }` so the UI can show
  "AI connecting…", "Indexing knowledge base…", "Ready", or "AI unavailable".

## What changed from the OpenAI version

- `server/rag.js` — embeddings and chat now call Ollama's local `/api/embeddings`
  and `/api/chat` endpoints instead of OpenAI's REST API. No API key, no billing.
- Added patient-name/number detection so a question about one patient never
  retrieves another patient's chunk.
- Added `server/doctors.js`, `server/appointments.js`, `data/doctors.json`,
  `data/appointments.json`, and new `/api/doctors*` and `/api/appointments*` routes.
- Rebuilt `public/` into a full multi-section site (Home, Doctors, Book Appointment,
  My Appointments, AI Assistant) instead of a single chat page. The chat UI/logic
  itself — status pill, message log, reference chips — was preserved and moved
  into the new "AI Assistant" section.
- `.env.example` — removed `LLM_API_KEY`, added `OLLAMA_BASE_URL`,
  `OLLAMA_CHAT_MODEL`, `OLLAMA_EMBED_MODEL`.
- `/api/chat` and `/api/health` request/response shapes are preserved (health's
  response gained `ollama` and `indexReady` fields; `ready` still means "can answer now").

## Limitations

- The appointment store is a single JSON file (`data/appointments.json`) — fine for
  a local demo, not for concurrent production traffic. Swap in a real database for
  anything beyond a demo.
- `llama3.2:3b` is a small local model — answers are usually good for this
  narrow, retrieval-grounded task, but it's not as capable as a large hosted model.
  If your machine can handle it, a larger Ollama model will generally answer better;
  update `OLLAMA_CHAT_MODEL` accordingly.
- No authentication anywhere (booking, cancellation, or "My Appointments" lookup) —
  anyone who knows an email/phone can view or cancel those appointments, which is
  fine for a demo but not for real patient data.
