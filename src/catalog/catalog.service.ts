import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Event as EventEntity } from './entities/event.entity';
import { EventModel } from './models/event.model';

@Injectable()
export class CatalogService {
  constructor(
    @InjectRepository(EventEntity)
    private readonly eventRepository: Repository<EventEntity>,
  ) {}

  async findEvents(): Promise<EventModel[]> {
    const events = await this.eventRepository.find();
    return events.map((e) => {
      const model = new EventModel();
      model.id = e.id;
      model.title = e.title;
      model.startsAt = e.startsAt;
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
    return model;
  }
}
