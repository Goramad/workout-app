'use strict';

/* ────────────────────────────────────────────────────────────────
   Константы и состояние
   ──────────────────────────────────────────────────────────────── */

const STORE_KEY = 'workout-pwa-v1';
const REST_MIN = 0;
const REST_MAX = 600;
const SETS_MIN = 1;
const SETS_MAX = 12;
const REPS_MIN = 1;
const REPS_MAX = 50;
const RING_CIRCUMFERENCE = 2 * Math.PI * 96;

const DEFAULT_PROGRAM = [
  { id: 'ex-squat', name: 'Приседания со штангой', sets: 4, reps: 10, rest: 120 },
  { id: 'ex-bench', name: 'Жим лёжа', sets: 4, reps: 8, rest: 120 },
  { id: 'ex-row', name: 'Тяга штанги в наклоне', sets: 3, reps: 12, rest: 90 },
];

const POPULAR_NAMES = [
  'Приседания со штангой',
  'Жим штанги лёжа',
  'Становая тяга классическая',
  'Подтягивания',
  'Отжимания от пола',
  'Жим штанги стоя',
  'Тяга штанги в наклоне',
  'Выпады с гантелями',
  'Планка',
];

const CATALOG = Array.isArray(window.EXERCISE_CATALOG)
  ? window.EXERCISE_CATALOG.filter((item) => item && item.name)
  : [];

const CATALOG_GROUPS = Array.isArray(window.EXERCISE_GROUPS) && window.EXERCISE_GROUPS.length
  ? window.EXERCISE_GROUPS
  : [{ id: 'all', label: 'Все' }];

const REST_PRESETS = [
  { value: 0, label: 'Без отдыха' },
  { value: 30, label: '30 с' },
  { value: 45, label: '45 с' },
  { value: 60, label: '1 мин' },
  { value: 90, label: '1:30' },
  { value: 120, label: '2 мин' },
  { value: 180, label: '3 мин' },
];

let state = null;
let currentTab = 'program';
let draft = null;
let confirmResolver = null;
let toastTimer = null;
let restTickSecond = null;
let lastClockText = '';
let wakeLock = null;
let deferredInstallPrompt = null;
let audioCtx = null;
let catalogGroup = 'all';

/* ────────────────────────────────────────────────────────────────
   Утилиты
   ──────────────────────────────────────────────────────────────── */

const $ = (selector, root = document) => root.querySelector(selector);

function uid() {
  return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[char]));
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function normalizeText(value) {
  return String(value)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9]+/g, ' ')
    .trim();
}

function plural(n, forms) {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return forms[2];
  if (last > 1 && last < 5) return forms[1];
  if (last === 1) return forms[0];
  return forms[2];
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatClock(totalSeconds) {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}

function formatDuration(totalSeconds) {
  const seconds = Math.max(0, Math.round(totalSeconds));
  if (seconds < 60) return `${seconds} с`;
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  if (h > 0) return m > 0 ? `${h} ч ${m} мин` : `${h} ч`;
  return `${m} мин`;
}

function formatRestLabel(seconds) {
  if (!seconds) return 'без отдыха';
  if (seconds < 60) return `${seconds} с`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes}:${pad2(rest)}` : `${minutes} мин`;
}

const shortDateFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const sessionDateFmt = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
});
const chartDateFmt = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit' });

function parseDate(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatShortDate(iso) {
  const date = parseDate(iso);
  return date ? shortDateFmt.format(date) : '—';
}

/* ────────────────────────────────────────────────────────────────
   Хранилище
   ──────────────────────────────────────────────────────────────── */

function normalizeExercise(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 60) : '';
  if (!name) return null;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
    name,
    sets: clamp(Math.round(Number(raw.sets) || 3), SETS_MIN, SETS_MAX),
    reps: clamp(Math.round(Number(raw.reps) || 10), REPS_MIN, REPS_MAX),
    rest: clamp(Math.round(Number(raw.rest) || 0), REST_MIN, REST_MAX),
  };
}

function normalizeHistoryEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const date = parseDate(raw.date);
  if (!date) return null;
  const entries = Array.isArray(raw.entries)
    ? raw.entries
        .filter((item) => item && typeof item.name === 'string')
        .map((item) => ({
          name: String(item.name).slice(0, 60),
          id: typeof item.id === 'string' ? item.id : '',
          exIndex: Number(item.exIndex) || 0,
          set: Number(item.set) || 0,
          reps: Math.max(0, Math.round(Number(item.reps) || 0)),
          at: Number(item.at) || date.getTime(),
        }))
    : [];
  if (!entries.length) return null;
  const totalReps = entries.reduce((sum, item) => sum + item.reps, 0);
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
    date: date.toISOString(),
    durationSec: clamp(Math.round(Number(raw.durationSec) || 0), 0, 86400),
    entries,
    totalSets: entries.length,
    totalReps,
    exerciseCount: new Set(entries.map((item) => item.name)).size,
  };
}

function normalizeActive(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const startedAt = Number(raw.startedAt);
  if (!Number.isFinite(startedAt) || startedAt <= 0) return null;
  const exercises = Array.isArray(raw.exercises)
    ? raw.exercises.map(normalizeExercise).filter(Boolean)
    : [];
  if (!exercises.length) return null;
  const queueLength = buildQueue(exercises).length;
  const done = Array.isArray(raw.done)
    ? raw.done.filter((item) => item && typeof item.name === 'string').map((item) => ({
        name: String(item.name).slice(0, 60),
        id: typeof item.id === 'string' ? item.id : '',
        exIndex: Number(item.exIndex) || 0,
        set: Number(item.set) || 0,
        reps: Math.max(0, Math.round(Number(item.reps) || 0)),
        at: Number(item.at) || Date.now(),
      }))
    : [];
  const index = clamp(Math.round(Number(raw.index) || 0), 0, queueLength);
  let restEndsAt = Number(raw.restEndsAt) || null;
  if (restEndsAt && restEndsAt <= Date.now()) restEndsAt = null;
  return {
    startedAt,
    exercises,
    done,
    index,
    restTotal: clamp(Math.round(Number(raw.restTotal) || 0), 0, 3600),
    restEndsAt: restEndsAt || null,
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      program: Array.isArray(parsed.program)
        ? parsed.program.map(normalizeExercise).filter(Boolean)
        : [],
      history: Array.isArray(parsed.history)
        ? parsed.history.map(normalizeHistoryEntry).filter(Boolean).slice(0, 200)
        : [],
      active: normalizeActive(parsed.active),
      settings: {
        sound: parsed.settings ? parsed.settings.sound !== false : true,
        vibrate: parsed.settings ? parsed.settings.vibrate !== false : true,
      },
    };
  } catch (error) {
    return null;
  }
}

function saveState() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch (error) {
    /* Хранилище может быть недоступно — приложение продолжает работать. */
  }
}

/* ────────────────────────────────────────────────────────────────
   Звук, вибрация, экран
   ──────────────────────────────────────────────────────────────── */

function ensureAudio() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      audioCtx = new Ctx();
    } catch (error) {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function tone(frequency, when, duration, volume) {
  if (!audioCtx) return;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'sine';
  osc.frequency.value = frequency;
  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(volume, when + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start(when);
  osc.stop(when + duration + 0.03);
}

function playBeep(kind) {
  if (!state.settings.sound) return;
  const ctx = ensureAudio();
  if (!ctx) return;
  const now = ctx.currentTime;
  if (kind === 'tick') {
    tone(740, now, 0.06, 0.07);
  } else if (kind === 'done') {
    tone(880, now, 0.1, 0.14);
    tone(1240, now + 0.11, 0.14, 0.12);
  } else {
    tone(660, now, 0.12, 0.14);
    tone(880, now + 0.15, 0.12, 0.14);
    tone(1180, now + 0.3, 0.2, 0.14);
  }
}

function buzz(pattern) {
  if (!state.settings.vibrate) return;
  if (!('vibrate' in navigator)) return;
  try {
    navigator.vibrate(pattern === 'long' ? [180, 90, 180, 90, 280] : [28]);
  } catch (error) {
    /* не критично */
  }
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen');
    }
  } catch (error) {
    wakeLock = null;
  }
}

async function releaseWakeLock() {
  try {
    if (wakeLock) await wakeLock.release();
  } catch (error) {
    /* не критично */
  }
  wakeLock = null;
}

/* ────────────────────────────────────────────────────────────────
   Тост
   ──────────────────────────────────────────────────────────────── */

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove('is-visible');
    setTimeout(() => {
      if (!toast.classList.contains('is-visible')) toast.textContent = '';
    }, 260);
  }, 2400);
}

/* ────────────────────────────────────────────────────────────────
   Подтверждение
   ──────────────────────────────────────────────────────────────── */

function askConfirm({ title, text, okText = 'Подтвердить', danger = false }) {
  return new Promise((resolve) => {
    confirmResolver = resolve;
    $('#confirmTitle').textContent = title;
    $('#confirmText').textContent = text;
    const okBtn = $('#confirmOk');
    okBtn.textContent = okText;
    okBtn.className = 'btn ' + (danger ? 'btn--danger' : 'btn--primary');
    const dialog = $('#confirmDialog');
    dialog.returnValue = 'cancel';
    if (!dialog.open) dialog.showModal();
  });
}

/* ────────────────────────────────────────────────────────────────
   Программа
   ──────────────────────────────────────────────────────────────── */

function estimateMinutes(program) {
  const seconds = program.reduce((sum, ex) => sum + ex.sets * (ex.reps * 3 + ex.rest), 0);
  return Math.max(1, Math.round(seconds / 60));
}

function totalSets(program) {
  return program.reduce((sum, ex) => sum + ex.sets, 0);
}

function renderProgram() {
  const list = $('#programList');
  const program = state.program;
  const summary = $('#programSummary');
  const cta = $('#startWorkoutBtn');
  const hint = $('#programHint');

  if (!program.length) {
    summary.textContent = 'Добавьте упражнения — и можно начинать.';
    cta.hidden = true;
    hint.textContent = 'Сначала добавьте хотя бы одно упражнение.';
    list.innerHTML = `
      <div class="empty">
        <div class="empty__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
            <path d="M4 9v6M7 7v10M17 7v10M20 9v6M7 12h10"/>
          </svg>
        </div>
        <h2>Программа пока пуста</h2>
        <p>Добавьте упражнение: название, количество подходов, повторений и время отдыха.</p>
        <button class="btn btn--primary" type="button" data-empty-add>Добавить упражнение</button>
      </div>`;
    return;
  }

  const sets = totalSets(program);
  summary.textContent =
    `${program.length} ${plural(program.length, ['упражнение', 'упражнения', 'упражнений'])} · ` +
    `${sets} ${plural(sets, ['подход', 'подхода', 'подходов'])} · ~${estimateMinutes(program)} мин`;

  cta.hidden = false;
  $('#startCtaLabel').textContent = state.active ? 'Продолжить тренировку' : 'Начать тренировку';
  hint.textContent = 'Нажмите на упражнение, чтобы изменить подходы, повторения и отдых.';

  list.innerHTML = program
    .map((ex, index) => {
      const restLabel = `отдых ${formatRestLabel(ex.rest)}`;
      return `
        <article class="ex-card">
          <button class="ex-card__main" type="button" data-edit="${ex.id}" aria-label="Изменить упражнение ${escapeHtml(ex.name)}">
            <span class="ex-card__num">${pad2(index + 1)}</span>
            <span class="ex-card__body">
              <span class="ex-card__name">${escapeHtml(ex.name)}</span>
              <span class="ex-card__meta">
                <span class="chip">${ex.sets} × ${ex.reps}</span>
                <span class="chip chip--rest">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                    <circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>
                  </svg>
                  ${restLabel}
                </span>
              </span>
            </span>
          </button>
          <span class="ex-card__moves">
            <button class="move-btn" type="button" data-move="up" data-id="${ex.id}" aria-label="Переместить выше" ${index === 0 ? 'disabled' : ''}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m6 15 6-6 6 6"/>
              </svg>
            </button>
            <button class="move-btn" type="button" data-move="down" data-id="${ex.id}" aria-label="Переместить ниже" ${index === program.length - 1 ? 'disabled' : ''}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m6 9 6 6 6-6"/>
              </svg>
            </button>
          </span>
        </article>`;
    })
    .join('');
}

/* ────────────────────────────────────────────────────────────────
   Тренировка: очередь подходов
   ──────────────────────────────────────────────────────────────── */

function buildQueue(exercises) {
  const queue = [];
  exercises.forEach((ex, exIndex) => {
    for (let setNumber = 1; setNumber <= ex.sets; setNumber += 1) {
      queue.push({ ex, exIndex, setNumber });
    }
  });
  return queue;
}

function updateNavBadge() {
  const workoutTab = $('.tab[data-tab="workout"]');
  if (workoutTab) workoutTab.classList.toggle('has-active', Boolean(state.active));
}

function updateSessionClock() {
  const clock = $('#sessionClock');
  if (!state.active) {
    clock.hidden = true;
    lastClockText = '';
    return;
  }
  clock.hidden = false;
  const text = formatClock((Date.now() - state.active.startedAt) / 1000);
  if (text !== lastClockText) {
    lastClockText = text;
    $('#sessionClockText').textContent = text;
  }
}

function renderWorkout() {
  updateSessionClock();
  updateNavBadge();

  const root = $('#workoutRoot');
  const eyebrow = $('#workoutEyebrow');
  const active = state.active;

  eyebrow.textContent = active ? 'В процессе' : 'Тренировка';

  if (!active) {
    if (!state.program.length) {
      root.innerHTML = `
        <div class="empty" style="margin-top:8px">
          <div class="empty__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
              <path d="M4 9v6M7 7v10M17 7v10M20 9v6M7 12h10"/>
            </svg>
          </div>
          <h2>Сначала нужна программа</h2>
          <p>Добавьте упражнения, подходы и повторения — затем начните тренировку.</p>
          <button class="btn btn--primary" type="button" id="openProgramBtn">Открыть программу</button>
        </div>`;
      return;
    }

    const sets = totalSets(state.program);
    const planRows = state.program
      .map(
        (ex) => `
        <div class="plan-row">
          <strong>${escapeHtml(ex.name)}</strong>
          <span>${ex.sets} × ${ex.reps} · ${formatRestLabel(ex.rest)}</span>
        </div>`
      )
      .join('');

    root.innerHTML = `
      <div class="card start-card">
        <div class="start-card__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round">
            <path d="M4 9v6M7 7v10M17 7v10M20 9v6M7 12h10"/>
          </svg>
        </div>
        <h2>${state.program.length} ${plural(state.program.length, ['упражнение', 'упражнения', 'упражнений'])} · ${sets} ${plural(sets, ['подход', 'подхода', 'подходов'])}</h2>
        <p>Примерно ${estimateMinutes(state.program)} мин. Таймер отдыха запустится автоматически.</p>
        <button class="btn btn--primary btn--block btn--lg" type="button" id="beginBtn">Начать тренировку</button>
      </div>
      <div class="card plan-card">
        <p class="card__title">План на тренировку</p>
        ${planRows}
      </div>`;
    return;
  }

  const queue = buildQueue(active.exercises);
  const item = queue[active.index];

  if (!item) {
    finishWorkout(true);
    return;
  }

  const ex = item.ex;
  const total = queue.length;
  const donePercent = total ? Math.round((active.done.length / total) * 100) : 0;
  const doneSets = new Set(
    active.done.filter((entry) => entry.exIndex === item.exIndex).map((entry) => entry.set)
  );
  const dots = Array.from({ length: ex.sets }, (_, i) => {
    const setNumber = i + 1;
    const isDone = doneSets.has(setNumber);
    const isCurrent = setNumber === item.setNumber;
    return `<span class="dot ${isDone ? 'dot--done' : ''} ${isCurrent ? 'dot--current' : ''}"></span>`;
  }).join('');

  const next = queue[active.index + 1];
  const nextText = next
    ? `Далее: <b>${escapeHtml(next.ex.name)}</b> · подход ${next.setNumber} из ${next.ex.sets}`
    : 'Это последний подход — финишная прямая.';

  root.innerHTML = `
    <div class="session-progress">
      <div class="session-progress__row">
        <span>Выполнено <strong>${active.done.length}</strong> из ${total}</span>
        <button class="link-btn link-btn--danger" type="button" id="finishBtn">Завершить</button>
      </div>
      <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${active.done.length}">
        <span style="width:${donePercent}%"></span>
      </div>
    </div>

    <div class="card exercise-now">
      <p class="eyebrow">Упражнение ${item.exIndex + 1} из ${active.exercises.length}</p>
      <h2>${escapeHtml(ex.name)}</h2>
      <div class="stat-row">
        <div class="stat">
          <span class="stat__label">Подход</span>
          <span class="stat__value">${item.setNumber} <small>/ ${ex.sets}</small></span>
        </div>
        <div class="stat">
          <span class="stat__label">Повторения</span>
          <span class="stat__value">${ex.reps}</span>
        </div>
        <div class="stat">
          <span class="stat__label">Отдых</span>
          <span class="stat__value" style="font-size:17px">${ex.rest > 0 ? formatRestLabel(ex.rest) : '—'}</span>
        </div>
      </div>
      <div class="dots" aria-label="Подходы упражнения">${dots}</div>
    </div>

    <button class="btn btn--primary btn--complete" type="button" id="completeSetBtn">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="m4.5 12.5 5 5L19.5 6.5"/>
      </svg>
      Подход выполнен
    </button>
    <div class="skip-row">
      <button class="link-btn" type="button" id="skipSetBtn">Пропустить подход</button>
    </div>
    <div class="next-up">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M5 12h14M13 6l6 6-6 6"/>
      </svg>
      <span>${nextText}</span>
    </div>`;
}

function startWorkout() {
  if (!state.program.length) {
    showToast('Сначала добавьте упражнения в программу');
    switchTab('program');
    return;
  }
  ensureAudio();
  state.active = {
    startedAt: Date.now(),
    exercises: state.program.map((ex) => ({ ...ex })),
    done: [],
    index: 0,
    restTotal: 0,
    restEndsAt: null,
  };
  saveState();
  requestWakeLock();
  buzz('long');
  renderAll();
  switchTab('workout');
  showToast('Тренировка началась. Удачи!');
}

function completeSet() {
  const active = state.active;
  if (!active || active.restEndsAt) return;
  const queue = buildQueue(active.exercises);
  const item = queue[active.index];
  if (!item) return;

  active.done.push({
    name: item.ex.name,
    id: item.ex.id,
    exIndex: item.exIndex,
    set: item.setNumber,
    reps: item.ex.reps,
    at: Date.now(),
  });
  active.index += 1;
  ensureAudio();
  playBeep('done');
  buzz('short');

  if (active.index >= queue.length) {
    saveState();
    finishWorkout(true);
    return;
  }

  if (item.ex.rest > 0) {
    saveState();
    startRest(item.ex.rest);
  } else {
    saveState();
    renderWorkout();
  }
}

function skipSet() {
  const active = state.active;
  if (!active) return;
  const queue = buildQueue(active.exercises);
  if (active.index >= queue.length) return;
  active.index += 1;
  if (active.index >= queue.length) {
    saveState();
    finishWorkout(true);
  } else {
    saveState();
    renderWorkout();
  }
}

async function requestFinish() {
  const active = state.active;
  if (!active) return;
  const total = buildQueue(active.exercises).length;
  const done = active.done.length;
  const confirmed = await askConfirm({
    title: 'Завершить тренировку?',
    text: done
      ? `Выполнено ${done} из ${total} подходов. Результат сохранится в истории.`
      : 'Вы ещё не выполнили ни одного подхода — тренировка не сохранится.',
    okText: 'Завершить',
    danger: true,
  });
  if (confirmed) finishWorkout(false);
}

function finishWorkout(completedAll) {
  const active = state.active;
  if (!active) return;

  if (active.restEndsAt) active.restEndsAt = null;
  hideRestOverlay();
  releaseWakeLock();

  if (!active.done.length) {
    state.active = null;
    saveState();
    renderAll();
    switchTab('workout');
    showToast('Тренировка отменена');
    return;
  }

  const record = {
    id: uid(),
    date: new Date(active.startedAt).toISOString(),
    durationSec: Math.max(1, Math.round((Date.now() - active.startedAt) / 1000)),
    entries: active.done.slice(),
    totalSets: active.done.length,
    totalReps: active.done.reduce((sum, entry) => sum + entry.reps, 0),
    exerciseCount: new Set(active.done.map((entry) => entry.name)).size,
  };

  state.history.unshift(record);
  if (state.history.length > 200) state.history.length = 200;
  state.active = null;
  saveState();
  lastClockText = '';
  renderAll();
  switchTab('workout');
  showResult(record, completedAll);
}

function showResult(record, completedAll) {
  $('#resultTitle').textContent = completedAll ? 'Тренировка завершена' : 'Тренировка сохранена';
  $('#resultSub').textContent = completedAll
    ? 'Все подходы пройдены. Отличная работа!'
    : 'Результат добавлен в историю.';

  $('#resultStats').innerHTML = `
    <div class="stat">
      <span class="stat__value">${record.totalSets}</span>
      <span class="stat__label">Подходы</span>
    </div>
    <div class="stat">
      <span class="stat__value">${record.totalReps}</span>
      <span class="stat__label">Повторения</span>
    </div>
    <div class="stat">
      <span class="stat__value">${formatDuration(record.durationSec)}</span>
      <span class="stat__label">Время</span>
    </div>`;

  const dialog = $('#resultDialog');
  if (!dialog.open) dialog.showModal();
}

/* ────────────────────────────────────────────────────────────────
   Таймер отдыха
   ──────────────────────────────────────────────────────────────── */

function showRestOverlay() {
  const active = state.active;
  if (!active || !active.restEndsAt) return;
  restTickSecond = null;

  const queue = buildQueue(active.exercises);
  const next = queue[active.index];
  $('#restNext').innerHTML = next
    ? `Далее: <b>${escapeHtml(next.ex.name)}</b> · подход ${next.setNumber} из ${next.ex.sets}`
    : 'Все подходы выполнены';

  $('#restOverlay').hidden = false;
  document.body.classList.add('no-scroll');
  updateRestUI(Math.max(0, active.restEndsAt - Date.now()));
}

function hideRestOverlay() {
  $('#restOverlay').hidden = true;
  document.body.classList.remove('no-scroll');
  restTickSecond = null;
  $('#ringFill').classList.remove('is-low');
}

function updateRestUI(remainingMs) {
  const active = state.active;
  if (!active) return;
  const totalMs = Math.max(1, (active.restTotal || 0) * 1000);
  const remaining = Math.max(0, remainingMs);
  const fraction = clamp(remaining / totalMs, 0, 1);
  const seconds = Math.ceil(remaining / 1000);

  $('#restTime').textContent = formatClock(seconds);
  const ring = $('#ringFill');
  ring.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - fraction));
  ring.classList.toggle('is-low', seconds <= 5);
}

function startRest(seconds) {
  const active = state.active;
  if (!active || seconds <= 0) return;
  active.restTotal = seconds;
  active.restEndsAt = Date.now() + seconds * 1000;
  saveState();
  showRestOverlay();
}

function stopRest(finished) {
  const active = state.active;
  if (!active || !active.restEndsAt) {
    hideRestOverlay();
    return;
  }
  active.restEndsAt = null;
  saveState();
  hideRestOverlay();
  if (finished) {
    playBeep('end');
    buzz('long');
    showToast('Отдых окончен — следующий подход');
  }
  renderWorkout();
}

function adjustRest(deltaSeconds) {
  const active = state.active;
  if (!active || !active.restEndsAt) return;
  active.restEndsAt += deltaSeconds * 1000;
  if (active.restEndsAt <= Date.now()) {
    stopRest(true);
    return;
  }
  active.restTotal = Math.max(1, (active.restTotal || 0) + deltaSeconds);
  saveState();
  updateRestUI(active.restEndsAt - Date.now());
}

function tickRest() {
  const active = state.active;
  if (!active || !active.restEndsAt) return;
  const remainingMs = active.restEndsAt - Date.now();
  updateRestUI(remainingMs);

  const seconds = Math.ceil(Math.max(0, remainingMs) / 1000);
  if (seconds !== restTickSecond) {
    restTickSecond = seconds;
    if (seconds > 0 && seconds <= 3) playBeep('tick');
  }

  if (remainingMs <= 0) stopRest(true);
}

/* ────────────────────────────────────────────────────────────────
   История
   ──────────────────────────────────────────────────────────────── */

function computeRecords() {
  const best = new Map();
  state.history.forEach((session) => {
    const perExercise = new Map();
    session.entries.forEach((entry) => {
      perExercise.set(entry.name, (perExercise.get(entry.name) || 0) + entry.reps);
    });
    perExercise.forEach((reps, name) => {
      const current = best.get(name);
      if (!current || reps > current.reps) {
        best.set(name, { name, reps, date: session.date });
      }
    });
  });
  return [...best.values()].sort((a, b) => b.reps - a.reps);
}

function groupEntries(entries) {
  const groups = [];
  entries.forEach((entry) => {
    const last = groups[groups.length - 1];
    if (last && last.name === entry.name) {
      last.sets += 1;
      last.reps += entry.reps;
    } else {
      groups.push({ name: entry.name, sets: 1, reps: entry.reps });
    }
  });
  return groups;
}

function renderHistory() {
  const root = $('#historyRoot');
  const history = state.history;

  if (!history.length) {
    root.innerHTML = `
      <div class="empty" style="margin-top:8px">
        <div class="empty__icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>
          </svg>
        </div>
        <h2>Пока нет тренировок</h2>
        <p>Завершите первую тренировку — здесь появятся результаты, график и личные рекорды.</p>
        <button class="btn btn--primary" type="button" data-history-start>Начать тренировку</button>
      </div>`;
    return;
  }

  const workouts = history.length;
  const sets = history.reduce((sum, item) => sum + item.totalSets, 0);
  const reps = history.reduce((sum, item) => sum + item.totalReps, 0);
  const duration = history.reduce((sum, item) => sum + item.durationSec, 0);
  const avgDuration = Math.round(duration / workouts);

  const chartSessions = history.slice(0, 8).reverse();
  const maxSets = Math.max(...chartSessions.map((item) => item.totalSets), 1);
  const chart = chartSessions
    .map((item) => {
      const date = parseDate(item.date);
      const height = Math.max(6, Math.round((item.totalSets / maxSets) * 78));
      return `
        <div class="chart__col" title="${escapeHtml(sessionDateFmt.format(date))}: ${item.totalSets} подх.">
          <span class="chart__val">${item.totalSets}</span>
          <div class="chart__bar" style="height:${height}%"></div>
          <span class="chart__date">${chartDateFmt.format(date)}</span>
        </div>`;
    })
    .join('');

  const records = computeRecords();
  const recordRows = records
    .slice(0, 5)
    .map(
      (record, index) => `
      <div class="record">
        <span class="record__rank">${index + 1}</span>
        <span class="record__name">${escapeHtml(record.name)}</span>
        <span class="record__val">${record.reps} повт. · ${formatShortDate(record.date)}</span>
      </div>`
    )
    .join('');

  const sessionRows = history
    .map((session) => {
      const date = parseDate(session.date);
      const groups = groupEntries(session.entries);
      const details = groups
        .map(
          (group) => `
          <div class="session__row">
            <span>${escapeHtml(group.name)}</span>
            <span>${group.sets} × ${Math.round(group.reps / group.sets)} · ${group.reps} повт.</span>
          </div>`
        )
        .join('');
      return `
        <details class="session">
          <summary>
            <span class="session__main">
              <span class="session__date">${sessionDateFmt.format(date)}</span>
              <span class="session__meta">${session.exerciseCount} ${plural(session.exerciseCount, ['упражнение', 'упражнения', 'упражнений'])} · ${session.totalSets} ${plural(session.totalSets, ['подход', 'подхода', 'подходов'])}</span>
            </span>
            <span class="session__dur">${formatDuration(session.durationSec)}</span>
            <svg class="session__chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6"/>
            </svg>
          </summary>
          <div class="session__body">${details}</div>
        </details>`;
    })
    .join('');

  root.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-card__value">${workouts}</div>
        <div class="stat-card__label">Тренировок</div>
      </div>
      <div class="stat-card">
        <div class="stat-card__value">${sets}</div>
        <div class="stat-card__label">Подходов</div>
      </div>
      <div class="stat-card">
        <div class="stat-card__value">${reps}</div>
        <div class="stat-card__label">Повторений</div>
      </div>
      <div class="stat-card">
        <div class="stat-card__value">${formatDuration(duration)}</div>
        <div class="stat-card__label">Общее время</div>
      </div>
    </div>

    <div class="panel">
      <div class="panel__head">
        <span class="panel__title">Последние тренировки</span>
        <span class="panel__sub">подходы · средняя ${formatDuration(avgDuration)}</span>
      </div>
      <div class="chart" aria-hidden="true">${chart}</div>
      <span class="sr-only">График количества подходов по последним тренировкам</span>
    </div>

    ${
      records.length
        ? `<div class="panel">
            <div class="panel__head">
              <span class="panel__title">Личные рекорды</span>
              <span class="panel__sub">лучший объём за тренировку</span>
            </div>
            <div class="records">${recordRows}</div>
          </div>`
        : ''
    }

    <div class="panel">
      <div class="panel__head">
        <span class="panel__title">Все тренировки</span>
        <span class="panel__sub">${workouts} ${plural(workouts, ['запись', 'записи', 'записей'])}</span>
      </div>
      <div class="sessions">${sessionRows}</div>
    </div>`;
}

/* ────────────────────────────────────────────────────────────────
   Навигация
   ──────────────────────────────────────────────────────────────── */

function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.tab').forEach((button) => {
    const isActive = button.dataset.tab === tab;
    button.classList.toggle('is-active', isActive);
    if (isActive) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  document.querySelectorAll('.view').forEach((view) => {
    view.hidden = view.id !== `view-${tab}`;
  });
  if (tab === 'workout') renderWorkout();
  if (tab === 'history') renderHistory();
  if (tab === 'program') renderProgram();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderAll() {
  renderProgram();
  renderWorkout();
  renderHistory();
  updateNavBadge();
}

/* ────────────────────────────────────────────────────────────────
   Каталог упражнений
   ──────────────────────────────────────────────────────────────── */

function catalogGroupLabel(id) {
  return CATALOG_GROUPS.find((group) => group.id === id)?.label || 'Другое';
}

function catalogTokens() {
  return normalizeText($('#catalogSearch').value).split(' ').filter(Boolean);
}

function filteredCatalog() {
  const tokens = catalogTokens();
  return CATALOG.filter((item) => {
    if (catalogGroup !== 'all' && item.group !== catalogGroup) return false;
    if (!tokens.length) return true;
    const haystack = normalizeText(`${item.name} ${item.equipment || ''} ${catalogGroupLabel(item.group)}`);
    return tokens.every((token) => haystack.includes(token));
  });
}

function catalogItemHtml(item) {
  return `
    <button class="catalog__item" type="button" data-pick="${escapeHtml(item.name)}">
      <span class="catalog__icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M6.5 6.5v11M3.5 8.5v7M17.5 6.5v11M20.5 8.5v7M6.5 12h11"/>
        </svg>
      </span>
      <span class="catalog__text">
        <span class="catalog__name">${escapeHtml(item.name)}</span>
        <span class="catalog__meta">${escapeHtml(item.equipment || 'Без инвентаря')} · ${escapeHtml(catalogGroupLabel(item.group))}</span>
      </span>
      <svg class="catalog__plus" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <path d="M12 5v14M5 12h14"/>
      </svg>
    </button>`;
}

function renderCatalogFilters() {
  $('#catalogFilters').innerHTML = CATALOG_GROUPS.map(
    (group) => `<button class="catalog__chip${group.id === catalogGroup ? ' is-active' : ''}" type="button" data-group="${escapeHtml(group.id)}">${escapeHtml(group.label)}</button>`
  ).join('');
}

function renderCatalog() {
  const items = filteredCatalog();
  const tokens = catalogTokens();
  const count = $('#catalogCount');
  const list = $('#catalogList');

  $('#catalogClear').hidden = !$('#catalogSearch').value;

  count.textContent = `${items.length} ${plural(items.length, ['упражнение', 'упражнения', 'упражнений'])}`;

  document.querySelectorAll('#catalogFilters .catalog__chip').forEach((chip) => {
    chip.classList.toggle('is-active', chip.dataset.group === catalogGroup);
  });

  if (!items.length) {
    list.innerHTML = `
      <div class="catalog__empty">
        <b>Ничего не нашлось</b>
        <span>Попробуйте другое слово или выберите другую группу.</span>
      </div>`;
    return;
  }

  if (catalogGroup !== 'all' || tokens.length) {
    list.innerHTML = items.map(catalogItemHtml).join('');
    return;
  }

  list.innerHTML = CATALOG_GROUPS.filter((group) => group.id !== 'all')
    .map((group) => {
      const groupItems = items.filter((item) => item.group === group.id);
      if (!groupItems.length) return '';
      return `<div class="catalog__group">${escapeHtml(group.label)}</div>${groupItems.map(catalogItemHtml).join('')}`;
    })
    .join('');
}

function openCatalog(initialQuery = '') {
  const dialog = $('#catalogDialog');
  $('#catalogSearch').value = initialQuery;
  catalogGroup = 'all';
  renderCatalogFilters();
  renderCatalog();
  if (!dialog.open) dialog.showModal();
  $('#catalogList').scrollTop = 0;
  const search = $('#catalogSearch');
  if (window.matchMedia('(pointer: fine)').matches) search.focus({ preventScroll: true });
}

function renderSuggestions(query = '') {
  const box = $('#nameSuggest');
  if (!box) return;

  const tokens = normalizeText(query).split(' ').filter(Boolean);
  let names;

  if (!CATALOG.length) {
    names = POPULAR_NAMES.slice();
  } else if (!tokens.length) {
    names = POPULAR_NAMES.filter((name) => CATALOG.some((item) => item.name === name));
  } else {
    names = [];
    for (const item of CATALOG) {
      if (names.length >= 8) break;
      if (names.includes(item.name)) continue;
      const name = normalizeText(item.name);
      if (tokens.every((token) => name.includes(token))) names.push(item.name);
    }
  }

  const chips = names.map(
    (name) => `<button class="suggest__item" type="button" data-suggest="${escapeHtml(name)}">${escapeHtml(name)}</button>`
  );
  chips.push('<button class="suggest__item suggest__item--more" type="button" data-open-catalog>Все упражнения →</button>');
  box.innerHTML = chips.join('');
}

function pickCatalogExercise(name) {
  const input = $('#exName');
  input.value = name;
  input.classList.remove('is-error');
  $('#catalogDialog').close();
  renderSuggestions('');
}

/* ────────────────────────────────────────────────────────────────
   Редактор упражнения
   ──────────────────────────────────────────────────────────────── */

function syncDraft() {
  $('#setsValue').textContent = String(draft.sets);
  $('#repsValue').textContent = String(draft.reps);
  $('#restValue').textContent = String(draft.rest);
  document.querySelectorAll('#restPresets .preset').forEach((button) => {
    button.classList.toggle('is-active', Number(button.dataset.rest) === draft.rest);
  });
}

function openExerciseDialog(id) {
  const existing = id ? state.program.find((ex) => ex.id === id) : null;
  draft = existing
    ? { ...existing }
    : { id: null, name: '', sets: 3, reps: 12, rest: 90 };

  $('#exerciseDialogTitle').textContent = existing ? 'Изменить упражнение' : 'Новое упражнение';
  $('#saveExerciseBtn').textContent = existing ? 'Сохранить изменения' : 'Добавить упражнение';
  $('#deleteExerciseBtn').hidden = !existing;
  $('#exName').value = draft.name;
  $('#exName').classList.remove('is-error');
  renderSuggestions('');
  syncDraft();

  const dialog = $('#exerciseDialog');
  if (!dialog.open) dialog.showModal();
  setTimeout(() => $('#exName').focus({ preventScroll: true }), 120);
}

function saveExercise(event) {
  event.preventDefault();
  if (!draft) return;

  const input = $('#exName');
  const name = input.value.trim().replace(/\s+/g, ' ');
  if (!name) {
    input.classList.add('is-error');
    input.focus();
    showToast('Введите название упражнения');
    return;
  }

  const wasEditing = Boolean(draft.id);

  if (draft.id) {
    const target = state.program.find((ex) => ex.id === draft.id);
    if (target) {
      target.name = name;
      target.sets = draft.sets;
      target.reps = draft.reps;
      target.rest = draft.rest;
    }
  } else {
    state.program.push({
      id: uid(),
      name,
      sets: draft.sets,
      reps: draft.reps,
      rest: draft.rest,
    });
  }

  saveState();
  $('#exerciseDialog').close();
  renderAll();
  showToast(wasEditing ? 'Упражнение обновлено' : 'Упражнение добавлено');
  draft = null;
}

/* ────────────────────────────────────────────────────────────────
   Настройки
   ──────────────────────────────────────────────────────────────── */

function openSettings() {
  $('#settingSound').checked = state.settings.sound;
  $('#settingVibrate').checked = state.settings.vibrate;
  const dialog = $('#settingsDialog');
  if (!dialog.open) dialog.showModal();
}

/* ────────────────────────────────────────────────────────────────
   Инициализация
   ──────────────────────────────────────────────────────────────── */

function init() {
  const stored = loadState();
  if (stored) {
    state = stored;
  } else {
    state = {
      program: DEFAULT_PROGRAM.map((ex) => ({ ...ex })),
      history: [],
      active: null,
      settings: { sound: true, vibrate: true },
    };
    saveState();
  }

  /* Подсказки названий */
  renderSuggestions('');

  /* Пресеты отдыха */
  $('#restPresets').innerHTML = REST_PRESETS.map(
    (preset) => `<button class="preset" type="button" data-rest="${preset.value}">${preset.label}</button>`
  ).join('');

  if (state.active?.restEndsAt) {
    const active = state.active;
    if (active.restEndsAt <= Date.now()) {
      active.restEndsAt = null;
      saveState();
    }
  }

  renderAll();
  switchTab(state.active ? 'workout' : 'program');

  if (state.active?.restEndsAt) {
    showRestOverlay();
    requestWakeLock();
  } else if (state.active) {
    requestWakeLock();
  }
}

/* ────────────────────────────────────────────────────────────────
   События
   ──────────────────────────────────────────────────────────────── */

/* Навигация */
$('.tabbar').addEventListener('click', (event) => {
  const tab = event.target.closest('.tab');
  if (tab) switchTab(tab.dataset.tab);
});

/* Программа */
$('#addExerciseBtn').addEventListener('click', () => openExerciseDialog());
$('#startWorkoutBtn').addEventListener('click', () => {
  if (state.active) switchTab('workout');
  else startWorkout();
});

$('#programList').addEventListener('click', (event) => {
  const emptyAdd = event.target.closest('[data-empty-add]');
  if (emptyAdd) {
    openExerciseDialog();
    return;
  }

  const move = event.target.closest('[data-move]');
  if (move) {
    const id = move.dataset.id;
    const direction = move.dataset.move;
    const index = state.program.findIndex((ex) => ex.id === id);
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (index < 0 || targetIndex < 0 || targetIndex >= state.program.length) return;
    [state.program[index], state.program[targetIndex]] = [state.program[targetIndex], state.program[index]];
    saveState();
    renderProgram();
    return;
  }

  const edit = event.target.closest('[data-edit]');
  if (edit) openExerciseDialog(edit.dataset.edit);
});

/* Тренировка */
$('#workoutRoot').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.id === 'beginBtn') startWorkout();
  else if (button.id === 'completeSetBtn') completeSet();
  else if (button.id === 'skipSetBtn') skipSet();
  else if (button.id === 'finishBtn') requestFinish();
  else if (button.id === 'openProgramBtn') switchTab('program');
});

/* История */
$('#historyRoot').addEventListener('click', (event) => {
  const start = event.target.closest('[data-history-start]');
  if (start) {
    if (state.program.length) {
      if (state.active) switchTab('workout');
      else startWorkout();
    } else {
      switchTab('program');
      showToast('Сначала добавьте упражнения в программу');
    }
  }
});

/* Оверлей отдыха */
$('#restOverlay').addEventListener('click', (event) => {
  const button = event.target.closest('[data-rest]');
  if (!button) return;
  const action = button.dataset.rest;
  if (action === 'skip') stopRest(false);
  else if (action === 'plus') adjustRest(15);
  else if (action === 'minus') adjustRest(-15);
});

/* Редактор упражнения */
$('#exerciseDialog').addEventListener('click', (event) => {
  if (event.target.closest('[data-close="exerciseDialog"]')) {
    $('#exerciseDialog').close();
    draft = null;
  }
});

$('#exerciseDialog').addEventListener('close', () => {
  draft = null;
});

$('#exName').addEventListener('input', (event) => {
  event.target.classList.remove('is-error');
  renderSuggestions(event.target.value);
});

$('#nameSuggest').addEventListener('click', (event) => {
  const catalogButton = event.target.closest('[data-open-catalog]');
  if (catalogButton) {
    openCatalog($('#exName').value.trim());
    return;
  }

  const suggestion = event.target.closest('[data-suggest]');
  if (!suggestion) return;
  const input = $('#exName');
  input.value = suggestion.dataset.suggest;
  input.classList.remove('is-error');
  input.focus({ preventScroll: true });
});

$('#restPresets').addEventListener('click', (event) => {
  const preset = event.target.closest('[data-rest]');
  if (!preset || !draft) return;
  draft.rest = clamp(Number(preset.dataset.rest) || 0, REST_MIN, REST_MAX);
  syncDraft();
});

$('#exerciseForm').addEventListener('click', (event) => {
  const stepper = event.target.closest('[data-step]');
  if (!stepper || !draft) return;
  const [field, rawDelta] = stepper.dataset.step.split(':');
  const delta = Number(rawDelta) || 0;
  if (field === 'sets') draft.sets = clamp(draft.sets + delta, SETS_MIN, SETS_MAX);
  if (field === 'reps') draft.reps = clamp(draft.reps + delta, REPS_MIN, REPS_MAX);
  if (field === 'rest') draft.rest = clamp(draft.rest + delta, REST_MIN, REST_MAX);
  syncDraft();
});

$('#exerciseForm').addEventListener('submit', saveExercise);

$('#deleteExerciseBtn').addEventListener('click', async () => {
  if (!draft?.id) return;
  const target = state.program.find((ex) => ex.id === draft.id);
  if (!target) return;
  const confirmed = await askConfirm({
    title: 'Удалить упражнение?',
    text: `«${target.name}» будет удалено из программы.`,
    okText: 'Удалить',
    danger: true,
  });
  if (!confirmed) return;
  state.program = state.program.filter((ex) => ex.id !== target.id);
  saveState();
  $('#exerciseDialog').close();
  draft = null;
  renderAll();
  showToast('Упражнение удалено');
});

/* Каталог упражнений */
$('#openCatalogBtn').addEventListener('click', () => openCatalog($('#exName').value.trim()));

$('#catalogDialog').addEventListener('click', (event) => {
  if (event.target.closest('[data-close="catalogDialog"]')) $('#catalogDialog').close();
});

$('#catalogSearch').addEventListener('input', renderCatalog);

$('#catalogSearch').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  const first = $('#catalogList .catalog__item');
  if (first) pickCatalogExercise(first.dataset.pick);
});

$('#catalogClear').addEventListener('click', () => {
  const search = $('#catalogSearch');
  search.value = '';
  renderCatalog();
  search.focus({ preventScroll: true });
});

$('#catalogFilters').addEventListener('click', (event) => {
  const chip = event.target.closest('[data-group]');
  if (!chip) return;
  catalogGroup = chip.dataset.group;
  renderCatalog();
  $('#catalogList').scrollTop = 0;
});

$('#catalogList').addEventListener('click', (event) => {
  const item = event.target.closest('[data-pick]');
  if (item) pickCatalogExercise(item.dataset.pick);
});

/* Настройки */
$('#settingsBtn').addEventListener('click', openSettings);

$('#settingsDialog').addEventListener('click', (event) => {
  if (event.target.closest('[data-close="settingsDialog"]')) $('#settingsDialog').close();
});

$('#settingSound').addEventListener('change', (event) => {
  state.settings.sound = event.target.checked;
  saveState();
  if (state.settings.sound) {
    ensureAudio();
    playBeep('tick');
  }
});

$('#settingVibrate').addEventListener('change', (event) => {
  state.settings.vibrate = event.target.checked;
  saveState();
  if (state.settings.vibrate) buzz('short');
});

$('#clearHistoryBtn').addEventListener('click', async () => {
  const confirmed = await askConfirm({
    title: 'Очистить историю?',
    text: 'Все завершённые тренировки, график и рекорды будут удалены. Программа останется.',
    okText: 'Очистить',
    danger: true,
  });
  if (!confirmed) return;
  state.history = [];
  saveState();
  renderAll();
  $('#settingsDialog').close();
  showToast('История очищена');
});

$('#resetAllBtn').addEventListener('click', async () => {
  const confirmed = await askConfirm({
    title: 'Сбросить всё?',
    text: 'Программа, история и текущая тренировка будут удалены без возможности восстановления.',
    okText: 'Сбросить',
    danger: true,
  });
  if (!confirmed) return;
  stopRest(false);
  releaseWakeLock();
  state = {
    program: [],
    history: [],
    active: null,
    settings: { sound: true, vibrate: true },
  };
  saveState();
  lastClockText = '';
  renderAll();
  switchTab('program');
  $('#settingsDialog').close();
  showToast('Все данные сброшены');
});

/* Подтверждение */
$('#confirmOk').addEventListener('click', () => {
  const dialog = $('#confirmDialog');
  dialog.returnValue = 'confirm';
  dialog.close();
});

$('#confirmCancel').addEventListener('click', () => {
  const dialog = $('#confirmDialog');
  dialog.returnValue = 'cancel';
  dialog.close();
});

$('#confirmDialog').addEventListener('close', () => {
  const resolver = confirmResolver;
  confirmResolver = null;
  if (resolver) resolver($('#confirmDialog').returnValue === 'confirm');
});

/* Итоги */
$('#resultCloseBtn').addEventListener('click', () => $('#resultDialog').close());
$('#resultHistoryBtn').addEventListener('click', () => {
  $('#resultDialog').close();
  switchTab('history');
});

/* Установка приложения */
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  if (!window.matchMedia('(display-mode: standalone)').matches) {
    $('#installBtn').hidden = false;
  }
});

$('#installBtn').addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  try {
    await deferredInstallPrompt.userChoice;
  } catch (error) {
    /* не критично */
  }
  deferredInstallPrompt = null;
  $('#installBtn').hidden = true;
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  $('#installBtn').hidden = true;
  showToast('Приложение установлено');
});

if (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone) {
  $('#installBtn').hidden = true;
}

/* Видимость вкладки: перезапрашиваем wake lock */
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state?.active) {
    requestWakeLock();
    updateSessionClock();
    if (state.active.restEndsAt) {
      if (state.active.restEndsAt <= Date.now()) stopRest(true);
      else showRestOverlay();
    }
  }
});

/* Общий цикл: часы тренировки и таймер отдыха */
setInterval(() => {
  if (!state?.active) return;
  updateSessionClock();
  if (state.active.restEndsAt) tickRest();
}, 250);

/* Service worker */
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

init();
