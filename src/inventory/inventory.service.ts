import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EventSeat, SeatState } from '../catalog/entities/event-seat.entity';

@Injectable()
export class InventoryService {
  constructor(
    @InjectRepository(EventSeat)
    private readonly eventSeats: Repository<EventSeat>,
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
}
