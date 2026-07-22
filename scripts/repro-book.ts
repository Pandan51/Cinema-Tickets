/**
 * Repro zátěžový test pro race condition na `book` sedadla.
 *
 * Cíl: DOKÁZAT, že souběžné `book` requesty na TÉŽE sedadlo pustí do stavu
 * `Booked` právě jeden. Guard, který to má uhlídat, je conditional UPDATE
 * `... SET state = Booked WHERE id = :id AND state = Available` — vyhraje ten,
 * jehož UPDATE trefí řádek jako první (affected=1), zbytek dostane affected=0
 * → čistá 409. Očekávaný (správný) výsledek: úspěch přesně 1, zbytek 409,
 * žádná 500 / deadlock.
 *
 * PROČ "jeden holder → N booků" a ne "N různých holderů":
 *   Hold se drží přes Redis `SET NX`, který na jedno sedadlo pustí právě
 *   jeden hold. Dva různí uživatelé tedy nemůžou mít platný hold na stejné
 *   sedadlo současně — závod je serializovaný už na holdu. Jediný reálný
 *   souběh na `book` je proto "dvojitý submit / retry storm" od TÉHOŽ
 *   holdera: N requestů se stejným x-holder-id, které všechny projdou
 *   ownership checkem a pak soupeří o ten UPDATE. Přesně tohle tady měříme.
 *
 * (Špatný holder = jiná story: `book` s cizím/žádným x-holder-id spadne už
 *  na ownership checku → 409 "Hold does not belong to user." Nesouvisí to se
 *  souběhem, takže to tenhle skript netestuje.)
 *
 * Spuštění:
 *   1) docker compose up -d        # Postgres + Redis
 *   2) npm run seed                # vypíše "Hot seat A1" + probe id
 *   3) npm run start:dev           # app na :3000
 *   4) npm run repro:book -- <eventSeatId> [concurrency] [holderId]
 *
 * Pozn.: sedadlo se dá "spálit" jen jednou (po prvním úspěchu je Booked).
 * Pro opakované měření pusť znovu `npm run seed` a vezmi nové id.
 */

// --- Parametry z CLI / env -------------------------------------------------

const baseUrl = process.env.BASE_URL ?? 'http://localhost:3000';
const seatId = process.argv[2] ?? process.env.SEAT_ID;
const concurrency = Number(process.argv[3] ?? process.env.CONCURRENCY ?? 20);
const holderId = process.argv[4] ?? process.env.HOLDER_ID ?? 'race-holder';

if (!seatId) {
  console.error(
    'Chybí EventSeat id.\n' +
      'Použití: npm run repro:book -- <eventSeatId> [concurrency] [holderId]\n' +
      '(id vypíše `npm run seed` jako "Hot seat A1")',
  );
  process.exit(1);
}

// --- Jeden request ---------------------------------------------------------

interface Attempt {
  status: number; // HTTP status, nebo 0 když request vůbec spadl (síť)
  body: string; // zkrácené tělo pro náhled
  ms: number; // doba trvání requestu v milisekundách
}

// Hold přes Redis: POST .../hold, vlastníka neseme v x-holder-id.
async function acquireHold(targetSeatId: string): Promise<Attempt> {
  const start = performance.now();
  try {
    const res = await fetch(
      `${baseUrl}/inventory/event-seats/${targetSeatId}/hold`,
      { method: 'POST', headers: { 'x-holder-id': holderId } },
    );
    const body = await res.text();
    return {
      status: res.status,
      body: body.slice(0, 160),
      ms: performance.now() - start,
    };
  } catch (err) {
    return {
      status: 0,
      body: err instanceof Error ? err.message : String(err),
      ms: performance.now() - start,
    };
  }
}

// Book: PATCH .../book se stejným x-holder-id → projde ownership check a pak
// soupeří o conditional UPDATE. Nest @Patch vrací při úspěchu 200 (ne 201).
async function attemptBook(targetSeatId: string): Promise<Attempt> {
  const start = performance.now();
  try {
    const res = await fetch(
      `${baseUrl}/inventory/event-seats/${targetSeatId}/book`,
      { method: 'PATCH', headers: { 'x-holder-id': holderId } },
    );
    const body = await res.text();
    return {
      status: res.status,
      body: body.slice(0, 160),
      ms: performance.now() - start,
    };
  } catch (err) {
    return {
      status: 0,
      body: err instanceof Error ? err.message : String(err),
      ms: performance.now() - start,
    };
  }
}

// --- Statistiky ------------------------------------------------------------

const fmt = (n: number) => `${n.toFixed(1)} ms`;

function printStatusBreakdown(attempts: Attempt[]): void {
  const byStatus = new Map<number, number>();
  for (const a of attempts) {
    byStatus.set(a.status, (byStatus.get(a.status) ?? 0) + 1);
  }
  console.log('📊 Výsledky podle HTTP statusu:');
  for (const [status, count] of [...byStatus.entries()].sort()) {
    const label =
      status === 200
        ? 'book uspěl'
        : status === 409
          ? 'konflikt (čekané)'
          : status === 0
            ? 'request spadl (běží app?)'
            : 'jiné';
    console.log(`   ${status}: ${count}×  — ${label}`);
  }
}

function printLatency(attempts: Attempt[]): void {
  const durations = attempts.map((a) => a.ms).sort((x, y) => x - y);
  const sum = durations.reduce((acc, d) => acc + d, 0);
  const pct = (p: number) =>
    durations[
      Math.min(durations.length - 1, Math.floor((p / 100) * durations.length))
    ];
  console.log(
    `   min ${fmt(durations[0])} | p50 ${fmt(pct(50))} | p95 ${fmt(pct(95))} | ` +
      `max ${fmt(durations[durations.length - 1])} | avg ${fmt(sum / durations.length)}`,
  );
}

// --- Hlavní běh ------------------------------------------------------------

async function main(): Promise<void> {
  console.log(
    `\n🏁 Souběžný book test na seat ${seatId}\n` +
      `   holder: ${holderId}  |  concurrency: ${concurrency}\n` +
      `   cíl: ${baseUrl}\n`,
  );

  // Krok 1: zaháčkovat sedadlo. Bez platného holdu by všechny booky spadly na
  // ownership checku (409) a netestovali bychom vůbec ten UPDATE guard.
  console.log('🔒 Zakládám hold (POST .../hold)…');
  const hold = await acquireHold(seatId!);
  if (hold.status !== 201) {
    console.error(
      `\n❌ Hold se nepovedl (status ${hold.status}): ${hold.body}\n` +
        (hold.status === 409
          ? '   Sedadlo nejspíš není Available (drží se / je Booked). ' +
            'Pusť znovu `npm run seed` a vezmi nové id.'
          : hold.status === 0
            ? '   Běží app na ' + baseUrl + ' ?'
            : ''),
    );
    process.exit(1);
  }
  console.log(`   ✅ hold OK za ${fmt(hold.ms)}\n`);

  // Krok 2: N souběžných booků se STEJNÝM holderem. Promise.all NEČEKÁ mezi
  // requesty — všechny vyletí najednou, takže co nejvíc jich stihne přečíst
  // stav 'Available' DŘÍV, než ho první UPDATE stačí přepnout na 'Booked'.
  // Tím uměle roztáhneme TOCTOU okno mezi ownership checkem a UPDATE.
  console.log(`🔥 Vypaluju ${concurrency} souběžných booků…\n`);
  const wallStart = performance.now();
  const attempts = await Promise.all(
    Array.from({ length: concurrency }, () => attemptBook(seatId!)),
  );
  const wallMs = performance.now() - wallStart;

  const byStatus = new Map<number, number>();
  for (const a of attempts) {
    byStatus.set(a.status, (byStatus.get(a.status) ?? 0) + 1);
  }
  const success = byStatus.get(200) ?? 0; // Nest PATCH → 200 OK při úspěchu
  const conflict = byStatus.get(409) ?? 0; // čekaná "prohra" v závodě
  const other = concurrency - success - conflict;

  printStatusBreakdown(attempts);

  const sampleByStatus = new Map<number, string>();
  for (const a of attempts) {
    if (!sampleByStatus.has(a.status)) sampleByStatus.set(a.status, a.body);
  }
  console.log('\n🔎 Ukázka odpovědí:');
  for (const [status, body] of [...sampleByStatus.entries()].sort()) {
    console.log(`   ${status}: ${body}`);
  }

  console.log('\n⏱️  Latence booků:');
  printLatency(attempts);
  console.log(`   celkový wall-clock běhu: ${fmt(wallMs)}`);

  // --- Verdikt -------------------------------------------------------------

  console.log('\n──────────────────────────────────────────');
  if (success === 1 && other === 0) {
    console.log(
      `✅ SPRÁVNĚ: zabookoval přesně 1 request, ${conflict}× čistá 409, žádná chyba.`,
    );
  } else if (success > 1) {
    console.log(
      `💥 RACE POTVRZENA: ${success} requestů zabookovalo TÉŽE sedadlo → ` +
        `dvojitý booking. Guard "WHERE state = Available" nedrží.`,
    );
  } else if (success === 0) {
    console.log(
      `⚠️  Nikdo nezabookoval. Sedadlo už nejspíš není 'Available' — pusť ` +
        `znovu \`npm run seed\` a vezmi nové id.`,
    );
  } else {
    console.log(
      `⚠️  Nečekaný výsledek (${other}× jiný status). Mrkni na ukázky výše.`,
    );
  }
  console.log('──────────────────────────────────────────\n');
}

main().catch((err) => {
  console.error('❌ Repro selhal:', err);
  process.exit(1);
});
