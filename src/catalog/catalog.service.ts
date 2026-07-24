import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Event as EventEntity } from './entities/event.entity';
import { Hall as HallEntity } from './entities/hall.entity';
import { EventModel } from './models/event.model';
import { HallModel } from './models/hall.model';

@Injectable()
export class CatalogService {
  constructor(
    @InjectRepository(EventEntity)
    private readonly eventRepository: Repository<EventEntity>,
    @InjectRepository(HallEntity)
    private readonly hallRepository: Repository<HallEntity>,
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
}
