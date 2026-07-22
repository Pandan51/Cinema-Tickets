import {Injectable} from "@nestjs/common";
import {InjectRepository} from "@nestjs/typeorm";
import {Repository} from "typeorm";
import { Event as EventEntity} from "./entities/event.entity";
import { EventModel } from "./models/event.model";

@Injectable()
export class CatalogService {
    constructor(
        @InjectRepository(EventEntity)
        private readonly eventRepository: Repository<EventEntity>,
    ) { }

    async findEvents(): Promise<EventModel[]> {
        const rows = await this.eventRepository.find();
        return rows.map((e) => {
            const model = new EventModel();
            model.id = e.id;
            model.title = e.title;
            return model;
        })
    }
}