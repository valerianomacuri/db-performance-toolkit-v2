import { Controller, Get, Param, ParseIntPipe, NotFoundException } from "@nestjs/common";
import { ProductsService } from "./products.service";

@Controller("products")
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get(":id/detail")
  async getDetail(@Param("id", ParseIntPipe) id: number) {
    const result = await this.productsService.getProductDetail(id);
    if (!result) throw new NotFoundException(`Product ${id} not found`);
    return result;
  }
}
