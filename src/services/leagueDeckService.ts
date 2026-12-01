import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
} from 'firebase/firestore';
import { db } from '../firebaseConfig';
import type {
  LeagueDeckCount,
  LeagueDeckEntry,
  LeaguePlayerDecks,
} from '../types';
import { recordAuditLog } from './authService';
import {
  formatLeagueDecksAuditSummary,
  validateLeagueDecksSubmission,
} from '../utils/leagueDeckLogic';

/**
 * Membaca dokumen deck liga privat milik peserta tertentu di subkoleksi tournaments/{tid}/decks/{pid}.
 */
export async function getPlayerLeagueDecks(
  tournamentId: string,
  playerId: string
): Promise<LeaguePlayerDecks | null> {
  if (!tournamentId || !playerId) return null;
  const deckRef = doc(db, 'tournaments', tournamentId, 'decks', playerId);
  const snap = await getDoc(deckRef);
  if (!snap.exists()) return null;
  return snap.data() as LeaguePlayerDecks;
}

/**
 * Mengambil seluruh dokumen deck liga peserta untuk organizer pemilik atau admin.
 * Pemain biasa tidak boleh memanggil fungsi ini (diblokir oleh Firestore rules).
 */
export async function getAllTournamentLeagueDecks(
  tournamentId: string
): Promise<Map<string, LeaguePlayerDecks>> {
  const result = new Map<string, LeaguePlayerDecks>();
  if (!tournamentId) return result;

  const decksCol = collection(db, 'tournaments', tournamentId, 'decks');
  const snap = await getDocs(decksCol);
  snap.forEach((d) => {
    result.set(d.id, d.data() as LeaguePlayerDecks);
  });
  return result;
}

/**
 * Menyimpan 1 atau 2 deck milik pemain sendiri saat turnamen berstatus 'registration'.
 * Field `revealedTo` dijaga tetap kosong saat create atau sama dengan sebelumnya saat update.
 */
export async function savePlayerOwnLeagueDecks(
  tournamentId: string,
  playerId: string,
  decks: ReadonlyArray<LeagueDeckEntry>,
  deckCount?: LeagueDeckCount
): Promise<LeaguePlayerDecks>;
export async function savePlayerOwnLeagueDecks(
  tournamentId: string,
  playerId: string,
  deck1: LeagueDeckEntry,
  deck2: LeagueDeckEntry
): Promise<LeaguePlayerDecks>;
export async function savePlayerOwnLeagueDecks(
  tournamentId: string,
  playerId: string,
  decksOrDeck1: ReadonlyArray<LeagueDeckEntry> | LeagueDeckEntry,
  deckCountOrDeck2?: LeagueDeckCount | LeagueDeckEntry
): Promise<LeaguePlayerDecks> {
  const resolvedCount: LeagueDeckCount = Array.isArray(decksOrDeck1)
    ? deckCountOrDeck2 === 1
      ? 1
      : 2
    : 2;
  const decksList: ReadonlyArray<LeagueDeckEntry> = Array.isArray(decksOrDeck1)
    ? decksOrDeck1
    : [decksOrDeck1, deckCountOrDeck2 as LeagueDeckEntry];

  const validation = validateLeagueDecksSubmission(decksList, resolvedCount);
  if (!validation.valid || !validation.sanitized) {
    throw new Error(
      validation.error || `Data ${resolvedCount} deck liga tidak valid.`
    );
  }

  const deckRef = doc(db, 'tournaments', tournamentId, 'decks', playerId);
  let preservedRevealedTo: string[] = [];

  try {
    const existingSnap = await getDoc(deckRef);
    if (existingSnap.exists()) {
      const existing = existingSnap.data() as Partial<LeaguePlayerDecks>;
      if (Array.isArray(existing.revealedTo)) {
        preservedRevealedTo = existing.revealedTo;
      }
    }
  } catch {
    preservedRevealedTo = [];
  }

  const payload: LeaguePlayerDecks = {
    decks: validation.sanitized,
    revealedTo: preservedRevealedTo,
    updatedAt: Date.now(),
  };

  await setDoc(deckRef, payload);
  return payload;
}

/**
 * Organizer pemilik atau admin mengisi/mengoreksi 1 atau 2 deck peserta mana pun
 * (termasuk setelah turnamen dimulai) dan mencatat audit log DECK_EDITED dengan nilai lama dan baru.
 */
export async function saveParticipantLeagueDecksByOrganizer(
  tournamentId: string,
  player: { id: string; name: string },
  decks: ReadonlyArray<LeagueDeckEntry>,
  actor: { uid: string; name: string },
  deckCount?: LeagueDeckCount
): Promise<LeaguePlayerDecks>;
export async function saveParticipantLeagueDecksByOrganizer(
  tournamentId: string,
  player: { id: string; name: string },
  deck1: LeagueDeckEntry,
  deck2: LeagueDeckEntry,
  actor: { uid: string; name: string }
): Promise<LeaguePlayerDecks>;
export async function saveParticipantLeagueDecksByOrganizer(
  tournamentId: string,
  player: { id: string; name: string },
  decksOrDeck1: ReadonlyArray<LeagueDeckEntry> | LeagueDeckEntry,
  actorOrDeck2: { uid: string; name: string } | LeagueDeckEntry,
  maybeActorOrDeckCount?: { uid: string; name: string } | LeagueDeckCount
): Promise<LeaguePlayerDecks> {
  const isArrayCall = Array.isArray(decksOrDeck1);
  const resolvedCount: LeagueDeckCount = isArrayCall
    ? maybeActorOrDeckCount === 1
      ? 1
      : 2
    : 2;
  const decksList: ReadonlyArray<LeagueDeckEntry> = isArrayCall
    ? (decksOrDeck1 as ReadonlyArray<LeagueDeckEntry>)
    : [decksOrDeck1 as LeagueDeckEntry, actorOrDeck2 as LeagueDeckEntry];
  const actor = (isArrayCall
    ? actorOrDeck2
    : maybeActorOrDeckCount) as { uid: string; name: string };

  const validation = validateLeagueDecksSubmission(decksList, resolvedCount);
  if (!validation.valid || !validation.sanitized) {
    throw new Error(
      validation.error || `Data ${resolvedCount} deck liga tidak valid.`
    );
  }

  const deckRef = doc(db, 'tournaments', tournamentId, 'decks', player.id);
  const existingSnap = await getDoc(deckRef);
  const existingData = existingSnap.exists()
    ? (existingSnap.data() as Partial<LeaguePlayerDecks>)
    : null;

  const oldSummary = formatLeagueDecksAuditSummary(existingData, resolvedCount);
  const preservedRevealedTo = Array.isArray(existingData?.revealedTo)
    ? existingData!.revealedTo
    : [];

  const payload: LeaguePlayerDecks = {
    decks: validation.sanitized,
    revealedTo: preservedRevealedTo,
    updatedAt: Date.now(),
  };

  await setDoc(deckRef, payload);

  const newSummary = formatLeagueDecksAuditSummary(payload, resolvedCount);
  await recordAuditLog(
    actor.uid,
    actor.name,
    'DECK_EDITED',
    `Peserta ${player.name} (tournaments/${tournamentId}/decks/${player.id})`,
    oldSummary,
    newSummary,
    tournamentId
  );

  return payload;
}
