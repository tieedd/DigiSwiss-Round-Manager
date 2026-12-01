import type {
  DeckColor,
  LeagueDeckCount,
  LeagueDeckEntry,
  LeagueDeckList,
  LeaguePlayerDecks,
  Tournament,
  TournamentPlayer,
} from '../types/index.ts';
import { OFFICIAL_DECK_COLORS } from './deckExportLogic.ts';
import { formatSeasonLabel, MIN_PARTICIPANTS_LEAGUE } from './seasonLogic.ts';

export const MAX_LEAGUE_DECK_NAME_LENGTH = 40;

export interface SingleLeagueDeckValidationResult {
  valid: boolean;
  error?: string;
  sanitized?: LeagueDeckEntry;
}

export interface LeagueDecksValidationResult {
  valid: boolean;
  error?: string;
  sanitized?: LeagueDeckList;
}

/** Alias kompatibilitas mundur */
export type LeagueTwoDecksValidationResult = LeagueDecksValidationResult;

/**
 * Mengembalikan jumlah deck liga untuk turnamen (1 atau 2).
 * Turnamen liga lama tanpa field `deckCount` dianggap 2 deck.
 */
export function getLeagueDeckCount(
  tournament?: Pick<Tournament, 'deckCount'> | null
): LeagueDeckCount {
  return tournament?.deckCount === 1 ? 1 : 2;
}

/**
 * Mengambil slice deck sesuai mode (0..deckCount-1) tanpa menghapus/mengubah data sumber.
 */
export function normalizeDecksForMode(
  decks: ReadonlyArray<LeagueDeckEntry> | null | undefined,
  deckCount: LeagueDeckCount = 2
): LeagueDeckEntry[] {
  if (!Array.isArray(decks) || decks.length === 0) return [];
  const count = deckCount === 1 ? 1 : 2;
  return decks.slice(0, count).map((d) => ({
    name: String(d?.name ?? ''),
    colors: Array.isArray(d?.colors) ? [...d.colors] : [],
  }));
}

function sanitizeColors(colors?: ReadonlyArray<string> | null): DeckColor[] {
  if (!colors || !Array.isArray(colors)) return [];
  const validSet = new Set<DeckColor>();
  for (const c of colors) {
    if (OFFICIAL_DECK_COLORS.includes(c as DeckColor)) {
      validSet.add(c as DeckColor);
    }
  }
  return Array.from(validSet);
}

/**
 * Validasi 1 entri deck liga (nama wajib <= 40 karakter, minimal 1 warna resmi).
 */
export function validateSingleLeagueDeck(
  deck: Partial<LeagueDeckEntry> | null | undefined,
  label: string = 'Deck'
): SingleLeagueDeckValidationResult {
  const cleanName = (deck?.name || '').trim();
  if (!cleanName) {
    return {
      valid: false,
      error: `Nama ${label} tidak boleh kosong.`,
    };
  }
  if (cleanName.length > MAX_LEAGUE_DECK_NAME_LENGTH) {
    return {
      valid: false,
      error: `Nama ${label} maksimal ${MAX_LEAGUE_DECK_NAME_LENGTH} karakter.`,
    };
  }

  const rawColors = Array.isArray(deck?.colors) ? deck.colors : [];
  if (rawColors.length === 0) {
    return {
      valid: false,
      error: `Pilih minimal 1 warna untuk ${label}.`,
    };
  }

  const invalidColor = rawColors.find(
    (c) => !OFFICIAL_DECK_COLORS.includes(c as DeckColor)
  );
  if (invalidColor) {
    return {
      valid: false,
      error: `Warna "${invalidColor}" pada ${label} tidak valid.`,
    };
  }

  return {
    valid: true,
    sanitized: {
      name: cleanName,
      colors: sanitizeColors(rawColors),
    },
  };
}

/**
 * Validasi deck liga untuk mode 1 atau 2 deck:
 * - Mode 1 deck: validasi Deck 1 (nama 1..40, >= 1 warna resmi)
 * - Mode 2 deck: validasi Deck 1 & Deck 2, dan nama tidak boleh sama (case-insensitive)
 * Mendukung pemanggilan array `(decks, deckCount)` maupun legacy 2 argumen `(deck1, deck2)`.
 */
export function validateLeagueDecksSubmission(
  decks: ReadonlyArray<Partial<LeagueDeckEntry> | null | undefined>,
  deckCount?: LeagueDeckCount
): LeagueDecksValidationResult;
export function validateLeagueDecksSubmission(
  deck1: Partial<LeagueDeckEntry> | null | undefined,
  deck2: Partial<LeagueDeckEntry> | null | undefined
): LeagueDecksValidationResult;
export function validateLeagueDecksSubmission(
  arg1:
    | ReadonlyArray<Partial<LeagueDeckEntry> | null | undefined>
    | Partial<LeagueDeckEntry>
    | null
    | undefined,
  arg2?: Partial<LeagueDeckEntry> | LeagueDeckCount | null | undefined
): LeagueDecksValidationResult {
  let deck1: Partial<LeagueDeckEntry> | null | undefined;
  let deck2: Partial<LeagueDeckEntry> | null | undefined;
  let count: LeagueDeckCount = 2;

  if (Array.isArray(arg1)) {
    count = arg2 === 1 ? 1 : 2;
    deck1 = arg1[0];
    deck2 = arg1[1];
  } else {
    deck1 = arg1 as Partial<LeagueDeckEntry> | null | undefined;
    deck2 = arg2 as Partial<LeagueDeckEntry> | null | undefined;
    count = 2;
  }

  const res1 = validateSingleLeagueDeck(deck1, 'Deck 1');
  if (!res1.valid || !res1.sanitized) {
    return { valid: false, error: res1.error };
  }

  if (count === 1) {
    return {
      valid: true,
      sanitized: [res1.sanitized],
    };
  }

  const res2 = validateSingleLeagueDeck(deck2, 'Deck 2');
  if (!res2.valid || !res2.sanitized) {
    return { valid: false, error: res2.error };
  }

  if (
    res1.sanitized.name.toLowerCase() === res2.sanitized.name.toLowerCase()
  ) {
    return {
      valid: false,
      error:
        'Nama Deck 1 dan Deck 2 tidak boleh sama (tanpa membedakan huruf besar/kecil).',
    };
  }

  return {
    valid: true,
    sanitized: [res1.sanitized, res2.sanitized],
  };
}

/**
 * Memeriksa apakah dokumen deck liga milik peserta lengkap dan valid sesuai mode `deckCount` (default 2).
 */
export function hasValidLeagueDecks(
  deckDoc?:
    | Partial<LeaguePlayerDecks>
    | { decks?: ReadonlyArray<Partial<LeagueDeckEntry>> }
    | null,
  deckCount: LeagueDeckCount = 2
): boolean {
  const count: LeagueDeckCount = deckCount === 1 ? 1 : 2;
  if (!deckDoc || !Array.isArray(deckDoc.decks) || deckDoc.decks.length < count) {
    return false;
  }
  return validateLeagueDecksSubmission(deckDoc.decks, count).valid;
}

/**
 * Alias kompatibilitas mundur untuk memeriksa 2 deck liga valid.
 */
export function hasValidTwoLeagueDecks(
  deckDoc?: Partial<LeaguePlayerDecks> | null
): boolean {
  return hasValidLeagueDecks(deckDoc, 2);
}

type DeckLookup =
  | Map<string, LeaguePlayerDecks>
  | Record<string, LeaguePlayerDecks | undefined>;

function lookupPlayerDecks(
  lookup: DeckLookup | null | undefined,
  playerId: string
): LeaguePlayerDecks | undefined {
  if (!lookup) return undefined;
  if (lookup instanceof Map) {
    return lookup.get(playerId);
  }
  return lookup[playerId];
}

/**
 * Mengembalikan daftar peserta berstatus 'accepted' (termasuk manual)
 * yang belum melengkapi deck valid sesuai mode `deckCount` (default 2).
 */
export function getPlayersWithIncompleteLeagueDecks(
  players: ReadonlyArray<TournamentPlayer>,
  deckDocs: DeckLookup | null | undefined,
  deckCount: LeagueDeckCount = 2
): TournamentPlayer[] {
  if (!players || players.length === 0) return [];
  return players.filter((p) => {
    if (p.status !== 'accepted') return false;
    const deckDoc = lookupPlayerDecks(deckDocs, p.id);
    return !hasValidLeagueDecks(deckDoc, deckCount);
  });
}

export interface LeagueStartValidationResult {
  canStart: boolean;
  acceptedCount: number;
  minRequired: number;
  missingDeckPlayers: TournamentPlayer[];
  errorMessage?: string;
}

export interface IncompleteDecksDescription {
  isComplete: boolean;
  deckCount: LeagueDeckCount;
  playerId?: string;
  playerName?: string;
  missingDecks: Array<'Deck 1' | 'Deck 2'>;
  duplicateNames: boolean;
  summary: string;
}

const SHORT_MONTHS_ID = [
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

function formatReminderDeadline(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return 'diatur organizer';
  const day = String(date.getDate()).padStart(2, '0');
  const month = SHORT_MONTHS_ID[date.getMonth()] || '';
  const year = date.getFullYear();
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${day} ${month} ${year}, ${hours}:${minutes}`;
}

function describeSingleDeckGap(
  deck: Partial<LeagueDeckEntry> | null | undefined,
  label: 'Deck 1' | 'Deck 2'
): {
  valid: boolean;
  part: string | null;
  sanitized?: LeagueDeckEntry;
} {
  const cleanName = (deck?.name || '').trim();
  const hasValidName =
    cleanName.length > 0 && cleanName.length <= MAX_LEAGUE_DECK_NAME_LENGTH;
  const rawColors = Array.isArray(deck?.colors) ? deck.colors : [];
  const validColors = sanitizeColors(rawColors);
  const hasValidColors =
    validColors.length > 0 && validColors.length === rawColors.length;

  if (hasValidName && hasValidColors) {
    return {
      valid: true,
      part: null,
      sanitized: { name: cleanName, colors: validColors },
    };
  }

  const missingName = !hasValidName;
  const missingColor = !hasValidColors;

  let gapLabel = 'nama dan warna';
  if (missingName && !missingColor) {
    gapLabel = 'nama';
  } else if (!missingName && missingColor) {
    gapLabel = 'warna';
  }

  return {
    valid: false,
    part: `${label} (${gapLabel})`,
  };
}

type DeckDocCandidate =
  | Partial<LeaguePlayerDecks>
  | { decks?: ReadonlyArray<Partial<LeagueDeckEntry>> }
  | null
  | undefined;

/**
 * Menjelaskan ketidaklengkapan deck per peserta sesuai mode `deckCount` (1 atau 2).
 * Menyebutkan Deck 1 dan/atau Deck 2 beserta bagian yang kurang (nama dan/atau warna).
 * Pada mode 1 deck hanya memeriksa dan menyebut Deck 1.
 */
export function describeIncompleteDecks(
  player: Pick<TournamentPlayer, 'id' | 'name'> | null | undefined,
  deckDoc: DeckDocCandidate,
  deckCount?: LeagueDeckCount
): IncompleteDecksDescription;
export function describeIncompleteDecks(
  deckDoc?: DeckDocCandidate,
  deckCount?: LeagueDeckCount
): IncompleteDecksDescription;
export function describeIncompleteDecks(
  arg1?: Pick<TournamentPlayer, 'id' | 'name'> | DeckDocCandidate,
  arg2?: DeckDocCandidate | LeagueDeckCount,
  arg3?: LeagueDeckCount
): IncompleteDecksDescription {
  const isPlayerFirstArg =
    Boolean(arg1) &&
    typeof arg1 === 'object' &&
    'name' in (arg1 as Record<string, unknown>) &&
    !('decks' in (arg1 as Record<string, unknown>));

  const player = isPlayerFirstArg
    ? (arg1 as Pick<TournamentPlayer, 'id' | 'name'>)
    : undefined;
  const deckDoc = (isPlayerFirstArg ? arg2 : arg1) as DeckDocCandidate;
  const rawCount = isPlayerFirstArg ? arg3 : (arg2 as LeagueDeckCount | undefined);
  const count: LeagueDeckCount = rawCount === 1 ? 1 : 2;

  const rawDecks =
    deckDoc && Array.isArray(deckDoc.decks) ? deckDoc.decks : [];

  const g1 = describeSingleDeckGap(rawDecks[0], 'Deck 1');
  if (count === 1) {
    if (g1.valid) {
      return {
        isComplete: true,
        deckCount: 1,
        ...(player ? { playerId: player.id, playerName: player.name } : {}),
        missingDecks: [],
        duplicateNames: false,
        summary: 'Deck 1 lengkap',
      };
    }
    return {
      isComplete: false,
      deckCount: 1,
      ...(player ? { playerId: player.id, playerName: player.name } : {}),
      missingDecks: ['Deck 1'],
      duplicateNames: false,
      summary: `kurang ${g1.part}`,
    };
  }

  const g2 = describeSingleDeckGap(rawDecks[1], 'Deck 2');
  const missingDecks: Array<'Deck 1' | 'Deck 2'> = [];
  const missingParts: string[] = [];
  if (!g1.valid && g1.part) {
    missingDecks.push('Deck 1');
    missingParts.push(g1.part);
  }
  if (!g2.valid && g2.part) {
    missingDecks.push('Deck 2');
    missingParts.push(g2.part);
  }

  if (missingParts.length > 0) {
    return {
      isComplete: false,
      deckCount: 2,
      ...(player ? { playerId: player.id, playerName: player.name } : {}),
      missingDecks,
      duplicateNames: false,
      summary: `kurang ${missingParts.join(' & ')}`,
    };
  }

  if (
    g1.sanitized &&
    g2.sanitized &&
    g1.sanitized.name.toLowerCase() === g2.sanitized.name.toLowerCase()
  ) {
    return {
      isComplete: false,
      deckCount: 2,
      ...(player ? { playerId: player.id, playerName: player.name } : {}),
      missingDecks: [],
      duplicateNames: true,
      summary: 'nama Deck 1 dan Deck 2 sama',
    };
  }

  return {
    isComplete: true,
    deckCount: 2,
    ...(player ? { playerId: player.id, playerName: player.name } : {}),
    missingDecks: [],
    duplicateNames: false,
    summary: '2 Deck lengkap',
  };
}

/**
 * Menyusun teks pengingat siap salin bagi peserta liga yang belum melengkapi deck.
 * Jika semua peserta accepted telah lengkap, mengembalikan string kosong ("").
 */
export function buildMissingDecksReminderText(
  tournament: Pick<
    Tournament,
    'name' | 'season' | 'deckCount' | 'registrationClosesAt'
  >,
  players: ReadonlyArray<TournamentPlayer>,
  decksMap: DeckLookup | null | undefined
): string {
  const count = getLeagueDeckCount(tournament);
  const missingPlayers = getPlayersWithIncompleteLeagueDecks(
    players,
    decksMap,
    count
  );
  if (missingPlayers.length === 0) {
    return '';
  }

  const seasonLabel = formatSeasonLabel(tournament?.season);
  const leagueName = (tournament?.name || 'Turnamen Liga').trim();
  const titleLine = seasonLabel
    ? `Pengingat deck - ${leagueName} (${seasonLabel})`
    : `Pengingat deck - ${leagueName}`;

  const lines = [
    titleLine,
    `Belum melengkapi ${count} deck (nama dan warna):`,
  ];

  missingPlayers.forEach((player, idx) => {
    const deckDoc = lookupPlayerDecks(decksMap, player.id);
    const desc = describeIncompleteDecks(player, deckDoc, count);
    lines.push(`${idx + 1}. ${player.name} - ${desc.summary}`);
  });

  const deadlineText =
    typeof tournament?.registrationClosesAt === 'number' &&
    Number.isFinite(tournament.registrationClosesAt) &&
    tournament.registrationClosesAt > 0
      ? formatReminderDeadline(tournament.registrationClosesAt)
      : 'diatur organizer';

  lines.push(`Batas pendaftaran: ${deadlineText}.`);
  lines.push('Mohon isi di aplikasi DigiSwiss sebelum ronde dimulai.');

  return lines.join('\n');
}

export interface LeagueStartBlocker {
  code: 'min_participants' | 'incomplete_decks';
  message: string;
}

export interface LeagueStartBlockersResult {
  canStart: boolean;
  deckCount: LeagueDeckCount;
  acceptedCount: number;
  minRequired: number;
  missingDeckPlayers: TournamentPlayer[];
  blockers: LeagueStartBlocker[];
  errorMessage?: string;
}

/**
 * Mengembalikan seluruh penghambat dimulainya Turnamen Liga sesuai `deckCount`:
 * 1. Minimal 4 peserta 'accepted'
 * 2. Seluruh peserta 'accepted' memiliki `deckCount` deck valid
 */
export function getLeagueStartBlockers(
  players: ReadonlyArray<TournamentPlayer>,
  deckDocs: DeckLookup | null | undefined,
  deckCount: LeagueDeckCount = 2
): LeagueStartBlockersResult {
  const count: LeagueDeckCount = deckCount === 1 ? 1 : 2;
  const acceptedPlayers = (players || []).filter(
    (p) => p.status === 'accepted'
  );
  const acceptedCount = acceptedPlayers.length;
  const missingDeckPlayers = getPlayersWithIncompleteLeagueDecks(
    acceptedPlayers,
    deckDocs,
    count
  );

  const blockers: LeagueStartBlocker[] = [];
  if (acceptedCount < MIN_PARTICIPANTS_LEAGUE) {
    blockers.push({
      code: 'min_participants',
      message: `Minimal ${MIN_PARTICIPANTS_LEAGUE} peserta accepted diperlukan untuk memulai turnamen Liga (saat ini: ${acceptedCount}).`,
    });
  }
  if (missingDeckPlayers.length > 0) {
    const names = missingDeckPlayers.map((p) => p.name).join(', ');
    blockers.push({
      code: 'incomplete_decks',
      message: `Turnamen Liga belum dapat dimulai. Peserta berikut belum mengisi ${count} deck valid: ${names}.`,
    });
  }

  return {
    canStart: blockers.length === 0,
    deckCount: count,
    acceptedCount,
    minRequired: MIN_PARTICIPANTS_LEAGUE,
    missingDeckPlayers,
    blockers,
    errorMessage: blockers[0]?.message,
  };
}

/**
 * Memeriksa seluruh syarat memulai Turnamen Liga:
 * 1. Minimal 4 peserta berstatus 'accepted'
 * 2. Seluruh peserta 'accepted' (termasuk manual) wajib memiliki `deckCount` deck valid (default 2)
 */
export function validateLeagueStartRequirements(
  players: ReadonlyArray<TournamentPlayer>,
  deckDocs: DeckLookup | null | undefined,
  deckCount: LeagueDeckCount = 2
): LeagueStartValidationResult {
  const res = getLeagueStartBlockers(players, deckDocs, deckCount);
  return {
    canStart: res.canStart,
    acceptedCount: res.acceptedCount,
    minRequired: res.minRequired,
    missingDeckPlayers: res.missingDeckPlayers,
    ...(res.errorMessage ? { errorMessage: res.errorMessage } : {}),
  };
}

/**
 * Ringkasan teks untuk log audit DECK_EDITED.
 */
export function formatLeagueDecksAuditSummary(
  deckDoc?: Partial<LeaguePlayerDecks> | null,
  deckCount?: LeagueDeckCount
): string {
  const rawList: ReadonlyArray<LeagueDeckEntry> =
    deckDoc && Array.isArray(deckDoc.decks) ? deckDoc.decks : [];
  const deckList = deckCount ? rawList.slice(0, deckCount) : rawList;
  if (deckList.length === 0) {
    return 'Belum isi deck';
  }
  const d1 = deckList[0];
  const part1 = d1?.name
    ? `Deck 1: ${d1.name} [${(d1.colors || []).join('/')}]`
    : 'Deck 1: -';
  if (deckCount === 1 || (!deckCount && deckList.length === 1)) {
    return part1;
  }
  const d2 = deckList[1];
  const part2 = d2?.name
    ? `Deck 2: ${d2.name} [${(d2.colors || []).join('/')}]`
    : 'Deck 2: -';
  return `${part1} | ${part2}`;
}
