import { Body, Controller, Post } from '@nestjs/common';
import { IsString, MaxLength } from 'class-validator';
import { AiService } from './ai.service';

class SearchDto {
  @IsString() @MaxLength(200) text: string;
}

@Controller('ai')
export class AiController {
  constructor(private readonly ai: AiService) {}

  /** 自然语言找空档（P1 顶部搜索框） */
  @Post('search')
  search(@Body() dto: SearchDto) {
    return this.ai.search(dto.text);
  }
}
