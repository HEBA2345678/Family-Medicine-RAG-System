require("dotenv").config();
const express = require("express");
const path = require("path");
const cors = require("cors");

const { initVectorStore, answerQuestion, isReady, isOllamaAvailable, checkOllama, getInitError } = require("./rag");
const { loadDoctors, getDoctorById, getAvailability, publicDoctor } = require("./doctors");
const { listAppointments, createAppointment, cancelAppointment, getAppointmentById } = require("./appointments");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public")));

// ---------- helpers ----------

/** Trim, strip control/HTML-ish characters, and cap length. Demo-grade sanitization. */
function sanitize(value, maxLen = 300) {
  if (typeof value !== "string") return "";
  return value
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim()
    .slice(0, maxLen);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidDate(dateStr) {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateStr) && !Number.isNaN(new Date(`${dateStr}T00:00:00Z`).getTime());
}

function isValidTime(timeStr) {
  return /^\d{2}:\d{2}$/.test(timeStr);
}

// ---------- health ----------

app.get("/api/health", async (req, res) => {
  // Keep this cheap: report cached Ollama reachability, only actively re-check
  // when we think it's down (so a healthy server isn't pinging Ollama constantly).
  const ollamaUp = isOllamaAvailable() || (await checkOllama());
  res.json({
    ready: isReady() && ollamaUp,
    ollama: ollamaUp,
    indexReady: isReady(),
    ...(isReady() ? {} : { detail: getInitError() || "Indexing knowledge base…" }),
  });
});

// ---------- RAG chat ----------

app.post("/api/chat", async (req, res) => {
  try {
    const { message } = req.body;
    if (!message || typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ error: "Field 'message' (non-empty string) is required." });
    }
    if (!isReady()) {
      return res.status(503).json({
        error: "AI assistant is temporarily unavailable. Please try again later.",
      });
    }
    const result = await answerQuestion(sanitize(message, 1000));
    res.json(result);
  } catch (err) {
    console.error("Chat error:", err.message);
    res.status(503).json({ error: "AI assistant is temporarily unavailable. Please try again later." });
  }
});

// ---------- doctors ----------

app.get("/api/doctors", (req, res) => {
  try {
    res.json(loadDoctors().map(publicDoctor));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Could not load the doctor directory." });
  }
});

app.get("/api/doctors/:id/availability", (req, res) => {
  const { id } = req.params;
  const { date } = req.query;

  if (!getDoctorById(id)) return res.status(404).json({ error: "Doctor not found." });
  if (!date || !isValidDate(date)) {
    return res.status(400).json({ error: "Query param 'date' is required, in YYYY-MM-DD format." });
  }

  const result = getAvailability(id, date);
  res.json(result);
});

// ---------- appointments ----------

app.post("/api/appointments", (req, res) => {
  try {
    const body = req.body || {};
    const doctorId = sanitize(body.doctorId, 100);
    const date = sanitize(body.date, 10);
    const time = sanitize(body.time, 5);
    const patientName = sanitize(body.patientName, 120);
    const ageOrDob = sanitize(body.ageOrDob, 40);
    const phone = sanitize(body.phone, 30);
    const email = sanitize(body.email, 120);
    const reason = sanitize(body.reason, 300);
    const notes = sanitize(body.notes, 500);

    const doctor = getDoctorById(doctorId);
    if (!doctor) return res.status(400).json({ error: "Unknown doctor." });
    if (!isValidDate(date)) return res.status(400).json({ error: "Invalid date." });
    if (!isValidTime(time)) return res.status(400).json({ error: "Invalid time." });
    if (!doctor.slots.includes(time)) return res.status(400).json({ error: "That time isn't one of this doctor's slots." });
    if (!patientName) return res.status(400).json({ error: "Patient full name is required." });
    if (!ageOrDob) return res.status(400).json({ error: "Date of birth or age is required." });
    if (!phone && !email) return res.status(400).json({ error: "A phone number or email is required." });
    if (email && !isValidEmail(email)) return res.status(400).json({ error: "Invalid email address." });
    if (!reason) return res.status(400).json({ error: "Reason for visit is required." });

    const availability = getAvailability(doctorId, date);
    const slot = availability.slots.find((s) => s.time === time);
    if (!slot) return res.status(400).json({ error: "This doctor is not available on that date." });
    if (!slot.available) return res.status(409).json({ error: "That time slot is already booked." });

    const appointment = createAppointment({
      doctorId,
      doctorName: doctor.name,
      specialty: doctor.specialty,
      date,
      time,
      patientName,
      age: ageOrDob,
      phone,
      email,
      reason,
      notes,
    });

    res.status(201).json(appointment);
  } catch (err) {
    if (err.code === "SLOT_TAKEN") return res.status(409).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: "Could not create the appointment." });
  }
});

app.get("/api/appointments", (req, res) => {
  const email = sanitize(req.query.email, 120);
  const phone = sanitize(req.query.phone, 30);

  if (!email && !phone) {
    return res.status(400).json({ error: "Provide 'email' or 'phone' as a query parameter to look up appointments." });
  }

  const filter = {};
  if (email) filter.email = email;
  if (phone) filter.phone = phone;

  res.json(listAppointments(filter));
});

app.delete("/api/appointments/:id", (req, res) => {
  const existing = getAppointmentById(req.params.id);
  if (!existing) return res.status(404).json({ error: "Appointment not found." });
  if (existing.status === "cancelled") return res.status(409).json({ error: "Appointment is already cancelled." });

  const cancelled = cancelAppointment(req.params.id);
  res.json(cancelled);
});

// ---------- startup ----------

app.listen(PORT, () => {
  console.log(`Family Medicine website running at http://localhost:${PORT}`);
});

initVectorStore().catch((err) => {
  console.warn("RAG index not ready at startup:", err.message);
  console.warn("The website and appointment booking will still work. The assistant will come online automatically once Ollama is reachable.");
});
