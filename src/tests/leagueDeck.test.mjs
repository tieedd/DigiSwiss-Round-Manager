import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_LEAGUE_DECK_NAME_LENGTH,
  getLeagueDeckCount,
  normalizeDecksForMode,
  validateSingleLeagueDeck,
  validateLeagueDecksSubmission,
  hasValidLeagueDecks,
  hasValidTwoLeagueDecks,
  getPlayersWithIncompleteLeagueDecks,
  describeIncompleteDecks,
  buildMissingDecksReminderText,
  getLeagueStartBlockers,
  validateLeagueStartRequirements,
  formatLeagueDecksAuditSummary,
} from '../utils/leagueDeckLogic.ts';

test('LEAGUE DECK 1: validateSingleLeagueDeck memvalidasi nama (1-40 karakter) dan minimal 1 warna resmi', () => {
  assert.equal(validateSingleLeagueDeck({ name: '   ', colors: ['Merah'] }, 'Deck 1').valid, false);
  assert.equal(
    validateSingleLeagueDeck(
      { name: 'A'.repeat(MAX_LEAGUE_DECK_NAME_LENGTH + 1), colors: ['Biru'] },
      'Deck 1'
    ).valid,
    false
  );
  assert.equal(validateSingleLeagueDeck({ name: 'WarGreymon', colors: [] }, 'Deck 1').valid, false);

  const invalidColorRes = validateSingleLeagueDeck(
    { name: 'WarGreymon', colors: ['Silver'] },
    'Deck 1'
  );
  assert.equal(invalidColorRes.valid, false);

  const ok = validateSingleLeagueDeck(
    { name: '  WarGreymon OTK  ', colors: ['Merah', 'Hitam', 'Merah'] },
    'Deck 1'
  );
  assert.equal(ok.valid, true);
  assert.equal(ok.sanitized?.name, 'WarGreymon OTK');
  assert.deepEqual(ok.sanitized?.colors, ['Merah', 'Hitam']);
});

test('LEAGUE DECK 2: validateLeagueDecksSubmission menolak jika nama Deck 1 dan Deck 2 sama (case-insensitive)', () => {
  const duplicateNameRes = validateLeagueDecksSubmission(
    { name: 'MirageGaogamon', colors: ['Biru'] },
    { name: '  miragegaogamon  ', colors: ['Biru', 'Kuning'] }
  );
  assert.equal(duplicateNameRes.valid, false);
  assert.match(duplicateNameRes.error || '', /tidak boleh sama/i);

  const validRes = validateLeagueDecksSubmission(
    { name: 'WarGreymon', colors: ['Merah'] },
    { name: 'MirageGaogamon', colors: ['Biru'] }
  );
  assert.equal(validRes.valid, true);
  assert.equal(validRes.sanitized?.length, 2);
});

test('LEAGUE DECK 3: hasValidTwoLeagueDecks dan getPlayersWithIncompleteLeagueDecks menyaring peserta accepted termasuk manual', () => {
  const players = [
    { id: 'u1', name: 'Andi', uid: 'u1', manual: false, status: 'accepted' },
    { id: 'manual_1', name: 'Budi (Manual)', uid: null, manual: true, status: 'accepted' },
    { id: 'u2', name: 'Citra', uid: 'u2', manual: false, status: 'accepted' },
    { id: 'u3', name: 'Dodi', uid: 'u3', manual: false, status: 'rejected' },
  ];

  const deckMap = new Map([
    [
      'u1',
      {
        decks: [
          { name: 'Red Hybrid', colors: ['Merah'] },
          { name: 'Blue Flare', colors: ['Biru'] },
        ],
        revealedTo: [],
        updatedAt: 1000,
      },
    ],
    [
      'manual_1',
      {
        decks: [
          { name: 'Imperialdramon', colors: ['Biru', 'Hijau'] },
          { name: 'Imperialdramon', colors: ['Biru'] }, // invalid karena duplikat
        ],
        revealedTo: [],
        updatedAt: 1000,
      },
    ],
  ]);

  assert.equal(hasValidTwoLeagueDecks(deckMap.get('u1')), true);
  assert.equal(hasValidTwoLeagueDecks(deckMap.get('manual_1')), false);
  assert.equal(hasValidTwoLeagueDecks(null), false);

  const incomplete = getPlayersWithIncompleteLeagueDecks(players, deckMap);
  assert.deepEqual(
    incomplete.map((p) => p.name),
    ['Budi (Manual)', 'Citra']
  );
});

test('LEAGUE DECK 4: validateLeagueStartRequirements memblokir mulai liga jika < 4 peserta atau ada yang belum isi 2 deck', () => {
  const threePlayers = [
    { id: 'u1', name: 'Andi', uid: 'u1', manual: false, status: 'accepted' },
    { id: 'u2', name: 'Budi', uid: 'u2', manual: false, status: 'accepted' },
    { id: 'u3', name: 'Citra', uid: 'u3', manual: false, status: 'accepted' },
  ];
  const validDecks = {
    decks: [
      { name: 'Deck A', colors: ['Merah'] },
      { name: 'Deck B', colors: ['Biru'] },
    ],
    revealedTo: [],
    updatedAt: 1000,
  };

  const resUnder4 = validateLeagueStartRequirements(threePlayers, {
    u1: validDecks,
    u2: validDecks,
    u3: validDecks,
  });
  assert.equal(resUnder4.canStart, false);
  assert.match(resUnder4.errorMessage || '', /Minimal 4 peserta accepted/i);

  const fourPlayers = [
    ...threePlayers,
    { id: 'manual_4', name: 'Dina', uid: null, manual: true, status: 'accepted' },
  ];
  const resMissingOne = validateLeagueStartRequirements(fourPlayers, {
    u1: validDecks,
    u2: validDecks,
    u3: validDecks,
  });
  assert.equal(resMissingOne.canStart, false);
  assert.deepEqual(
    resMissingOne.missingDeckPlayers.map((p) => p.name),
    ['Dina']
  );
  assert.match(resMissingOne.errorMessage || '', /Dina/);

  const resAllReady = validateLeagueStartRequirements(fourPlayers, {
    u1: validDecks,
    u2: validDecks,
    u3: validDecks,
    manual_4: validDecks,
  });
  assert.equal(resAllReady.canStart, true);
  assert.equal(resAllReady.missingDeckPlayers.length, 0);
});

test('LEAGUE DECK 5: formatLeagueDecksAuditSummary merangkum nilai lama/baru untuk audit log', () => {
  assert.equal(formatLeagueDecksAuditSummary(null), 'Belum isi deck');
  const summary = formatLeagueDecksAuditSummary({
    decks: [
      { name: 'Gallantmon', colors: ['Merah'] },
      { name: 'Beelzemon', colors: ['Ungu', 'Hitam'] },
    ],
  });
  assert.equal(
    summary,
    'Deck 1: Gallantmon [Merah] | Deck 2: Beelzemon [Ungu/Hitam]'
  );

  const singleSummary = formatLeagueDecksAuditSummary(
    {
      decks: [
        { name: 'Gallantmon', colors: ['Merah'] },
        { name: 'Beelzemon', colors: ['Ungu', 'Hitam'] },
      ],
    },
    1
  );
  assert.equal(singleSummary, 'Deck 1: Gallantmon [Merah]');
});

test('LEAGUE DECK 6: Mode 1 Deck (getLeagueDeckCount, normalizeDecksForMode, validasi & mulai liga 1 deck)', () => {
  assert.equal(getLeagueDeckCount(null), 2);
  assert.equal(getLeagueDeckCount({}), 2);
  assert.equal(getLeagueDeckCount({ deckCount: 2 }), 2);
  assert.equal(getLeagueDeckCount({ deckCount: 1 }), 1);

  const twoDecksSource = [
    { name: 'Deck 1', colors: ['Merah'] },
    { name: 'Deck 2', colors: ['Biru'] },
  ];
  const sliced1 = normalizeDecksForMode(twoDecksSource, 1);
  assert.equal(sliced1.length, 1);
  assert.equal(sliced1[0].name, 'Deck 1');
  // Data sumber tidak termutasi/terhapus
  assert.equal(twoDecksSource.length, 2);

  const invalidSingle = validateLeagueDecksSubmission([{ name: '', colors: ['Merah'] }], 1);
  assert.equal(invalidSingle.valid, false);

  const validSingle = validateLeagueDecksSubmission(
    [{ name: '  Alphamon  ', colors: ['Hitam'] }],
    1
  );
  assert.equal(validSingle.valid, true);
  assert.deepEqual(validSingle.sanitized, [{ name: 'Alphamon', colors: ['Hitam'] }]);

  const oneDeckDoc = {
    decks: [{ name: 'Alphamon', colors: ['Hitam'] }],
    revealedTo: [],
    updatedAt: 1000,
  };
  assert.equal(hasValidLeagueDecks(oneDeckDoc, 1), true);
  assert.equal(hasValidLeagueDecks(oneDeckDoc, 2), false);

  const fourPlayers = [
    { id: 'u1', name: 'Andi', uid: 'u1', manual: false, status: 'accepted' },
    { id: 'u2', name: 'Budi', uid: 'u2', manual: false, status: 'accepted' },
    { id: 'u3', name: 'Citra', uid: 'u3', manual: false, status: 'accepted' },
    { id: 'u4', name: 'Dina', uid: 'u4', manual: false, status: 'accepted' },
  ];
  const startRes = validateLeagueStartRequirements(
    fourPlayers,
    { u1: oneDeckDoc, u2: oneDeckDoc, u3: oneDeckDoc, u4: oneDeckDoc },
    1
  );
  assert.equal(startRes.canStart, true);

  const missingStartRes = validateLeagueStartRequirements(
    fourPlayers,
    { u1: oneDeckDoc, u2: oneDeckDoc, u3: oneDeckDoc },
    1
  );
  assert.equal(missingStartRes.canStart, false);
  assert.match(missingStartRes.errorMessage || '', /1 deck valid/i);
  assert.match(missingStartRes.errorMessage || '', /Dina/);
});

test('LEAGUE DECK 7: describeIncompleteDecks, buildMissingDecksReminderText (1 deck vs 2 deck), dan getLeagueStartBlockers', () => {
  const players = [
    { id: 'u1', name: 'Taichi', uid: 'u1', manual: false, status: 'accepted' },
    { id: 'u2', name: 'Yamato', uid: 'u2', manual: false, status: 'accepted' },
    { id: 'u3', name: 'Sora', uid: 'u3', manual: false, status: 'accepted' },
  ];

  // Kasus 1: Mode 1 Deck — Taichi lengkap Deck 1 (meski Deck 2 kosong), Yamato kosong Deck 1, Sora tanpa dokumen
  const oneDeckDocs = new Map([
    [
      'u1',
      {
        decks: [
          { name: 'WarGreymon', colors: ['Merah'] },
          { name: '', colors: [] },
        ],
        revealedTo: [],
        updatedAt: 1000,
      },
    ],
    [
      'u2',
      {
        decks: [{ name: '   ', colors: [] }],
        revealedTo: [],
        updatedAt: 1000,
      },
    ],
  ]);

  assert.equal(describeIncompleteDecks(players[0], oneDeckDocs.get('u1'), 1).isComplete, true);
  const descOneMissing = describeIncompleteDecks(players[1], oneDeckDocs.get('u2'), 1);
  assert.equal(descOneMissing.isComplete, false);
  assert.equal(descOneMissing.playerId, 'u2');
  assert.equal(descOneMissing.playerName, 'Yamato');
  assert.deepEqual(descOneMissing.missingDecks, ['Deck 1']);
  assert.doesNotMatch(descOneMissing.summary, /Deck 2/);

  const reminder1 = buildMissingDecksReminderText(
    {
      name: 'Liga Banjarmasin',
      season: { number: 1, month: 11, year: 2026 },
      deckCount: 1,
      registrationClosesAt: null,
    },
    players,
    oneDeckDocs
  );
  assert.ok(reminder1.includes('Pengingat deck - Liga Banjarmasin (SEASON 1 NOVEMBER 2026)'));
  assert.ok(reminder1.includes('Belum melengkapi 1 deck (nama dan warna):'));
  assert.ok(reminder1.includes('1. Yamato - kurang Deck 1 (nama dan warna)'));
  assert.ok(reminder1.includes('2. Sora - kurang Deck 1 (nama dan warna)'));
  assert.ok(reminder1.includes('Batas pendaftaran: diatur organizer.'));
  assert.ok(!reminder1.includes('Taichi'));
  assert.ok(!reminder1.includes('Deck 2'));

  // Kasus 2: Mode 2 Deck — u1 baru isi Deck 1, u2 nama kembar, u3 kosong
  const twoDeckDocs = new Map([
    [
      'u1',
      {
        decks: [{ name: 'WarGreymon', colors: ['Merah'] }],
        revealedTo: [],
        updatedAt: 1000,
      },
    ],
    [
      'u2',
      {
        decks: [
          { name: 'Mirage', colors: ['Biru'] },
          { name: 'mirage', colors: ['Biru', 'Hitam'] },
        ],
        revealedTo: [],
        updatedAt: 1000,
      },
    ],
  ]);

  const closingEpoch = new Date(2026, 11, 15, 19, 30, 0, 0).getTime();
  const reminder2 = buildMissingDecksReminderText(
    {
      name: 'Liga Banjarmasin',
      season: { number: 2, month: 12, year: 2026 },
      deckCount: 2,
      registrationClosesAt: closingEpoch,
    },
    players,
    twoDeckDocs
  );
  assert.ok(reminder2.includes('Belum melengkapi 2 deck (nama dan warna):'));
  assert.ok(reminder2.includes('1. Taichi - kurang Deck 2 (nama dan warna)'));
  assert.ok(reminder2.includes('2. Yamato - nama Deck 1 dan Deck 2 sama'));
  assert.ok(reminder2.includes('3. Sora - kurang Deck 1 (nama dan warna) & Deck 2 (nama dan warna)'));
  assert.ok(reminder2.includes('Batas pendaftaran: 15 Des 2026, 19:30.'));
  assert.ok(reminder2.includes('Mohon isi di aplikasi DigiSwiss sebelum ronde dimulai.'));

  // Semua lengkap pada 1 deck -> mengembalikan string kosong ""
  const allCompleteReminder1 = buildMissingDecksReminderText(
    {
      name: 'Liga Banjarmasin',
      season: { number: 1, month: 11, year: 2026 },
      deckCount: 1,
    },
    [players[0]],
    oneDeckDocs
  );
  assert.equal(allCompleteReminder1, '');

  // getLeagueStartBlockers (leagueDeckLogic) melaporkan min_participants dan incomplete_decks sesuai deckCount
  const blockers1 = getLeagueStartBlockers(players, oneDeckDocs, 1);
  assert.equal(blockers1.canStart, false);
  assert.equal(blockers1.blockers.length, 2);
  assert.equal(blockers1.blockers[0].code, 'min_participants');
  assert.equal(blockers1.blockers[1].code, 'incomplete_decks');
  assert.match(blockers1.blockers[1].message, /1 deck valid/i);
  assert.deepEqual(
    blockers1.missingDeckPlayers.map((p) => p.name),
    ['Yamato', 'Sora']
  );

  const blockers2 = getLeagueStartBlockers(players, twoDeckDocs, 2);
  assert.equal(blockers2.canStart, false);
  assert.match(blockers2.blockers[1].message, /2 deck valid/i);
  assert.equal(blockers2.missingDeckPlayers.length, 3);
});

test('LEAGUE DECK 8: describeIncompleteDecks membedakan kurang nama vs warna pada mode 1 dan 2 deck', () => {
  const p = { id: 'p1', name: 'Koushiro', uid: 'p1', manual: false, status: 'accepted' };

  const missingColor1 = describeIncompleteDecks(
    p,
    { decks: [{ name: 'Tentomon', colors: [] }] },
    1
  );
  assert.equal(missingColor1.isComplete, false);
  assert.equal(missingColor1.summary, 'kurang Deck 1 (warna)');

  const missingName1 = describeIncompleteDecks(
    p,
    { decks: [{ name: '  ', colors: ['Hijau'] }] },
    1
  );
  assert.equal(missingName1.isComplete, false);
  assert.equal(missingName1.summary, 'kurang Deck 1 (nama)');

  const missingMixed2 = describeIncompleteDecks(
    p,
    {
      decks: [
        { name: 'Hercules', colors: [] },
        { name: '', colors: ['Hijau'] },
      ],
    },
    2
  );
  assert.equal(missingMixed2.isComplete, false);
  assert.equal(missingMixed2.summary, 'kurang Deck 1 (warna) & Deck 2 (nama)');
});
