import type {
  LeagueDeckCount,
  LeaguePlayerDecks,
  LeagueRoundMode,
  Tournament,
  TournamentPlayer,
} from '../types/index.ts';
import { calculateSwissRounds } from './swissLogic.ts';
import { MIN_PARTICIPANTS_LEAGUE } from './seasonLogic.ts';
import { getLeagueDeckCount, hasValidLeagueDecks } from './leagueDeckLogic.ts';

export const MAX_REGISTRATION_CLOSING_DAYS = 365;
export const MAX_REGISTRATION_CLOSING_MS =
  MAX_REGISTRATION_CLOSING_DAYS * 24 * 60 * 60 * 1000;

export const MIN_LEAGUE_PLANNED_ROUNDS = 3;

const SHORT_INDONESIAN_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

export type LeagueDeckLookup =
  | Map<string, LeaguePlayerDecks>
  | Record<string, LeaguePlayerDecks | undefined>;

function lookupPlayerDeckDoc(
  lookup: LeagueDeckLookup | null | undefined,
  playerId: string
): LeaguePlayerDecks | undefined {
  if (!lookup) return undefined;
  if (lookup instanceof Map) {
    return lookup.get(playerId);
  }
  return lookup[playerId];
}

/**
 * Mengembalikan mode ronde Turnamen Liga ('auto' | 'manual').
 * Liga lama tanpa field `roundMode` dianggap 'auto'.
 */
export function getLeagueRoundMode(
  t?: Pick<Tournament, 'roundMode'> | null
): LeagueRoundMode {
  return t?.roundMode === 'manual' ? 'manual' : 'auto';
}

/**
 * Mengembalikan true bila pendaftaran liga sudah ditutup:
 * - `registrationClosed === true`, ATAU
 * - `registrationClosesAt` terisi (angka > 0) dan `now >= registrationClosesAt`.
 */
export function isRegistrationClosed(
  t?: Pick<Tournament, 'registrationClosed' | 'registrationClosesAt'> | null,
  now: number = Date.now()
): boolean {
  if (!t) return false;
  if (t.registrationClosed === true) return true;
  if (
    typeof t.registrationClosesAt === 'number' &&
    Number.isFinite(t.registrationClosesAt) &&
    t.registrationClosesAt > 0 &&
    now >= t.registrationClosesAt
  ) {
    return true;
  }
  return false;
}

/**
 * Memformat hitung mundur penutupan pendaftaran liga dalam Bahasa Indonesia.
 * Contoh: "Ditutup dalam 2 jam 10 menit", "Ditutup dalam 3 hari 4 jam", atau "Pendaftaran ditutup".
 */
export function formatRegistrationCountdown(
  t?: Pick<Tournament, 'registrationClosed' | 'registrationClosesAt'> | null,
  now: number = Date.now()
): string {
  if (isRegistrationClosed(t, now)) {
    return 'Pendaftaran ditutup';
  }

  if (
    typeof t?.registrationClosesAt === 'number' &&
    Number.isFinite(t.registrationClosesAt) &&
    t.registrationClosesAt > 0
  ) {
    const diffMs = t.registrationClosesAt - now;
    if (diffMs <= 0) {
      return 'Pendaftaran ditutup';
    }

    const totalMinutes = Math.floor(diffMs / 60000);
    const days = Math.floor(totalMinutes / (24 * 60));
    const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
    const minutes = totalMinutes % 60;

    if (days > 0) {
      return hours > 0
        ? `Ditutup dalam ${days} hari ${hours} jam`
        : `Ditutup dalam ${days} hari`;
    }
    if (hours > 0) {
      return minutes > 0
        ? `Ditutup dalam ${hours} jam ${minutes} menit`
        : `Ditutup dalam ${hours} jam`;
    }
    if (minutes > 0) {
      return `Ditutup dalam ${minutes} menit`;
    }
    return 'Ditutup dalam kurang dari 1 menit';
  }

  return 'Pendaftaran dibuka';
}

/**
 * Memformat epoch ms ke teks tanggal dan jam lokal ringkas (mis. "20 Nov 2026, 19:00").
 */
export function formatIndonesianDateTime(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '-';
  const day = String(date.getDate()).padStart(2, '0');
  const month = SHORT_INDONESIAN_MONTHS[date.getMonth()] || '';
  const year = date.getFullYear();
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${day} ${month} ${year}, ${hours}:${minutes}`;
}

/**
 * Mengonversi epoch ms ke string input `datetime-local` ("YYYY-MM-DDTHH:mm") zona waktu lokal.
 */
export function formatEpochToLocalDateTimeInput(ms?: number | null): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

/**
 * Mengurai string input `datetime-local` ("YYYY-MM-DDTHH:mm") menjadi epoch ms zona waktu lokal.
 */
export function parseLocalDateTimeInputToEpoch(val?: string | null): number | null {
  const raw = (val || '').trim();
  if (!raw) return null;
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const d = new Date(year, month, day, hour, minute, 0, 0);
  const time = d.getTime();
  return Number.isFinite(time) ? time : null;
}

export interface ClosingTimeValidationResult {
  valid: boolean;
  error?: string;
  value?: number;
}

/**
 * Validasi waktu penutupan pendaftaran: harus di masa depan (> now) dan maksimal 365 hari dari sekarang.
 */
export function validateClosingTime(
  ms: number | null | undefined,
  now: number = Date.now()
): ClosingTimeValidationResult {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) {
    return {
      valid: false,
      error: 'Waktu penutupan pendaftaran tidak valid.',
    };
  }
  const truncated = Math.trunc(ms);
  if (truncated <= now) {
    return {
      valid: false,
      error: 'Waktu penutupan pendaftaran harus di masa depan.',
    };
  }
  if (truncated - now > MAX_REGISTRATION_CLOSING_MS) {
    return {
      valid: false,
      error: `Waktu penutupan pendaftaran maksimal ${MAX_REGISTRATION_CLOSING_DAYS} hari dari sekarang.`,
    };
  }
  return {
    valid: true,
    value: truncated,
  };
}

export interface LeagueRoundGuidance {
  min: number;
  recommended: number;
  max: number;
}

/**
 * Panduan jumlah ronde Swiss berdasarkan jumlah peserta accepted.
 * Jika peserta < 4, mengembalikan null.
 */
export function getRoundGuidance(playerCount: number): LeagueRoundGuidance | null {
  if (typeof playerCount !== 'number' || !Number.isFinite(playerCount)) {
    return null;
  }
  const count = Math.floor(playerCount);
  if (count < MIN_PARTICIPANTS_LEAGUE) {
    return null;
  }
  return {
    min: MIN_LEAGUE_PLANNED_ROUNDS,
    recommended: Math.max(MIN_LEAGUE_PLANNED_ROUNDS, Math.ceil(Math.log2(count))),
    max: count - 1,
  };
}

export interface PlannedRoundsValidationResult {
  valid: boolean;
  error?: string;
  value?: number;
}

/**
 * Validasi jumlah ronde manual: harus bilangan bulat dalam [3, playerCount - 1].
 */
export function validatePlannedRounds(
  n: number | null | undefined,
  playerCount: number
): PlannedRoundsValidationResult {
  const guidance = getRoundGuidance(playerCount);
  if (!guidance) {
    return {
      valid: false,
      error: `Minimal ${MIN_PARTICIPANTS_LEAGUE} peserta accepted diperlukan untuk menentukan jumlah ronde.`,
    };
  }

  if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n)) {
    return {
      valid: false,
      error: 'Jumlah ronde harus berupa bilangan bulat.',
    };
  }

  if (n < guidance.min) {
    return {
      valid: false,
      error: `Jumlah ronde minimal adalah ${guidance.min} ronde.`,
    };
  }

  if (n > guidance.max) {
    return {
      valid: false,
      error: `Jumlah ronde maksimal tanpa lawan ulang untuk ${Math.floor(playerCount)} peserta adalah ${guidance.max} ronde.`,
    };
  }

  return {
    valid: true,
    value: n,
  };
}

export type LeagueStartBlockerCode =
  | 'min_participants'
  | 'registration_open'
  | 'planned_rounds'
  | 'incomplete_decks';

export interface LeagueStartBlockerItem {
  code: LeagueStartBlockerCode;
  message: string;
}

/**
 * Mengembalikan daftar penghambat dimulainya Turnamen Liga sesuai mode ronde dan deckCount:
 * - Peserta accepted kurang dari 4
 * - Mode manual: pendaftaran belum ditutup
 * - Mode manual: plannedRounds belum diisi atau tidak valid
 * - Ada peserta accepted tanpa deck lengkap (memakai getLeagueDeckCount(t) & hasValidLeagueDecks)
 */
export function getLeagueStartBlockers(
  t: Partial<Tournament> | null | undefined,
  players: ReadonlyArray<TournamentPlayer>,
  decksMap: LeagueDeckLookup | null | undefined,
  now: number = Date.now()
): LeagueStartBlockerItem[] {
  const blockers: LeagueStartBlockerItem[] = [];
  const acceptedPlayers = (players || []).filter((p) => p.status === 'accepted');
  const acceptedCount = acceptedPlayers.length;

  if (acceptedCount < MIN_PARTICIPANTS_LEAGUE) {
    blockers.push({
      code: 'min_participants',
      message: `Minimal ${MIN_PARTICIPANTS_LEAGUE} peserta accepted diperlukan untuk memulai turnamen Liga (saat ini: ${acceptedCount}).`,
    });
  }

  const roundMode = getLeagueRoundMode(t);
  if (roundMode === 'manual') {
    if (!isRegistrationClosed(t, now)) {
      blockers.push({
        code: 'registration_open',
        message: 'Tutup pendaftaran terlebih dahulu sebelum memulai liga mode ronde manual.',
      });
    }

    if (t?.plannedRounds == null) {
      blockers.push({
        code: 'planned_rounds',
        message: 'Jumlah ronde belum ditetapkan (mode manual).',
      });
    } else if (acceptedCount >= MIN_PARTICIPANTS_LEAGUE) {
      const roundRes = validatePlannedRounds(t.plannedRounds, acceptedCount);
      if (!roundRes.valid) {
        blockers.push({
          code: 'planned_rounds',
          message: roundRes.error || 'Jumlah ronde terencana tidak valid.',
        });
      }
    } else if (
      typeof t.plannedRounds !== 'number' ||
      !Number.isInteger(t.plannedRounds) ||
      t.plannedRounds < MIN_LEAGUE_PLANNED_ROUNDS
    ) {
      blockers.push({
        code: 'planned_rounds',
        message: `Jumlah ronde minimal adalah ${MIN_LEAGUE_PLANNED_ROUNDS} ronde.`,
      });
    }
  }

  const deckCount: LeagueDeckCount = getLeagueDeckCount(t);
  const missingDeckPlayers = acceptedPlayers.filter((p) => {
    const deckDoc = lookupPlayerDeckDoc(decksMap, p.id);
    return !hasValidLeagueDecks(deckDoc, deckCount);
  });

  if (missingDeckPlayers.length > 0) {
    const names = missingDeckPlayers.map((p) => p.name).join(', ');
    blockers.push({
      code: 'incomplete_decks',
      message: `Peserta berikut belum melengkapi ${deckCount} deck valid: ${names}.`,
    });
  }

  return blockers;
}

/**
 * Menentukan totalRounds akhir ketika Turnamen Liga dimulai berdasarkan mode ronde.
 */
export function resolveLeagueStartTotalRounds(
  t: Partial<Tournament> | null | undefined,
  acceptedCount: number
): number {
  if (getLeagueRoundMode(t) === 'manual') {
    const check = validatePlannedRounds(t?.plannedRounds, acceptedCount);
    if (!check.valid || check.value === undefined) {
      throw new Error(check.error || 'Jumlah ronde terencana tidak valid.');
    }
    return check.value;
  }
  return calculateSwissRounds(acceptedCount);
}
