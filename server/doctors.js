// doctors.js — loads the doctor directory and computes availability per date,
// accounting for that doctor's weekday schedule and any confirmed bookings.

const fs = require("fs");
const path = require("path");
const { listAppointments } = require("./appointments");

const DATA_PATH = path.join(__dirname, "..", "data", "doctors.json");

function loadDoctors() {
  const raw = fs.readFileSync(DATA_PATH, "utf-8");
  return JSON.parse(raw);
}

function getDoctorById(id) {
  return loadDoctors().find((d) => d.id === id) || null;
}

function weekdayName(dateStr) {
  // dateStr: "YYYY-MM-DD" — parsed as UTC to avoid local-timezone off-by-one issues.
  const d = new Date(`${dateStr}T00:00:00Z`);
  return d.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
}

/** Returns { doctor, date, slots: [{ time, available }] } for a given doctor + date. */
function getAvailability(doctorId, dateStr) {
  const doctor = getDoctorById(doctorId);
  if (!doctor) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return { error: "Date must be in YYYY-MM-DD format." };

  const day = weekdayName(dateStr);
  if (!doctor.availableDays.includes(day)) {
    return { doctor: publicDoctor(doctor), date: dateStr, weekday: day, slots: [] };
  }

  const bookedTimes = new Set(
    listAppointments({ doctorId, date: dateStr, status: "confirmed" }).map((a) => a.time)
  );

  const slots = doctor.slots.map((time) => ({ time, available: !bookedTimes.has(time) }));
  return { doctor: publicDoctor(doctor), date: dateStr, weekday: day, slots };
}

/** Doctor fields safe to expose to the frontend (currently all fields are safe). */
function publicDoctor(doctor) {
  const { id, name, initials, specialty, yearsExperience, bio, availableDays } = doctor;
  return { id, name, initials, specialty, yearsExperience, bio, availableDays };
}

module.exports = { loadDoctors, getDoctorById, getAvailability, publicDoctor, weekdayName };
