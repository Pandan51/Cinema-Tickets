import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Event as EventEntity } from './entities/event.entity';
import { Hall as HallEntity } from './entities/hall.entity';
import { Seat as SeatEntity } from './entities/seat.entity';
import { EventModel } from './models/event.model';
import { HallModel } from './models/hall.model';
import { SeatModel } from './models/seat.model';

@Injectable()
export class CatalogService {
  constructor(
    @InjectRepository(EventEntity)
    private readonly eventRepository: Repository<EventEntity>,
    @InjectRepository(HallEntity)
    private readonly hallRepository: Repository<HallEntity>,
    @InjectRepository(SeatEntity)
    private readonly seatRepository: Repository<SeatEntity>,
  ) {}

  async findEvents(): Promise<EventModel[]> {
    const events = await this.eventRepository.find();
    return events.map((e) => {
      const model = new EventModel();
      model.id = e.id;
      model.title = e.title;
      model.startsAt = e.startsAt;
      model.hallId = e.hallId;
      return model;
    });
  }

  async findEventById(id: string): Promise<EventModel | null> {
    const event = await this.eventRepository.findOne({
      where: { id: id },
    });

    if (!event) {
      return null;
    }
    const model = new EventModel();
    model.id = event.id;
    model.title = event.title;
    model.startsAt = event.startsAt;
    model.hallId = event.hallId;
    return model;
  }

  async findHallById(id: string): Promise<HallModel> {
    const hall = await this.hallRepository.findOneOrFail({ where: { id } });
    const model = new HallModel();
    model.id = hall.id;
    model.name = hall.name;
    return model;
  }

  // Batch varianta findHallById pro DataLoader: N klíčů → 1 dotaz `id IN (...)`.
  // Vrací POUZE nalezené haly (a jen jednou i pro duplicitní id) — sesouhlasení
  // zpět na pořadí/duplicity vstupních klíčů řeší loader, ne service.
  async findHallsByIds(ids: readonly string[]): Promise<HallModel[]> {
    const halls = await this.hallRepository.find({
      where: { id: In([...ids]) },
    });
    return halls.map((hall) => {
      const model = new HallModel();
      model.id = hall.id;
      model.name = hall.name;
      return model;
    });
  }

  // Batch pro seatsByHall DataLoader: N hallId → 1 dotaz `hallId IN (...)`.
  // Vrací PLOCHÝ seznam sedadel napříč všemi sály (NEseskupený) — group-by
  // podle hallId dělá loader. Každý SeatModel nese hallId (join klíč) pro to
  // seskupení. Sály bez sedadel se sem prostě nevrátí; prázdné pole doplní loader.
  async findSeatsByHallIds(ids: readonly string[]): Promise<SeatModel[]> {
    const seats = await this.seatRepository.find({
      where: { hallId: In([...ids]) },
    });
    return seats.map((seat) => {
      const model = new SeatModel();
      model.id = seat.id;
      model.rowLabel = seat.rowLabel;
      model.number = seat.number;
      model.hallId = seat.hallId;
      return model;
    });
  }
}
