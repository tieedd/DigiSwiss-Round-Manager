import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  MAX_REGISTRATION_CLOSING_MS,
  getLeagueRoundMode,
  isRegistrationClosed,
  formatRegistrationCountdown,
  validateClosingTime,
  getRoundGuidance,
  validatePlannedRounds,
  getLeagueStartBlockers,
  resolveLeagueStartTotalRounds,
} from '../utils/leagueRegistrationLogic.ts';

function makeAcceptedPlayers(count) {
  return Array.from({ length: count }, (_, idx) => ({
    id: `p${idx + 1}`,
    name: `Pemain ${idx + 1}`,
    uid: `p${idx + 1}`,
    manual: false,
    status: 'accepted',
    joinedAt: 1000 + idx,
  }));
}

function makeDecksMap(players, deckCount = 2) {
  const map = new Map();
  for (const p of players) {
    map.set(p.id, {
      decks:
        deckCount === 1
          ? [{ name: `Deck ${p.id}`, colors: ['Merah'] }]
          : [
              { name: `Deck A ${p.id}`, colors: ['Merah'] },
              { name: `Deck B ${p.id}`, colors: ['Biru'] },
            ],
      revealedTo: [],
      updatedAt: 1000,
    });
  }
  return map;
}

test('LEAGUE REG 1: isRegistrationClosed memeriksa registrationClosed, batas tepat now === registrationClosesAt, dan liga lama', () => {
  const tLegacy = {};
  assert.equal(isRegistrationClosed(tLegacy, 1700000000000), false);

  assert.equal(
    isRegistrationClosed({ registrationClosed: true }, 1700000000000),
    true
  );

  const deadline = 1700005000000;
  assert.equal(
    isRegistrationClosed({ registrationClosesAt: deadline }, deadline - 1),
    false
  );
  assert.equal(
    isRegistrationClosed({ registrationClosesAt: deadline }, deadline),
    true
  );
  assert.equal(
    isRegistrationClosed({ registrationClosesAt: deadline }, deadline + 5000),
    true
  );
  assert.equal(
    isRegistrationClosed({ registrationClosed: false, registrationClosesAt: null }, deadline),
    false
  );
});

test('LEAGUE REG 2: formatRegistrationCountdown memformat jam/menit, hari/jam, ditutup, dan dibuka', () => {
  const base = 1700000000000;
  const twoHoursTenMin = (2 * 60 + 10) * 60 * 1000;
  assert.equal(
    formatRegistrationCountdown(
      { registrationClosesAt: base + twoHoursTenMin },
      base
    ),
    'Ditutup dalam 2 jam 10 menit'
  );

  const twoDaysThreeHours = (2 * 24 + 3) * 60 * 60 * 1000;
  assert.equal(
    formatRegistrationCountdown(
      { registrationClosesAt: base + twoDaysThreeHours },
      base
    ),
    'Ditutup dalam 2 hari 3 jam'
  );

  assert.equal(
    formatRegistrationCountdown({ registrationClosesAt: base + 15 * 60 * 1000 }, base),
    'Ditutup dalam 15 menit'
  );
  assert.equal(
    formatRegistrationCountdown({ registrationClosesAt: base }, base),
    'Pendaftaran ditutup'
  );
  assert.equal(
    formatRegistrationCountdown({ registrationClosed: true }, base),
    'Pendaftaran ditutup'
  );
  assert.equal(formatRegistrationCountdown({}, base), 'Pendaftaran dibuka');
});

test('LEAGUE REG 3: validateClosingTime menolak masa lalu, sama dengan now, dan > 365 hari', () => {
  const now = 1700000000000;
  assert.equal(validateClosingTime(now - 1000, now).valid, false);
  assert.equal(validateClosingTime(now, now).valid, false);
  assert.equal(
    validateClosingTime(now + MAX_REGISTRATION_CLOSING_MS + 1, now).valid,
    false
  );
  assert.equal(validateClosingTime(NaN, now).valid, false);

  const ok = validateClosingTime(now + 60 * 60 * 1000, now);
  assert.equal(ok.valid, true);
  assert.equal(ok.value, now + 60 * 60 * 1000);

  const exactMax = validateClosingTime(now + MAX_REGISTRATION_CLOSING_MS, now);
  assert.equal(exactMax.valid, true);
});

test('LEAGUE REG 4: getRoundGuidance mengembalikan null (<4) atau { min, recommended, max } untuk 4, 8, 9, 20 peserta', () => {
  assert.equal(getRoundGuidance(0), null);
  assert.equal(getRoundGuidance(3), null);
  assert.deepEqual(getRoundGuidance(4), { min: 3, recommended: 3, max: 3 });
  assert.deepEqual(getRoundGuidance(8), { min: 3, recommended: 3, max: 7 });
  assert.deepEqual(getRoundGuidance(9), { min: 3, recommended: 4, max: 8 });
  assert.deepEqual(getRoundGuidance(20), { min: 3, recommended: 5, max: 19 });
});

test('LEAGUE REG 5: validatePlannedRounds memeriksa bilangan bulat, batas [3, N-1], dan minimal 4 peserta', () => {
  assert.equal(validatePlannedRounds(3, 3).valid, false);
  assert.equal(validatePlannedRounds(3.5, 8).valid, false);
  assert.equal(validatePlannedRounds(2, 8).valid, false);
  assert.equal(validatePlannedRounds(8, 8).valid, false); // N - 1 = 7

  const minOk = validatePlannedRounds(3, 8);
  assert.equal(minOk.valid, true);
  assert.equal(minOk.value, 3);

  const maxOk = validatePlannedRounds(7, 8);
  assert.equal(maxOk.valid, true);
  assert.equal(maxOk.value, 7);
});

test('LEAGUE REG 6: getLeagueStartBlockers dan resolveLeagueStartTotalRounds menangani mode auto, manual, 1/2 deck, dan liga lama', () => {
  const now = 1700000000000;
  const players8 = makeAcceptedPlayers(8);
  const decks2 = makeDecksMap(players8, 2);
  const decks1 = makeDecksMap(players8, 1);

  // Liga lama tanpa roundMode -> otomatis
  assert.equal(getLeagueRoundMode({}), 'auto');
  assert.deepEqual(
    getLeagueStartBlockers({ deckCount: 2 }, players8, decks2, now),
    []
  );
  assert.equal(resolveLeagueStartTotalRounds({}, 8), 3);

  // Liga 1 deck lengkap meskipun deck ke-2 tidak ada
  assert.deepEqual(
    getLeagueStartBlockers({ deckCount: 1 }, players8, decks1, now),
    []
  );

  // Mode manual: pendaftaran masih terbuka & plannedRounds belum ada -> 2 blocker
  const openManualBlockers = getLeagueStartBlockers(
    { roundMode: 'manual', registrationClosed: false },
    players8,
    decks2,
    now
  );
  assert.deepEqual(
    openManualBlockers.map((b) => b.code),
    ['registration_open', 'planned_rounds']
  );

  // Mode manual: sudah ditutup tapi plannedRounds melebihi N - 1 (mis. 8 ronde untuk 8 pemain) -> blocker planned_rounds
  const invalidRoundsBlockers = getLeagueStartBlockers(
    { roundMode: 'manual', registrationClosed: true, plannedRounds: 8 },
    players8,
    decks2,
    now
  );
  assert.deepEqual(
    invalidRoundsBlockers.map((b) => b.code),
    ['planned_rounds']
  );

  // Mode manual siap mulai (ditutup lewat registrationClosesAt <= now, plannedRounds = 5)
  const readyManual = {
    roundMode: 'manual',
    registrationClosesAt: now - 1000,
    plannedRounds: 5,
    deckCount: 1,
  };
  assert.deepEqual(
    getLeagueStartBlockers(readyManual, players8, decks1, now),
    []
  );
  assert.equal(resolveLeagueStartTotalRounds(readyManual, 8), 5);
});

test('LEAGUE REG 7: firestore.rules menegakkan registrationOpen(tid) pada inviteClaims dan players (liga & manual)', () => {
  const rulesText = fs.readFileSync(
    new URL('../../firestore.rules', import.meta.url),
    'utf8'
  );
  assert.match(rulesText, /function registrationOpen\(tid\)/);
  assert.match(rulesText, /registrationClosed/);
  assert.match(rulesText, /registrationClosesAt/);
  assert.match(rulesText, /request\.time\.toMillis\(\)\s*<\s*t\.registrationClosesAt/);

  const inviteClaimsMatch = rulesText.match(
    /match \/inviteClaims\/\{pid\}\s*\{[\s\S]*?allow create:[^;]+;/
  );
  assert.ok(inviteClaimsMatch, 'Blok inviteClaims create harus ada');
  assert.match(inviteClaimsMatch[0], /registrationOpen\(tid\)/);

  const playersCreateMatch = rulesText.match(
    /match \/players\/\{pid\}\s*\{[\s\S]*?allow create:[^;]+;/
  );
  assert.ok(playersCreateMatch, 'Blok players create harus ada');
  assert.match(playersCreateMatch[0], /registrationOpen\(tid\)/);
  assert.match(rulesText, /roundMode' in request\.resource\.data/);
});
