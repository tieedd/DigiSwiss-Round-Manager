import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDuplicateTournamentDraft,
  buildDuplicateTournamentPayload,
  chunkBatchItems,
  computeTournamentChanges,
  formatAuditDiffSummary,
  getDeckCountChangeWarning,
  getEditableFieldsForStatus,
  getTodayDateString,
  validateTournamentFormInput,
} from '../utils/tournamentEditLogic.ts';

test('EDIT TURNAMEN: aturan field terkunci per status', () => {
  const regPerms = getEditableFieldsForStatus('registration');
  assert.equal(regPerms.canEditName, true);
  assert.equal(regPerms.canEditDate, true);
  assert.equal(regPerms.canEditLocation, true);
  assert.equal(regPerms.canEditFormat, true);
  assert.equal(regPerms.isFormatLocked, false);
  assert.equal(regPerms.formatLockReason, null);

  for (const status of ['running', 'finished']) {
    const perms = getEditableFieldsForStatus(status);
    assert.equal(perms.canEditName, true);
    assert.equal(perms.canEditDate, true);
    assert.equal(perms.canEditLocation, true);
    assert.equal(perms.canEditFormat, false);
    assert.equal(perms.isFormatLocked, true);
    assert.ok(perms.formatLockReason && perms.formatLockReason.length > 0);
  }
});

test('EDIT TURNAMEN: status running/finished mengunci format dan tidak mengubah field terlarang', () => {
  const runningTourney = {
    id: 't1',
    name: 'Digimon Weekly #10',
    date: '2026-11-10',
    location: 'Jakarta',
    format: 'BO3',
    status: 'running',
    organizerId: 'org1',
    organizerName: 'Organizer A',
    joinCode: 'ABC123',
    totalRounds: 4,
    createdAt: 1700000000000,
  };

  // Meskipun input mencoba mengganti format ke BO1, perubahan format harus terkunci/diabaikan
  const plan = computeTournamentChanges(runningTourney, {
    name: 'Digimon Weekly #10 Rev',
    date: '2026-11-12',
    location: 'Jakarta Selatan',
    format: 'BO1',
  });

  assert.equal(plan.valid, true);
  assert.equal(plan.hasChanges, true);
  assert.equal(plan.sanitizedValues.format, 'BO3');
  assert.equal(plan.updates.format, undefined);
  assert.deepEqual(Object.keys(plan.updates).sort(), ['date', 'location', 'name']);
  assert.equal('joinCode' in plan.updates, false);
  assert.equal('organizerId' in plan.updates, false);
  assert.equal('status' in plan.updates, false);
  assert.equal('totalRounds' in plan.updates, false);
  assert.equal(plan.changes.some((c) => c.field === 'format'), false);

  // Jika hanya format yang coba diubah saat finished, dianggap tidak ada perubahan
  const finishedOnlyFormat = computeTournamentChanges(
    { ...runningTourney, status: 'finished' },
    {
      name: 'Digimon Weekly #10',
      date: '2026-11-10',
      location: 'Jakarta',
      format: 'BO1',
    }
  );
  assert.equal(finishedOnlyFormat.valid, true);
  assert.equal(finishedOnlyFormat.hasChanges, false);
  assert.equal(finishedOnlyFormat.changes.length, 0);
});

test('EDIT TURNAMEN: deteksi perubahan saat registration, diff audit, validasi, dan sinkronisasi participations', () => {
  const regTourney = {
    name: 'Evolution Cup',
    date: '2026-11-15',
    location: 'Bandung',
    format: 'BO1',
    status: 'registration',
    finalized: false,
  };

  // Tanpa perubahan (hanya spasi)
  const noChange = computeTournamentChanges(regTourney, {
    name: '  Evolution Cup  ',
    date: '2026-11-15',
    location: 'Bandung ',
    format: 'BO1',
  });
  assert.equal(noChange.valid, true);
  assert.equal(noChange.hasChanges, false);
  assert.deepEqual(noChange.updates, {});
  assert.equal(noChange.needsParticipationSync, false);

  // Semua field berubah saat registration
  const fullChange = computeTournamentChanges(regTourney, {
    name: 'Evolution Cup Regional',
    date: '2026-11-20',
    location: 'Surabaya',
    format: 'BO3',
  });
  assert.equal(fullChange.valid, true);
  assert.equal(fullChange.hasChanges, true);
  assert.equal(fullChange.changes.length, 4);
  assert.equal(fullChange.updates.format, 'BO3');
  assert.equal(fullChange.needsParticipationSync, false);

  const auditDiff = formatAuditDiffSummary(fullChange.changes);
  assert.match(auditDiff.oldValue, /Nama Turnamen: Evolution Cup/);
  assert.match(auditDiff.newValue, /Nama Turnamen: Evolution Cup Regional/);
  assert.match(auditDiff.oldValue, /Format: BO1/);
  assert.match(auditDiff.newValue, /Format: BO3/);

  // Turnamen finalized: ubah nama/tanggal memicu sinkronisasi participations; ubah lokasi saja tidak
  const finalizedTourney = {
    ...regTourney,
    status: 'finished',
    finalized: true,
  };
  const locationOnly = computeTournamentChanges(finalizedTourney, {
    name: 'Evolution Cup',
    date: '2026-11-15',
    location: 'Yogyakarta',
    format: 'BO1',
  });
  assert.equal(locationOnly.hasChanges, true);
  assert.equal(locationOnly.needsParticipationSync, false);

  const nameChangedFinalized = computeTournamentChanges(finalizedTourney, {
    name: 'Evolution Cup Final',
    date: '2026-11-15',
    location: 'Bandung',
    format: 'BO1',
  });
  assert.equal(nameChangedFinalized.hasChanges, true);
  assert.equal(nameChangedFinalized.needsParticipationSync, true);

  // Validasi input kosong
  assert.equal(
    validateTournamentFormInput({ name: '   ', date: '2026-11-15', location: 'Bandung', format: 'BO3' }).valid,
    false
  );
  assert.equal(
    validateTournamentFormInput({ name: 'Cup', date: '', location: 'Bandung', format: 'BO3' }).valid,
    false
  );
  assert.equal(
    validateTournamentFormInput({ name: 'Cup', date: '2026-11-15', location: ' ', format: 'BO3' }).valid,
    false
  );
});

test('DUPLIKAT TURNAMEN: draft tanggal hari ini, joinCode baru, organizer pelaku, tanpa peserta/ronde/match', () => {
  const fixedToday = getTodayDateString(new Date('2026-11-18T10:00:00Z'));
  const source = {
    id: 'old_t1',
    name: 'Store Championship',
    date: '2026-10-01',
    location: 'Arcanum Store',
    format: 'BO3',
    status: 'finished',
    organizerId: 'old_org',
    organizerName: 'Old Organizer',
    joinCode: 'OLD999',
    totalRounds: 5,
    currentRound: 5,
    finalized: true,
    createdAt: 1700000000000,
  };

  const draft = buildDuplicateTournamentDraft(source, fixedToday);
  assert.deepEqual(draft, {
    name: 'Store Championship',
    date: '2026-11-18',
    location: 'Arcanum Store',
    format: 'BO3',
  });

  const duplicate = buildDuplicateTournamentPayload(
    { ...draft, name: 'Store Championship #2' },
    { uid: 'actor_admin_or_org', name: 'Pelaku Duplikat' },
    { id: 'new_t2', previousJoinCode: source.joinCode, createdAt: 1731924000000 }
  );

  assert.equal(duplicate.id, 'new_t2');
  assert.equal(duplicate.name, 'Store Championship #2');
  assert.equal(duplicate.date, '2026-11-18');
  assert.equal(duplicate.location, 'Arcanum Store');
  assert.equal(duplicate.format, 'BO3');
  assert.equal(duplicate.status, 'registration');
  assert.equal(duplicate.organizerId, 'actor_admin_or_org');
  assert.equal(duplicate.organizerName, 'Pelaku Duplikat');
  assert.notEqual(duplicate.joinCode, source.joinCode);
  assert.match(duplicate.joinCode, /^[A-Z0-9]{6}$/);
  assert.equal(duplicate.totalRounds, undefined);
  assert.equal(duplicate.currentRound, undefined);
  assert.equal(duplicate.finalized, undefined);
  assert.equal('players' in duplicate, false);
  assert.equal('rounds' in duplicate, false);
  assert.equal('matches' in duplicate, false);
  assert.equal('decks' in duplicate, false);
});

test('PEMECAHAN BATCH: chunkBatchItems memecah operasi maksimal 400 per batch', () => {
  assert.deepEqual(chunkBatchItems([], 400), []);

  const exact400 = Array.from({ length: 400 }, (_, i) => i);
  const chunks400 = chunkBatchItems(exact400, 400);
  assert.equal(chunks400.length, 1);
  assert.equal(chunks400[0].length, 400);

  const items850 = Array.from({ length: 850 }, (_, i) => `part_${i}`);
  const chunks850 = chunkBatchItems(items850, 400);
  assert.equal(chunks850.length, 3);
  assert.equal(chunks850[0].length, 400);
  assert.equal(chunks850[1].length, 400);
  assert.equal(chunks850[2].length, 50);
  assert.equal(chunks850[0][0], 'part_0');
  assert.equal(chunks850[2][49], 'part_849');
});

test('EDIT LIGA DECK COUNT: dapat diubah saat registration, terkunci saat running/finished, dan dipertahankan saat duplikat', () => {
  const regLeaguePerms = getEditableFieldsForStatus('registration', 'league');
  assert.equal(regLeaguePerms.canEditDeckCount, true);
  assert.equal(regLeaguePerms.isDeckCountLocked, false);
  assert.equal(regLeaguePerms.deckCountLockReason, null);

  for (const status of ['running', 'finished']) {
    const perms = getEditableFieldsForStatus(status, 'league');
    assert.equal(perms.canEditDeckCount, false);
    assert.equal(perms.isDeckCountLocked, true);
    assert.ok(perms.deckCountLockReason && perms.deckCountLockReason.length > 0);
  }

  // Liga lama tanpa field deckCount dianggap 2 deck; ubah menjadi 1 saat registration
  const legacyLeague = {
    name: 'Jakarta League',
    date: '2026-11-20',
    location: 'Jakarta',
    format: 'BO3',
    type: 'league',
    season: { number: 2, month: 11, year: 2026 },
    status: 'registration',
  };
  const changeTo1 = computeTournamentChanges(legacyLeague, {
    name: 'Jakarta League',
    date: '2026-11-20',
    location: 'Jakarta',
    format: 'BO3',
    type: 'league',
    deckCount: 1,
    season: { number: 2, month: 11, year: 2026 },
  });
  assert.equal(changeTo1.valid, true);
  assert.equal(changeTo1.hasChanges, true);
  assert.equal(changeTo1.updates.deckCount, 1);
  assert.ok(changeTo1.changes.some((c) => c.field === 'deckCount' && c.oldValue === '2 Deck' && c.newValue === '1 Deck'));

  // Saat running, upaya mengubah deckCount diabaikan
  const runningChange = computeTournamentChanges(
    { ...legacyLeague, status: 'running', deckCount: 1 },
    {
      name: 'Jakarta League',
      date: '2026-11-20',
      location: 'Jakarta',
      format: 'BO3',
      type: 'league',
      deckCount: 2,
      season: { number: 2, month: 11, year: 2026 },
    }
  );
  assert.equal(runningChange.valid, true);
  assert.equal(runningChange.hasChanges, false);
  assert.equal(runningChange.updates.deckCount, undefined);

  // Duplikat liga 1 deck mempertahankan deckCount = 1
  const dupDraft = buildDuplicateTournamentDraft(
    { ...legacyLeague, deckCount: 1 },
    '2026-12-01'
  );
  assert.equal(dupDraft.deckCount, 1);
  const dupPayload = buildDuplicateTournamentPayload(dupDraft, { uid: 'org1', name: 'Org 1' }, { id: 'new_lg', createdAt: 100 });
  assert.equal(dupPayload.deckCount, 1);

  // Saat pendaftaran ditutup tapi status masih 'registration', ubah deckCount tetap diperbolehkan & memakai peringatan yang sama
  const closedRegLeague = {
    ...legacyLeague,
    status: 'registration',
    registrationClosed: true,
  };
  const closedRegPlan = computeTournamentChanges(closedRegLeague, {
    name: 'Jakarta League',
    date: '2026-11-20',
    location: 'Jakarta',
    format: 'BO3',
    type: 'league',
    deckCount: 1,
    season: { number: 2, month: 11, year: 2026 },
  });
  assert.equal(closedRegPlan.valid, true);
  assert.equal(closedRegPlan.updates.deckCount, 1);
  assert.match(
    getDeckCountChangeWarning(1, 2, true) || '',
    /hanya Deck 1 yang digunakan tanpa menghapus data tersimpan/i
  );
  assert.match(
    getDeckCountChangeWarning(2, 1, true) || '',
    /melengkapi Deck 2 sebelum liga dimulai/i
  );
  assert.equal(getDeckCountChangeWarning(1, 2, false), null);
});

test('EDIT LIGA ROUND MODE & CLOSING SCHEDULE: ubah roundMode, clear plannedRounds saat manual -> auto, validasi closing time, dan duplikat', () => {
  const now = 1760000000000;
  const futureClose = now + 3 * 60 * 60 * 1000;

  const manualLeague = {
    name: 'Liga Manual',
    date: '2026-11-20',
    location: 'Jakarta',
    format: 'BO3',
    type: 'league',
    deckCount: 2,
    roundMode: 'manual',
    plannedRounds: 5,
    registrationClosed: true,
    season: { number: 3, month: 11, year: 2026 },
    status: 'registration',
  };

  // Mengubah manual -> auto saat registration memicu needsClearPlannedRounds = true
  const switchToAuto = computeTournamentChanges(
    manualLeague,
    {
      name: 'Liga Manual',
      date: '2026-11-20',
      location: 'Jakarta',
      format: 'BO3',
      type: 'league',
      deckCount: 2,
      roundMode: 'auto',
      season: { number: 3, month: 11, year: 2026 },
    },
    { now }
  );
  assert.equal(switchToAuto.valid, true);
  assert.equal(switchToAuto.hasChanges, true);
  assert.equal(switchToAuto.updates.roundMode, 'auto');
  assert.equal(switchToAuto.needsClearPlannedRounds, true);

  // Jadwal penutupan pada liga terbuka divalidasi di masa depan
  const openLeague = {
    name: 'Liga Terbuka',
    date: '2026-11-20',
    location: 'Bandung',
    format: 'BO3',
    type: 'league',
    deckCount: 2,
    roundMode: 'auto',
    season: { number: 1, month: 11, year: 2026 },
    status: 'registration',
  };

  const invalidPastClose = computeTournamentChanges(
    openLeague,
    {
      name: 'Liga Terbuka',
      date: '2026-11-20',
      location: 'Bandung',
      format: 'BO3',
      type: 'league',
      deckCount: 2,
      roundMode: 'auto',
      registrationClosesAt: now - 60000,
      season: { number: 1, month: 11, year: 2026 },
    },
    { now }
  );
  assert.equal(invalidPastClose.valid, false);
  assert.match(invalidPastClose.error || '', /masa depan/i);

  const validScheduleEdit = computeTournamentChanges(
    openLeague,
    {
      name: 'Liga Terbuka',
      date: '2026-11-20',
      location: 'Bandung',
      format: 'BO3',
      type: 'league',
      deckCount: 2,
      roundMode: 'manual',
      registrationClosesAt: futureClose,
      season: { number: 1, month: 11, year: 2026 },
    },
    { now }
  );
  assert.equal(validScheduleEdit.valid, true);
  assert.equal(validScheduleEdit.updates.roundMode, 'manual');
  assert.equal(validScheduleEdit.updates.registrationClosesAt, futureClose);

  // Duplikat liga mode manual mempertahankan roundMode: 'manual' tanpa menyalin registrationClosesAt lama
  const dupDraft = buildDuplicateTournamentDraft(manualLeague, '2026-12-01');
  assert.equal(dupDraft.roundMode, 'manual');
  assert.equal(dupDraft.registrationClosesAt, undefined);
  const dupPayload = buildDuplicateTournamentPayload(
    dupDraft,
    { uid: 'org1', name: 'Org 1' },
    { id: 'new_manual', createdAt: now }
  );
  assert.equal(dupPayload.roundMode, 'manual');
  assert.equal(dupPayload.registrationClosed, undefined);
  assert.equal(dupPayload.plannedRounds, undefined);
});

