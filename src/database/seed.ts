import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../app.module';
import { Hall } from '../catalog/entities/hall.entity';
import { Seat } from '../catalog/entities/seat.entity';
import { Event } from '../catalog/entities/event.entity';
import { EventSeat, SeatState } from '../catalog/entities/event-seat.entity';

/**
 * Deterministické UUID (styl v5) z lidsky čitelného jména. Stejné jméno →
 * vždy stejné UUID, napříč spuštěními seedu.
 *
 * PROČ: PK jsou @PrimaryGeneratedColumn('uuid'), takže defaultně by seed při
 * každém běhu (po TRUNCATE) vygeneroval NOVÁ náhodná id. Hot seat A1 i probe
 * sedadla by tak měnila id → uložené příkazy pro zátěžový test i slow-work
 * scope (HOLD_WORK_SEAT_ID, přibitý na konkrétní id při startu appky) by po
 * re-seedu přestaly sedět. Deterministická id tuhle třecí plochu odstraní:
 * nastavíš je jednou a přežijí libovolný počet re-seedů.
 *
 * Implementačně je to přesně UUIDv5 (SHA-1 nad namespace + jméno, doplněné
 * bity verze/varianty) — jen bez extra závislosti, přes vestavěné `crypto`.
 */
const SEED_NAMESPACE = Buffer.from('a1b2c3d4e5f647008899aabbccddeeff', 'hex');

function stableUuid(name: string): string {
  const bytes = createHash('sha1')
    .update(SEED_NAMESPACE)
    .update(name)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // verze 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // varianta RFC 4122
  const h = bytes.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Seeder. Nest nemá `artisan db:seed`, takže si nabootujeme "application
 * context" — DI kontejner + TypeORM připojení, ale BEZ HTTP serveru
 * (createApplicationContext místo NestFactory.create). Pak si vytáhneme
 * DataSource a naplníme data v jedné transakci.
 *
 * Spuštění:  npm run seed
 */
async function seed(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const dataSource = app.get(DataSource);

  await dataSource.transaction(async (manager) => {
    // Idempotence: smažeme staré řádky. TRUNCATE ... CASCADE respektuje FK
    // a je rychlejší než DELETE. RESTART IDENTITY je tu spíš pro pořádek
    // (klíče máme UUID). Díky tomu je seeder opakovaně spustitelný.
    await manager.query(
      'TRUNCATE TABLE event_seat, event, seat, hall RESTART IDENTITY CASCADE',
    );

    // 1) Sál
    const hall = await manager.getRepository(Hall).save(
      manager.getRepository(Hall).create({
        id: stableUuid('hall:Kino 1'),
        name: 'Kino 1',
      }),
    );

    // 2) Sedadla: řady A–E, 1–10 → 50 fyzických sedadel
    const rowLabels = ['A', 'B', 'C', 'D', 'E'];
    const seatsPerRow = 10;
    const seats = rowLabels.flatMap((rowLabel) =>
      Array.from({ length: seatsPerRow }, (_, i) =>
        manager.getRepository(Seat).create({
          id: stableUuid(`seat:Kino 1:${rowLabel}${i + 1}`),
          hall,
          rowLabel,
          number: i + 1,
        }),
      ),
    );
    await manager.getRepository(Seat).save(seats);

    // 3) Event v tomto sále
    const event = await manager.getRepository(Event).save(
      manager.getRepository(Event).create({
        id: stableUuid('event:Duna 3:2026-08-01T19:00:00Z'),
        title: 'Premiéra: Duna 3',
        startsAt: new Date('2026-08-01T19:00:00Z'),
        hall,
      }),
    );

    // 4) Materializace EventSeat — pro každé sedadlo řádek stavu (available).
    //    Tohle je ten join Seat×Event, na kterém pak řešíme race condition.
    const eventSeats = seats.map((seat) =>
      manager.getRepository(EventSeat).create({
        id: stableUuid(`eventseat:${event.id}:${seat.id}`),
        event,
        seat,
        state: SeatState.Available,
      }),
    );
    await manager.getRepository(EventSeat).save(eventSeats);

    // Vytiskneme "horké" sedadlo A1 pro pozdější zátěžový test.
    const hotSeat = eventSeats[0];
    // A "probe" sedadla na jiných řadách (B1, C1, D1) pro slow-work experiment:
    // měří se latence requestů na JINÁ sedadla během zátěže na hot seatu.
    // Řady mají po 10 sedadlech → B1=index 10, C1=20, D1=30.
    const probeSeats = [eventSeats[10], eventSeats[20], eventSeats[30]];
    console.log('✅ Seed hotovo');
    console.log(`   Hall:  ${hall.id} (${hall.name})`);
    console.log(`   Event: ${event.id} (${event.title})`);
    console.log(`   EventSeats: ${eventSeats.length}`);
    console.log(
      `   👉 Hot seat A1 (EventSeat id pro load test): ${hotSeat.id}`,
    );
    console.log(
      `   🔬 Probe seats B1,C1,D1 (pro slow-work experiment): ` +
        probeSeats.map((s) => s.id).join(','),
    );
    console.log(
      `   ℹ️  Tato id jsou DETERMINISTICKÁ — přežijí re-seed, můžeš si je ` +
        `napevno uložit do příkazů i HOLD_WORK_SEAT_ID.`,
    );
  });

  await app.close();
}

seed().catch((err) => {
  console.error('❌ Seed selhal:', err);
  process.exit(1);
});
