import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { EventSeat, SeatState } from '../catalog/entities/event-seat.entity';

@Injectable()
export class InventoryService {
  constructor(
    @InjectRepository(EventSeat)
    private readonly eventSeats: Repository<EventSeat>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Hold sedadla s OPTIMISTIC LOCKING guardovaným na `version`.
   *
   * Pozn.: save() na entitě s @VersionColumn v tomto TypeORM race NEuhlídá —
   * verzi jen inkrementuje (SET version = version + 1), ale WHERE staví jen
   * podle id a `affected` nikde nekontroluje. Guard si proto píšeme sami:
   * jeden podmíněný UPDATE a ruční kontrola `affected`.
   *
   * Dvě cesty k 409, každá jiný důvod:
   *  - check state != available → sedadlo je držené/prodané už z DŘÍVE
   *    potvrzené transakce (rychlá, levná cesta, žádný souběh).
   *  - affected === 0          → SOUBĚŽNÝ request byl o chlup rychlejší:
   *    posunul version, takže naše `WHERE version = N` nesedí na žádný řádek.
   */
  async hold(eventSeatId: string): Promise<EventSeat> {
    const seat = await this.eventSeats.findOne({
      where: { id: eventSeatId },
    });

    // findOne je tu hlavně kvůli čisté 404 a hezčí hlášce; skutečný guard
    // proti závodu je až ten podmíněný UPDATE níž.
    if (!seat) {
      throw new NotFoundException(`EventSeat ${eventSeatId} not found`);
    }
    if (seat.state !== SeatState.Available) {
      throw new ConflictException(
        `Seat is not available (state=${seat.state})`,
      );
    }

    // Atomický compare-and-set. Postgres si na řádek vezme zámek → souběžné
    // UPDATE serializuje. Guard `version = seat.version` znamená: "zapiš jen
    // když se od mého čtení nic nezměnilo". `.set({ state })` navíc díky
    // @VersionColumn samo přidá `version = version + 1`.
    const result = await this.eventSeats
      .createQueryBuilder()
      .update(EventSeat)
      .set({ state: SeatState.Held })
      .where('id = :id', { id: eventSeatId })
      .andWhere('version = :version', { version: seat.version })
      .execute();

    // TADY padá rozhodnutí "prohráli jsme závod": 0 změněných řádků = někdo
    // jiný stihl posunout version dřív než my.
    if (result.affected === 0) {
      throw new ConflictException('Seat was just taken by someone else');
    }

    // Dorovnáme načtenou instanci, ať vracíme aktuální stav (bez re-fetche).
    seat.state = SeatState.Held;
    seat.version += 1;
    return seat;
  }

  /**
   * Hold sedadla s PESSIMISTIC LOCKING (SELECT ... FOR UPDATE).
   *
   * Opačný přístup než hold(): místo "zapiš a zjisti prohru" si řádek PŘEDEM
   * zamkneme, takže se žádný souboj o zápis nekoná — v jednu chvíli s řádkem
   * pracuje jen jedna transakce, ostatní BLOKUJÍ ve frontě, dokud necommitneme.
   *
   * Nutně běží v transakci: FOR UPDATE drží zámek jen do COMMIT/ROLLBACK.
   * Mimo transakci by TypeORM hodil PessimisticLockTransactionRequiredError.
   *
   * Všimni si: uvnitř zámku stačí prosté save() (které samo o sobě race
   * neuhlídá — viz hold()). Tady je bezpečné, protože exkluzivitu garantuje
   * zámek, ne verze. To je jádro rozdílu obou strategií.
   */
  async holdPessimistic(eventSeatId: string): Promise<EventSeat> {
    return this.dataSource.transaction(async (manager) => {
      const seat = await manager.findOne(EventSeat, {
        where: { id: eventSeatId },
        lock: { mode: 'pessimistic_write' }, // → SELECT ... FOR UPDATE
      });

      if (!seat) {
        throw new NotFoundException(`EventSeat ${eventSeatId} not found`);
      }
      // Re-check POD zámkem: než jsme se dostali na řadu, mohl vítěz stav
      // změnit. Teď ho ale držíme my, takže mezi checkem a zápisem nikdo
      // nezasáhne — žádné TOCTOU okno.
      if (seat.state !== SeatState.Available) {
        throw new ConflictException(
          `Seat is not available (state=${seat.state})`,
        );
      }

      seat.state = SeatState.Held;
      return manager.save(seat); // zámek se pustí až s COMMIT po návratu
    });
  }
}
