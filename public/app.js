// ---------- shared state / helpers ----------

const SERVICES = [
  { name: "Routine Check-ups", blurb: "General wellness visits to keep on top of your health year to year." },
  { name: "Preventive Care", blurb: "Screenings and counseling aimed at catching issues early." },
  { name: "Vaccinations", blurb: "Routine immunizations for adults and children." },
  { name: "Hypertension Management", blurb: "Ongoing monitoring and lifestyle guidance for blood pressure." },
  { name: "Diabetes Management", blurb: "Regular review of glucose control and complication screening." },
  { name: "Women's Health", blurb: "Routine gynecological and reproductive health visits." },
  { name: "Children's Health", blurb: "Well-child visits and everyday pediatric care." },
  { name: "Chronic Disease Management", blurb: "Coordinated, ongoing care for long-term conditions." },
  { name: "Health Screening", blurb: "Age- and risk-appropriate screening tests." },
  { name: "Lifestyle & Nutrition Counseling", blurb: "Practical guidance on diet, activity, and daily habits." },
];

let doctorsCache = null;

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function getDoctors() {
  if (!doctorsCache) doctorsCache = await api("/api/doctors");
  return doctorsCache;
}

function el(html) {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

// ---------- routing ----------

const VIEWS = ["home", "doctors", "booking", "my-appointments", "assistant"];

function showView(name) {
  if (!VIEWS.includes(name)) name = "home";
  VIEWS.forEach((v) => {
    document.getElementById(`view-${v}`).hidden = v !== name;
  });
  document.querySelectorAll("[data-nav]").forEach((a) => {
    a.classList.toggle("is-current", a.dataset.nav === name);
  });
  document.getElementById("site-nav").classList.remove("is-open");
  window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });

  if (name === "doctors") renderDoctorsDirectory();
  if (name === "booking") initBooking();
}

function currentViewFromHash() {
  return (location.hash || "#home").replace("#", "");
}

window.addEventListener("hashchange", () => showView(currentViewFromHash()));

document.getElementById("nav-toggle").addEventListener("click", () => {
  const nav = document.getElementById("site-nav");
  const open = nav.classList.toggle("is-open");
  document.getElementById("nav-toggle").setAttribute("aria-expanded", String(open));
});

// ---------- home ----------

function renderServices() {
  const grid = document.getElementById("services-grid");
  grid.innerHTML = "";
  SERVICES.forEach((s) => {
    grid.appendChild(el(`
      <div class="service-card">
        <h3>${s.name}</h3>
        <p>${s.blurb}</p>
      </div>
    `));
  });
}

function doctorCardHTML(doc) {
  return `
    <div class="doctor-card">
      <div class="doctor-card__top">
        <div class="doctor-avatar">${doc.initials}</div>
        <div>
          <h3>${doc.name}</h3>
          <div class="specialty">${doc.specialty}</div>
        </div>
      </div>
      <div class="years">${doc.yearsExperience} years of experience</div>
      <p class="bio">${doc.bio}</p>
      <div class="days"><strong>Available:</strong> ${doc.availableDays.join(", ")}</div>
      <button class="btn btn--secondary" data-book-doctor="${doc.id}">Book Appointment</button>
    </div>
  `;
}

async function renderDoctorsPreview() {
  const grid = document.getElementById("doctors-preview");
  try {
    const doctors = await getDoctors();
    grid.innerHTML = doctors.slice(0, 3).map(doctorCardHTML).join("");
  } catch {
    grid.innerHTML = `<p class="empty-state">Doctor directory is temporarily unavailable.</p>`;
  }
}

async function renderDoctorsDirectory() {
  const grid = document.getElementById("doctors-directory");
  grid.innerHTML = `<p class="empty-state">Loading doctors…</p>`;
  try {
    const doctors = await getDoctors();
    grid.innerHTML = doctors.map(doctorCardHTML).join("");
  } catch {
    grid.innerHTML = `<p class="empty-state">Could not load the doctor directory. Try again shortly.</p>`;
  }
}

// Delegate "Book Appointment" clicks anywhere (home preview + directory)
document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-book-doctor]");
  if (!btn) return;
  location.hash = "#booking";
  showView("booking");
  preselectDoctor(btn.dataset.bookDoctor);
});

// ---------- booking ----------

const booking = {
  step: 1,
  doctor: null,
  date: null,
  time: null,
};

function setBookingStep(step) {
  booking.step = step;
  [1, 2, 3, 4].forEach((n) => {
    document.getElementById(`booking-step-${n}`).hidden = n !== step;
  });
  document.querySelectorAll("#booking-steps li").forEach((li) => {
    const n = Number(li.dataset.step);
    li.classList.toggle("is-active", n === step);
    li.classList.toggle("is-done", n < step);
  });
}

async function initBooking() {
  if (booking._initialized) return;
  booking._initialized = true;

  const select = document.getElementById("booking-doctor-select");
  try {
    const doctors = await getDoctors();
    select.innerHTML = doctors.map((d) => `<option value="${d.id}">${d.name} — ${d.specialty}</option>`).join("");
    if (doctors.length) selectDoctor(doctors[0].id);
  } catch {
    select.innerHTML = `<option>Doctors unavailable</option>`;
  }

  select.addEventListener("change", () => selectDoctor(select.value));

  document.getElementById("booking-to-step-2").addEventListener("click", () => setBookingStep(2));
  document.getElementById("booking-to-step-3").addEventListener("click", () => setBookingStep(3));
  document.querySelectorAll("[data-back]").forEach((btn) => {
    btn.addEventListener("click", () => setBookingStep(Number(btn.dataset.back)));
  });

  const dateInput = document.getElementById("booking-date");
  const today = new Date();
  const min = today.toISOString().slice(0, 10);
  const max = new Date(today.getTime() + 30 * 86400000).toISOString().slice(0, 10);
  dateInput.min = min;
  dateInput.max = max;
  dateInput.value = min;
  dateInput.addEventListener("change", loadSlots);

  document.getElementById("booking-form").addEventListener("submit", submitBooking);
  document.getElementById("booking-new").addEventListener("click", resetBooking);
}

async function selectDoctor(doctorId) {
  const doctors = await getDoctors();
  booking.doctor = doctors.find((d) => d.id === doctorId) || null;
  document.getElementById("booking-doctor-select").value = doctorId;
  const card = document.getElementById("booking-doctor-card");
  card.innerHTML = booking.doctor ? doctorCardHTML(booking.doctor) : "";
  const bookBtn = card.querySelector("[data-book-doctor]");
  if (bookBtn) bookBtn.remove(); // avoid a nested "book" button inside the booking flow itself
}

function preselectDoctor(doctorId) {
  initBooking().then(() => selectDoctor(doctorId));
}

async function loadSlots() {
  const statusEl = document.getElementById("booking-slots-status");
  const grid = document.getElementById("booking-slots");
  const continueBtn = document.getElementById("booking-to-step-3");
  continueBtn.disabled = true;
  booking.time = null;
  grid.innerHTML = "";

  if (!booking.doctor) return;
  const date = document.getElementById("booking-date").value;
  booking.date = date;
  statusEl.textContent = "Loading availability…";

  try {
    const data = await api(`/api/doctors/${booking.doctor.id}/availability?date=${date}`);
    if (!data.slots || data.slots.length === 0) {
      statusEl.textContent = `Dr. ${booking.doctor.name.replace("Dr. ", "")} isn't available on ${data.weekday || "this day"}. Try another date.`;
      return;
    }
    statusEl.textContent = "Select a time:";
    grid.innerHTML = data.slots
      .map((s) => `<button type="button" class="slot-btn" data-time="${s.time}" ${s.available ? "" : "disabled"}>${s.time}</button>`)
      .join("");
    grid.querySelectorAll(".slot-btn:not(:disabled)").forEach((b) => {
      b.addEventListener("click", () => {
        grid.querySelectorAll(".slot-btn").forEach((x) => x.classList.remove("is-selected"));
        b.classList.add("is-selected");
        booking.time = b.dataset.time;
        continueBtn.disabled = false;
      });
    });
  } catch {
    statusEl.textContent = "Could not load availability. Try again.";
  }
}

async function submitBooking(e) {
  e.preventDefault();
  const form = e.target;
  const errorEl = document.getElementById("booking-form-error");
  errorEl.hidden = true;

  const payload = {
    doctorId: booking.doctor.id,
    date: booking.date,
    time: booking.time,
    patientName: form.patientName.value.trim(),
    ageOrDob: form.ageOrDob.value.trim(),
    phone: form.phone.value.trim(),
    email: form.email.value.trim(),
    reason: form.reason.value.trim(),
    notes: form.notes.value.trim(),
  };

  if (!payload.phone && !payload.email) {
    errorEl.textContent = "Please provide a phone number or an email.";
    errorEl.hidden = false;
    return;
  }

  const submitBtn = document.getElementById("booking-submit");
  submitBtn.disabled = true;
  try {
    const appt = await api("/api/appointments", { method: "POST", body: JSON.stringify(payload) });
    renderConfirmation(appt);
    setBookingStep(4);
  } catch (err) {
    errorEl.textContent = err.message || "Could not book that appointment.";
    errorEl.hidden = false;
    if (err.status === 409) loadSlots(); // slot taken — refresh availability
  } finally {
    submitBtn.disabled = false;
  }
}

function renderConfirmation(appt) {
  const dateLabel = new Date(`${appt.date}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "long", month: "long", day: "numeric", timeZone: "UTC",
  });
  document.getElementById("confirmation-card").innerHTML = `
    <h2>Appointment Confirmed</h2>
    <div class="conf-number">Confirmation #${appt.confirmationNumber}</div>
    <dl>
      <dt>Doctor</dt><dd>${appt.doctorName} — ${appt.specialty}</dd>
      <dt>Date</dt><dd>${dateLabel}</dd>
      <dt>Time</dt><dd>${appt.time}</dd>
      <dt>Patient</dt><dd>${appt.patientName}</dd>
      <dt>Reason</dt><dd>${appt.reason}</dd>
    </dl>
  `;
}

function resetBooking() {
  booking.doctor = null;
  booking.date = null;
  booking.time = null;
  document.getElementById("booking-form").reset();
  setBookingStep(1);
}

// ---------- my appointments ----------

document.getElementById("lookup-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const value = document.getElementById("lookup-value").value.trim();
  const resultsEl = document.getElementById("lookup-results");
  if (!value) return;

  resultsEl.innerHTML = `<p class="empty-state">Searching…</p>`;
  const isEmail = value.includes("@");
  const query = isEmail ? `email=${encodeURIComponent(value)}` : `phone=${encodeURIComponent(value)}`;

  try {
    const appointments = await api(`/api/appointments?${query}`);
    renderAppointments(appointments);
  } catch (err) {
    resultsEl.innerHTML = `<p class="empty-state">${err.message || "Could not look up appointments."}</p>`;
  }
});

function apptCardHTML(a, bucket) {
  const dateLabel = new Date(`${a.date}T00:00:00Z`).toLocaleDateString("en-US", {
    weekday: "short", month: "short", day: "numeric", timeZone: "UTC",
  });
  const status = a.status === "cancelled" ? "cancelled" : bucket === "past" ? "past" : "confirmed";
  const canCancel = a.status === "confirmed" && bucket === "upcoming";
  return `
    <div class="appt-card">
      <div class="appt-card__main">
        <strong>${a.doctorName} — ${dateLabel}, ${a.time}</strong>
        <span>${a.reason} · Confirmation #${a.confirmationNumber}</span>
      </div>
      <span class="appt-status" data-status="${status}">${status}</span>
      ${canCancel ? `<button class="btn btn--ghost" data-cancel="${a.id}">Cancel</button>` : ""}
    </div>
  `;
}

function renderAppointments(appointments) {
  const resultsEl = document.getElementById("lookup-results");
  if (!appointments.length) {
    resultsEl.innerHTML = `<p class="empty-state">No appointments found for that email or phone number.</p>`;
    return;
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  const upcoming = appointments.filter((a) => a.date >= todayStr && a.status === "confirmed");
  const past = appointments.filter((a) => a.date < todayStr || a.status === "cancelled");

  resultsEl.innerHTML = `
    <div class="appt-group">
      <h2>Upcoming</h2>
      ${upcoming.length ? upcoming.map((a) => apptCardHTML(a, "upcoming")).join("") : `<p class="empty-state">No upcoming appointments.</p>`}
    </div>
    <div class="appt-group">
      <h2>Past / cancelled</h2>
      ${past.length ? past.map((a) => apptCardHTML(a, "past")).join("") : `<p class="empty-state">Nothing here yet.</p>`}
    </div>
  `;
}

document.getElementById("lookup-results").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-cancel]");
  if (!btn) return;
  btn.disabled = true;
  try {
    await api(`/api/appointments/${btn.dataset.cancel}`, { method: "DELETE" });
    document.getElementById("lookup-form").dispatchEvent(new Event("submit"));
  } catch (err) {
    alert(err.message || "Could not cancel this appointment.");
    btn.disabled = false;
  }
});

// ---------- AI assistant ----------

const logEl = document.getElementById("chat-log");
const composerEl = document.getElementById("composer");
const inputEl = document.getElementById("composer-input");
const sendBtn = document.getElementById("composer-send");
const statusPill = document.getElementById("status-pill");

function addEntry({ role, text, references, isLoading, isError }) {
  const entry = document.createElement("div");
  entry.className = `entry entry--${role}` + (isLoading ? " entry--loading" : "") + (isError ? " entry--error" : "");

  const tab = document.createElement("div");
  tab.className = "entry__tab";
  const body = document.createElement("div");
  body.className = "entry__body";
  const p = document.createElement("p");
  p.textContent = text;
  body.appendChild(p);

  if (references && references.length) {
    const strip = document.createElement("div");
    strip.className = "reference-strip";
    references.forEach((ref) => {
      const chip = document.createElement("span");
      chip.className = "reference-chip";
      chip.textContent = `${ref.patient} · Page ${ref.page}`;
      strip.appendChild(chip);
    });
    body.appendChild(strip);
  }

  entry.appendChild(tab);
  entry.appendChild(body);
  logEl.appendChild(entry);
  logEl.scrollTop = logEl.scrollHeight;
  return entry;
}

function setStatus(state, label) {
  statusPill.textContent = label;
  statusPill.dataset.state = state;
}

async function checkHealth() {
  try {
    const data = await api("/api/health");
    if (data.ready) {
      setStatus("ready", "ready");
    } else if (!data.ollama) {
      setStatus("error", "AI unavailable");
      setTimeout(checkHealth, 4000);
    } else {
      setStatus("indexing", "indexing knowledge base…");
      setTimeout(checkHealth, 2000);
    }
  } catch {
    setStatus("error", "AI unavailable");
    setTimeout(checkHealth, 4000);
  }
}

async function submitMessage() {
  const message = inputEl.value.trim();
  if (!message) return;

  addEntry({ role: "user", text: message });
  inputEl.value = "";
  sendBtn.disabled = true;

  const loadingEntry = addEntry({ role: "ai", text: "Searching the chart…", isLoading: true });

  try {
    const data = await api("/api/chat", { method: "POST", body: JSON.stringify({ message }) });
    loadingEntry.remove();
    addEntry({ role: "ai", text: data.answer, references: data.references });
  } catch (err) {
    loadingEntry.remove();
    addEntry({ role: "ai", text: err.message || "AI assistant is temporarily unavailable. Please try again later.", isError: true });
  } finally {
    sendBtn.disabled = false;
  }
}

composerEl.addEventListener("submit", (e) => {
  e.preventDefault();
  submitMessage();
});

// ---------- init ----------

renderServices();
renderDoctorsPreview();
showView(currentViewFromHash());
checkHealth();
