import { Resolver, Query} from "@nestjs/graphql"
import {EventModel} from "./models/event.model";
import {CatalogService} from "./catalog.service";


@Resolver(()=> EventModel)
export class CatalogResolver {
    constructor(private readonly catalogService: CatalogService) {}

    @Query(() => [EventModel])
    events(): Promise<EventModel[]> {
        return this.catalogService.findEvents();
    }
}