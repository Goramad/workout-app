'use strict';

/* ────────────────────────────────────────────────────────────────
   Константы и состояние
   ──────────────────────────────────────────────────────────────── */

const STORE_KEY = 'workout-pwa-v1';
const APP_VERSION = '14';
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

/* Описания упражнений из free-exercise-db (общественное достояние). */
const DETAILS = window.EXERCISE_DETAILS && typeof window.EXERCISE_DETAILS === 'object'
  ? window.EXERCISE_DETAILS
  : {};
const CATALOG_DETAILS = window.CATALOG_DETAILS && typeof window.CATALOG_DETAILS === 'object'
  ? window.CATALOG_DETAILS
  : {};

const DETAIL_IMAGE_BASE = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/';
const DETAIL_SOURCE_URL = 'https://github.com/yuhonas/free-exercise-db';

const DETAIL_FALLBACK_IMAGES = {
  Burpees: ['./illustrations/burpee-1.svg', './illustrations/burpee-2.svg'],
  Jumping_Jacks: ['./illustrations/jumping-jack-1.svg', './illustrations/jumping-jack-2.svg'],
  Shadow_Boxing: ['./illustrations/shadow-box-1.svg', './illustrations/shadow-box-2.svg'],
};

const MUSCLE_LABELS = {
  abdominals: 'Пресс',
  hamstrings: 'Бицепс бедра',
  adductors: 'Приводящие мышцы',
  quadriceps: 'Квадрицепс',
  biceps: 'Бицепс',
  shoulders: 'Плечи',
  chest: 'Грудь',
  'middle back': 'Середина спины',
  'lower back': 'Поясница',
  lats: 'Широчайшие',
  triceps: 'Трицепс',
  traps: 'Трапеции',
  forearms: 'Предплечья',
  glutes: 'Ягодицы',
  calves: 'Икры',
  neck: 'Шея',
  abductors: 'Отводящие мышцы',
  'hip flexors': 'Сгибатели бедра',
};

const EQUIPMENT_LABELS = {
  barbell: 'Штанга',
  dumbbell: 'Гантели',
  machine: 'Тренажёр',
  cable: 'Блок',
  'body only': 'Своё тело',
  kettlebells: 'Гиря',
  bands: 'Резинка',
  'medicine ball': 'Медбол',
  'exercise ball': 'Фитбол',
  'e-z curl bar': 'EZ-гриф',
  'foam roll': 'Массажный ролик',
  other: 'Другое',
};

const LEVEL_LABELS = {
  beginner: 'Начальный',
  intermediate: 'Средний',
  expert: 'Продвинутый',
};

const CATEGORY_LABELS = {
  strength: 'Сила',
  stretching: 'Растяжка',
  plyometrics: 'Плиометрика',
  strongman: 'Стронгмен',
  powerlifting: 'Пауэрлифтинг',
  cardio: 'Кардио',
  'olympic weightlifting': 'Тяжёлая атлетика',
};

const CATALOG_NAME_BY_DETAIL = new Map();
const CATALOG_DETAIL_BY_NORMALIZED = new Map();
Object.entries(CATALOG_DETAILS).forEach(([name, id]) => {
  if (!CATALOG_NAME_BY_DETAIL.has(id)) CATALOG_NAME_BY_DETAIL.set(id, name);
  CATALOG_DETAIL_BY_NORMALIZED.set(normalizeText(name), id);
});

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
let catalogMode = 'editor';
let detailContext = null;
let detailRequest = 0;
let searchRequest = 0;
let searchResults = [];
const translationCache = new Map();

/* ────────────────────────────────────────────────────────────────
   Утилиты
   ──────────────────────────────────────────────────────────────── */

const $ = (selector, root = document) => root.querySelector(selector);

function on(selector, type, handler) {
  const element = $(selector);
  if (element) element.addEventListener(type, handler);
  return element;
}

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
    ...(typeof raw.detailId === 'string' && DETAILS[raw.detailId] ? { detailId: raw.detailId } : {}),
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
    <button class="catalog__item" type="button" data-detail="${escapeHtml(item.name)}" aria-label="Описание упражнения ${escapeHtml(item.name)}">
      <span class="catalog__icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M6.5 6.5v11M3.5 8.5v7M17.5 6.5v11M20.5 8.5v7M6.5 12h11"/>
        </svg>
      </span>
      <span class="catalog__text">
        <span class="catalog__name">${escapeHtml(item.name)}</span>
        <span class="catalog__meta">${escapeHtml(item.equipment || 'Без инвентаря')} · ${escapeHtml(catalogGroupLabel(item.group))}</span>
      </span>
      <svg class="catalog__plus" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="m9 5 7 7-7 7"/>
      </svg>
    </button>`;
}

function renderCatalogFilters() {
  $('#catalogFilters').innerHTML = CATALOG_GROUPS.map(
    (group) => `<button class="catalog__chip${group.id === catalogGroup ? ' is-active' : ''}" type="button" data-group="${escapeHtml(group.id)}">${escapeHtml(group.label)}</button>`
  ).join('');
}

function renderCatalog() {
  const count = $('#catalogCount');
  const list = $('#catalogList');

  if (!CATALOG.length) {
    if (count) count.textContent = 'Каталог недоступен';
    if (list) {
      list.innerHTML = `
        <div class="catalog__empty">
          <b>Каталог не загрузился</b>
          <span>Откройте «Настройки» → «Проверить обновление» и попробуйте снова.</span>
        </div>`;
    }
    return;
  }

  const items = filteredCatalog();
  const tokens = catalogTokens();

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

function openCatalog(initialQuery = '', mode = 'editor') {
  const dialog = $('#catalogDialog');
  if (!dialog || !$('#catalogList')) {
    showToast('Обновите приложение: каталог ещё не загружен');
    return;
  }
  catalogMode = mode;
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
   Описания упражнений и поиск
   ──────────────────────────────────────────────────────────────── */

function detailsIdForName(name, fallbackId) {
  const clean = String(name || '').trim();
  if (CATALOG_DETAILS[clean]) return CATALOG_DETAILS[clean];
  const normalized = CATALOG_DETAIL_BY_NORMALIZED.get(normalizeText(clean));
  if (normalized) return normalized;
  if (fallbackId && DETAILS[fallbackId]) return fallbackId;
  return null;
}

function detailNameFor(id) {
  return CATALOG_NAME_BY_DETAIL.get(id) || (DETAILS[id] && DETAILS[id].n) || 'Упражнение';
}

function detailImages(id) {
  if (DETAIL_FALLBACK_IMAGES[id]) return DETAIL_FALLBACK_IMAGES[id];
  const base = `${DETAIL_IMAGE_BASE}${encodeURIComponent(id)}/`;
  return [`${base}0.jpg`, `${base}1.jpg`];
}

function labelFrom(map, value, fallback = '') {
  if (!value) return fallback;
  return map[value] || value;
}

function updateDetailLink() {
  const button = $('#openDetailBtn');
  if (!button) return;
  if (!draft) {
    button.hidden = true;
    return;
  }
  const id = detailsIdForName($('#exName').value, draft.detailId);
  button.hidden = !id;
}

function renderDetail() {
  const ctx = detailContext;
  if (!ctx) return;
  const data = DETAILS[ctx.detailId];
  if (!data) return;

  $('#detailTitle').textContent = ctx.name;
  $('#detailEyebrow').textContent = ctx.mode === 'search' ? 'Найдено в интернете' : 'Описание упражнения';

  const muscles = [...new Set([...(data.m || []), ...(data.s || [])])]
    .map((muscle) => labelFrom(MUSCLE_LABELS, muscle))
    .filter(Boolean);

  const tags = [];
  if (data.e) tags.push(labelFrom(EQUIPMENT_LABELS, data.e));
  if (data.l) tags.push(labelFrom(LEVEL_LABELS, data.l));
  if (data.c) tags.push(labelFrom(CATEGORY_LABELS, data.c));

  const images = detailImages(ctx.detailId);
  const steps = (data.i || []).map((step) => String(step).trim()).filter(Boolean);

  $('#detailBody').innerHTML = `
    <div class="detail-gallery" id="detailGallery">
      ${images
        .map(
          (src, index) => `
        <figure class="detail-shot">
          <img src="${escapeHtml(src)}" alt="${escapeHtml(ctx.name)} — изображение ${index + 1}" loading="lazy" decoding="async" referrerpolicy="no-referrer">
          <figcaption>${index + 1} / ${images.length}</figcaption>
        </figure>`
        )
        .join('')}
      <div class="detail-shot detail-shot--failed" id="detailGalleryFallback" hidden>
        <span>Изображение недоступно без интернета</span>
      </div>
    </div>

    <div class="detail-content">
      ${
        tags.length
          ? `<div class="detail-tags">${tags.map((tag) => `<span class="detail-tag">${escapeHtml(tag)}</span>`).join('')}</div>`
          : ''
      }
      ${
        muscles.length
          ? `<div class="detail-muscles">
              <span class="field__label">Работают мышцы</span>
              <p>${escapeHtml(muscles.join(' · '))}</p>
            </div>`
          : ''
      }
      <section class="detail-section">
        <h3>Как выполнять</h3>
        ${
          steps.length
            ? `<ol class="detail-steps">${steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>`
            : '<p class="detail-empty">Пошаговое описание для этого упражнения пока недоступно.</p>'
        }
      </section>
      <p class="detail-source">
        Описание и фото: <a href="${DETAIL_SOURCE_URL}" target="_blank" rel="noopener noreferrer">free-exercise-db</a>,
        общественное достояние (Unlicense).${DETAIL_FALLBACK_IMAGES[ctx.detailId] ? ' Схемы выполнения нарисованы для приложения.' : ''}${ctx.translateName ? ' Название переведено автоматически.' : ''}
      </p>
    </div>`;

  $('#detailBody').scrollTop = 0;
  bindDetailImages();
  renderDetailActions();
}

function bindDetailImages() {
  const gallery = $('#detailGallery');
  if (!gallery) return;
  const images = [...gallery.querySelectorAll('img')];
  images.forEach((img) => {
    const fail = () => {
      const shot = img.closest('.detail-shot');
      if (shot) shot.remove();
      const left = gallery.querySelectorAll('img').length;
      if (!left) {
        const fallback = $('#detailGalleryFallback');
        if (fallback) fallback.hidden = false;
      }
    };
    img.addEventListener('error', fail, { once: true });
    if (img.complete && img.naturalWidth === 0) fail();
  });
}

function renderDetailActions() {
  const ctx = detailContext;
  if (!ctx) return;

  const buttons = [];
  if (ctx.mode === 'search' || (ctx.mode === 'catalog' && catalogMode === 'editor')) {
    buttons.push(
      `<button class="btn btn--primary btn--block" type="button" data-detail-action="choose"${ctx.translateName ? ' disabled' : ''}>${
        ctx.translateName ? 'Переводим название…' : 'Выбрать это упражнение'
      }</button>`
    );
  } else if (ctx.mode === 'catalog' || ctx.mode === 'browse') {
    buttons.push('<button class="btn btn--primary btn--block" type="button" data-detail-action="add">Добавить в программу</button>');
  }
  buttons.push('<button class="btn btn--ghost btn--block" type="button" data-detail-action="close">Закрыть</button>');

  $('#detailActions').innerHTML = buttons.join('');
}

function openDetailByCatalogName(name) {
  const id = detailsIdForName(name);
  if (!id) {
    pickCatalogExercise(name);
    return;
  }
  openDetail(id, { mode: 'catalog', name });
}

function openDetail(detailId, options = {}) {
  const data = DETAILS[detailId];
  if (!data) {
    showToast(
      Object.keys(DETAILS).length
        ? 'Описание не найдено'
        : 'Описания не загрузились: Настройки → Проверить обновление'
    );
    return;
  }

  const dialog = $('#detailDialog');
  if (!dialog) {
    if (catalogMode === 'editor') pickCatalogExercise(options.name || detailNameFor(detailId));
    else showToast('Обновите приложение, чтобы открыть описание');
    return;
  }

  detailContext = {
    detailId,
    name: options.name || detailNameFor(detailId),
    mode: options.mode || 'catalog',
    translateName: Boolean(options.translateName),
  };

  const token = ++detailRequest;
  renderDetail();

  if (!dialog.open) dialog.showModal();

  if (detailContext.translateName) {
    translateText(data.n, 'en', 'ru')
      .then((translated) => {
        if (token !== detailRequest || !detailContext || detailContext.detailId !== detailId) return;
        detailContext.name = translated;
        detailContext.translateName = false;
        const title = $('#detailTitle');
        if (title) title.textContent = translated;
        renderDetailActions();
      })
      .catch(() => {
        if (token !== detailRequest || !detailContext || detailContext.detailId !== detailId) return;
        detailContext.translateName = false;
        renderDetailActions();
      });
  }
}

function chooseDetailExercise() {
  const ctx = detailContext;
  if (!ctx || !draft || ctx.translateName) return;

  const input = $('#exName');
  input.value = ctx.name;
  input.classList.remove('is-error');
  draft.detailId = ctx.detailId;
  draft.detailName = ctx.name;

  updateDetailLink();
  renderSuggestions(ctx.name);

  $('#detailDialog').close();
  if ($('#catalogDialog').open) $('#catalogDialog').close();
  if ($('#searchDialog').open) $('#searchDialog').close();

  showToast('Название подставлено');
  setTimeout(() => input.focus({ preventScroll: true }), 80);
}

function addDetailExerciseToProgram() {
  const ctx = detailContext;
  if (!ctx) return;

  state.program.push({
    id: uid(),
    name: ctx.name,
    sets: 3,
    reps: 12,
    rest: 90,
    detailId: ctx.detailId,
  });
  saveState();
  renderAll();

  $('#detailDialog').close();
  if ($('#catalogDialog').open) $('#catalogDialog').close();
  if ($('#exerciseDialog').open) {
    $('#exerciseDialog').close();
    draft = null;
  }

  switchTab('program');
  showToast('Упражнение добавлено в программу');
}

async function translateText(text, from = 'ru', to = 'en') {
  const clean = String(text || '').trim();
  if (!clean) throw new Error('empty text');
  const key = `${from}:${to}:${clean}`;
  if (translationCache.has(key)) return translationCache.get(key);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const url =
      'https://translate.googleapis.com/translate_a/single?client=gtx' +
      `&sl=${encodeURIComponent(from)}&tl=${encodeURIComponent(to)}&dt=t&q=${encodeURIComponent(clean)}`;
    const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    if (!response.ok) throw new Error(`translate http ${response.status}`);
    const data = await response.json();
    const result = (Array.isArray(data && data[0]) ? data[0] : [])
      .map((part) => (part && part[0]) || '')
      .join('')
      .trim();
    if (!result) throw new Error('empty translation');
    translationCache.set(key, result);
    return result;
  } finally {
    clearTimeout(timer);
  }
}

function searchDetailIndex(query) {
  const normalizedQuery = normalizeText(query);
  const stopWords = new Set(['exercise', 'exercises', 'the', 'with', 'and', 'on', 'of', 'a', 'to', 'for']);
  const tokens = normalizedQuery.split(' ').filter((token) => token.length > 1 && !stopWords.has(token));
  if (!tokens.length) return [];

  const scored = [];
  for (const [id, data] of Object.entries(DETAILS)) {
    const name = normalizeText(data.n);
    const words = name.split(' ');
    let score = 0;
    let matched = 0;

    for (const token of tokens) {
      const variants = [token];
      if (token.length > 3 && token.endsWith('s')) variants.push(token.slice(0, -1));

      let tokenScore = 0;
      for (const variant of variants) {
        if (words.includes(variant)) tokenScore = Math.max(tokenScore, 6);
        else if (name.includes(variant)) tokenScore = Math.max(tokenScore, 3);
        else if (
          variant.length > 4 &&
          words.some((word) => word.startsWith(variant.slice(0, Math.max(4, variant.length - 2))))
        ) {
          tokenScore = Math.max(tokenScore, 1);
        }
      }

      if (tokenScore) {
        score += tokenScore;
        matched += 1;
      }
    }

    if (!score) continue;
    if (name === normalizedQuery) score += 24;
    else if (name.startsWith(normalizedQuery) || normalizedQuery.startsWith(name)) score += 8;
    score += matched * 2;

    scored.push({ id, score });
  }

  scored.sort((a, b) => b.score - a.score || a.id.length - b.id.length);
  return scored.slice(0, 8).map((item) => ({ id: item.id, data: DETAILS[item.id] }));
}

function renderSearchResults(results, meta) {
  const status = $('#searchStatus');
  const list = $('#searchResults');

  if (!results.length) {
    status.textContent = meta.translated ? `Перевод запроса: «${meta.english}»` : '';
    list.innerHTML = `
      <div class="search__empty">
        <b>${meta.translationFailed ? 'Нет связи с интернетом' : 'Ничего не нашлось'}</b>
        <span>${
          meta.translationFailed
            ? 'Не удалось перевести название. Проверьте соединение или добавьте упражнение вручную — подходы и отдых можно указать в редакторе.'
            : 'Попробуйте назвать упражнение иначе или добавьте его вручную — подходы и отдых можно указать в редакторе.'
        }</span>
      </div>`;
    return;
  }

  const countText = `${results.length} ${plural(results.length, ['вариант', 'варианта', 'вариантов'])}`;
  status.textContent = meta.translated
    ? `Перевод запроса: «${meta.english}» · ${countText}`
    : `Найдено: ${countText}`;

  list.innerHTML = results
    .map(({ id, data }) => {
      const muscles = [...new Set([...(data.m || []), ...(data.s || [])])]
        .slice(0, 3)
        .map((muscle) => labelFrom(MUSCLE_LABELS, muscle))
        .filter(Boolean);
      const metaLine = [
        labelFrom(EQUIPMENT_LABELS, data.e),
        muscles.join(' · '),
      ].filter(Boolean).join(' — ');
      const snippet = (data.i && data.i[0]) || '';
      return `
        <button class="search__item" type="button" data-search-pick="${escapeHtml(id)}">
          <span class="search__body">
            <span class="search__name">${escapeHtml(data.n)}</span>
            ${metaLine ? `<span class="search__meta">${escapeHtml(metaLine)}</span>` : ''}
            ${snippet ? `<span class="search__snippet">${escapeHtml(snippet.length > 110 ? `${snippet.slice(0, 108)}…` : snippet)}</span>` : ''}
          </span>
          <svg class="search__chevron" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m9 5 7 7-7 7"/>
          </svg>
        </button>`;
    })
    .join('');
}

async function openOnlineSearch() {
  if (!draft) return;

  const input = $('#exName');
  const raw = input.value.trim();
  if (!raw) {
    input.classList.add('is-error');
    input.focus();
    showToast('Сначала введите название упражнения');
    return;
  }

  const known = detailsIdForName(raw, draft.detailId);
  if (known) {
    openDetail(known, { mode: 'editor', name: raw });
    return;
  }

  const dialog = $('#searchDialog');
  if (!dialog || !$('#searchStatus') || !$('#searchResults')) {
    showToast('Обновите приложение, чтобы использовать поиск');
    return;
  }
  $('#searchStatus').textContent = 'Переводим запрос и ищем в базе…';
  $('#searchResults').innerHTML = '<div class="search__loading">Подождите несколько секунд</div>';
  if (!dialog.open) dialog.showModal();

  const token = ++searchRequest;
  let english = raw;
  let translated = false;
  let translationFailed = false;

  if (/[а-яё]/i.test(raw)) {
    try {
      const contextInput = /упражнени/i.test(raw) ? raw : `${raw} упражнение`;
      const result = await translateText(contextInput, 'ru', 'en');
      if (result) {
        english = result.replace(/\s+exercises?$/i, '').trim() || result;
        translated = true;
      }
    } catch (error) {
      translationFailed = true;
    }
  }

  if (token !== searchRequest) return;

  const results = searchDetailIndex(english);
  searchResults = results;
  renderSearchResults(results, { raw, english, translated, translationFailed });
}

function pickSearchResult(id) {
  const data = DETAILS[id];
  if (!data) return;
  if ($('#searchDialog').open) $('#searchDialog').close();
  const knownName = CATALOG_NAME_BY_DETAIL.get(id);
  openDetail(id, {
    mode: 'search',
    name: knownName || data.n,
    translateName: !knownName,
  });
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
    ? { ...existing, detailName: existing.name }
    : { id: null, name: '', sets: 3, reps: 12, rest: 90 };

  $('#exerciseDialogTitle').textContent = existing ? 'Изменить упражнение' : 'Новое упражнение';
  $('#saveExerciseBtn').textContent = existing ? 'Сохранить изменения' : 'Добавить упражнение';
  $('#deleteExerciseBtn').hidden = !existing;
  $('#exName').value = draft.name;
  $('#exName').classList.remove('is-error');
  renderSuggestions('');
  updateDetailLink();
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
  const detailId = detailsIdForName(name, draft.detailId);

  if (draft.id) {
    const target = state.program.find((ex) => ex.id === draft.id);
    if (target) {
      target.name = name;
      target.sets = draft.sets;
      target.reps = draft.reps;
      target.rest = draft.rest;
      if (detailId) target.detailId = detailId;
      else delete target.detailId;
    }
  } else {
    state.program.push({
      id: uid(),
      name,
      sets: draft.sets,
      reps: draft.reps,
      rest: draft.rest,
      ...(detailId ? { detailId } : {}),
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
  const versionHint = $('#appVersionHint');
  if (versionHint) versionHint.textContent = `Данные хранятся только на этом устройстве · версия ${APP_VERSION}`;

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
  if (draft?.detailName && event.target.value.trim() !== draft.detailName) {
    draft.detailId = null;
    draft.detailName = null;
  }
  renderSuggestions(event.target.value);
  updateDetailLink();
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
  const value = suggestion.dataset.suggest;
  input.value = value;
  input.classList.remove('is-error');
  if (draft) {
    const id = CATALOG_DETAILS[value];
    draft.detailId = id || null;
    draft.detailName = id ? value : null;
  }
  updateDetailLink();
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
$('#openCatalogBtn').addEventListener('click', () => openCatalog($('#exName').value.trim(), 'editor'));
on('#browseCatalogBtn', 'click', () => openCatalog('', 'browse'));

$('#catalogDialog').addEventListener('click', (event) => {
  if (event.target.closest('[data-close="catalogDialog"]')) $('#catalogDialog').close();
});

$('#catalogSearch').addEventListener('input', renderCatalog);

$('#catalogSearch').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  const first = $('#catalogList .catalog__item');
  if (first) openDetailByCatalogName(first.dataset.detail);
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
  const item = event.target.closest('[data-detail]');
  if (item) openDetailByCatalogName(item.dataset.detail);
});

/* Описание упражнения */
on('#openDetailBtn', 'click', () => {
  if (!draft) return;
  const id = detailsIdForName($('#exName').value, draft.detailId);
  if (id) openDetail(id, { mode: 'editor', name: $('#exName').value.trim() || detailNameFor(id) });
});

on('#findOnlineBtn', 'click', openOnlineSearch);

on('#detailDialog', 'click', (event) => {
  if (event.target.closest('[data-close="detailDialog"]')) {
    $('#detailDialog').close();
    return;
  }
  const action = event.target.closest('[data-detail-action]');
  if (!action) return;
  if (action.dataset.detailAction === 'choose') chooseDetailExercise();
  else if (action.dataset.detailAction === 'add') addDetailExerciseToProgram();
  else if (action.dataset.detailAction === 'close') $('#detailDialog').close();
});

on('#detailDialog', 'close', () => {
  detailContext = null;
});

/* Поиск упражнения в интернете */
on('#searchDialog', 'click', (event) => {
  if (event.target.closest('[data-close="searchDialog"]')) {
    $('#searchDialog').close();
    return;
  }
  const item = event.target.closest('[data-search-pick]');
  if (item) pickSearchResult(item.dataset.searchPick);
});

on('#searchDialog', 'close', () => {
  searchRequest += 1;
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

on('#updateAppBtn', 'click', async () => {
  const button = $('#updateAppBtn');
  if (!navigator.onLine) {
    showToast('Нет интернета — обновиться не получится');
    return;
  }
  button.disabled = true;
  button.textContent = 'Обновляем…';
  try {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((key) => key.startsWith('workout-pwa-')).map((key) => caches.delete(key))
    );
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
    }
  } catch (error) {
    /* перезагрузка всё равно попробует взять свежие файлы из сети */
  }
  button.textContent = 'Готово, перезагружаем…';
  location.reload();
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
