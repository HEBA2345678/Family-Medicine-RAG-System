// appointments.js — a small JSON-file-backed appointment store for the demo.
// Not a real database: fine for a single-process local demo, not for production
// concurrency. Every write re-reads the file first to minimize double-booking races.

const fs = require("fs");
const path = require("path");

const DATA_PATH = path.join(__dirname, "..", "data", "appointments.json");

function ensureStoreExists() {
  if (!fs.existsSync(DATA_PATH)) {
    fs.writeFileSync(DATA_PATH, "[]", "utf-8");
  }
}

function readAll() {
  ensureStoreExists();
  const raw = fs.readFileSync(DATA_PATH, "utf-8");
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function writeAll(appointments) {
  fs.writeFileSync(DATA_PATH, JSON.stringify(appointments, null, 2), "utf-8");
}

function generateConfirmationNumber() {
  const year = new Date().getFullYear();
  const rand = Math.floor(10000 + Math.random() * 90000);
  return `FM-${year}-${rand}`;
}

/** List appointments, optionally filtered by any combination of fields. */
function listAppointments(filter = {}) {
  let all = readAll();
  if (filter.doctorId) all = all.filter((a) => a.doctorId === filter.doctorId);
  if (filter.date) all = all.filter((a) => a.date === filter.date);
  if (filter.status) all = all.filter((a) => a.status === filter.status);
  if (filter.email) all = all.filter((a) => a.email.toLowerCase() === filter.email.toLowerCase());
  if (filter.phone) all = all.filter((a) => a.phone === filter.phone);
  return all;
}

function getAppointmentById(id) {
  return readAll().find((a) => a.id === id) || null;
}

/**
 * Create an appointment. Re-reads the store immediately before writing and checks
 * for a conflicting confirmed booking on the same doctor/date/time, to guard
 * against the same slot being double-booked by two near-simultaneous requests.
 */
function createAppointment(input) {
  const appointments = readAll();

  const conflict = appointments.find(
    (a) =>
      a.doctorId === input.doctorId &&
      a.date === input.date &&
      a.time === input.time &&
      a.status === "confirmed"
  );
  if (conflict) {
    const err = new Error("That time slot was just booked by someone else. Please choose another slot.");
    err.code = "SLOT_TAKEN";
    throw err;
  }

  const appointment = {
    id: `apt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    confirmationNumber: generateConfirmationNumber(),
    doctorId: input.doctorId,
    doctorName: input.doctorName,
    specialty: input.specialty,
    date: input.date,
    time: input.time,
    patientName: input.patientName,
    age: input.age,
    phone: input.phone,
    email: input.email,
    reason: input.reason,
    notes: input.notes || "",
    status: "confirmed",
    createdAt: new Date().toISOString(),
  };

  appointments.push(appointment);
  writeAll(appointments);
  return appointment;
}

function cancelAppointment(id) {
  const appointments = readAll();
  const appt = appointments.find((a) => a.id === id);
  if (!appt) return null;
  appt.status = "cancelled";
  appt.cancelledAt = new Date().toISOString();
  writeAll(appointments);
  return appt;
}

module.exports = { listAppointments, getAppointmentById, createAppointment, cancelAppointment };
