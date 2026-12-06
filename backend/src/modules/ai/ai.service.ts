import { Injectable, Logger } from '@nestjs/common';
import { VenuesService } from '../venues/venues.service';
import { RULE, addDays, formatHHMM, todayStr } from '../../config/rulecard';

/**
 * AI 能力边界（需求说明书 4.4 / 附录 B F-18）：
 * AI 只做一件事——把「明天下午三点，两个人，安静点的地方」
 * 翻译成结构化条件（日期 + 时间 + 时长 + 人数 + 场地类型）。
 * 「有没有空位」「能不能约」「算不算数」三件事一律由数据库查询与规则引擎回答，
 * AI 无权越过任何一条约束。所以本服务最后一定回到 VenuesService.availability()。
 */
@Injectable()
export class AiService {
  private readonly logger = new Logger('AI');

  constructor(private readonly venues: VenuesService) {}

  async search(text: string) {
    const parsed = await this.parse(text);
    const date = parsed.date;
    const startMin = parsed.startMin;
    const endMin = startMin + parsed.durationMinutes;

    const candidates = await this.venues.list({ type: parsed.venueType || undefined, date });
    const matched: any[] = [];

    for (const v of candidates) {
      if (parsed.people && v.capacity < parsed.people) continue;
      const slots = await this.venues.availability(v.id, date);
      const window = slots.filter((s) => s.startMin >= startMin && s.endMin <= endMin);
      const allFree = window.length === Math.round(parsed.durationMinutes / RULE.SLOT_MINUTES) && window.every((s) => s.status === 'AVAILABLE');
      matched.push({
        venueId: v.id,
        code: v.code,
        name: v.name,
        type: v.type,
        campus: v.campus,
        building: v.building,
        capacity: v.capacity,
        available: allFree,
        reason: allFree ? '该时段连续可用' : this.explain(window, slots, startMin, endMin),
        suggestedStart: allFree ? formatHHMM(startMin) : this.nextFreeStart(slots, parsed.durationMinutes),
        // 05 一步：前端拿这两个字段直接调 /bookings，走和手动下单完全相同的校验
        suggestedEnd: allFree ? formatHHMM(endMin) : null,
      });
    }

    // 04 给候选：可用的排前面，最多 3 个；每个都带一句人话理由
    const sorted = matched.sort((a, b) => {
      if (Number(b.available) !== Number(a.available)) return Number(b.available) - Number(a.available);
      return (a.suggestedStart || '99:99').localeCompare(b.suggestedStart || '99:99');
    });
    const picked = sorted.slice(0, 3);

    return {
      query: text,
      parsed: {
        date,
        start: formatHHMM(startMin),
        end: formatHHMM(endMin),
        durationMinutes: parsed.durationMinutes,
        people: parsed.people,
        venueType: parsed.venueType,
        keywords: parsed.keywords,
      },
      // 02 缺就追问：槽位没给全时不猜，返回一个问题 + 可直接点的选项
      clarify: this.buildClarify(parsed),
      venues: picked,
      candidatesTotal: sorted.length,
      note: parsed.parseNote,
      boundary: 'AI 只把自然语言翻译成条件；是否可约由 availability 接口的规则判定给出，AI 不参与判定。',
    };
  }

  /**
   * 02 缺就追问（对应 PPT「不猜，反问」）：
   * 只对**真正影响结果**的槽位发问——时间和时长；日期缺省按今天、人数缺省按 1 人（只影响容量过滤）。
   * 一次只问一个问题，避免连环追问把用户问跑。
   */
  private buildClarify(parsed: { missing: string[]; date: string }) {
    const missing = parsed.missing || [];
    if (missing.includes('time')) {
      return {
        needed: true,
        slot: 'time',
        question: `${parsed.date} 想约几点？`,
        field: 'start',
        options: [
          { label: '上午 9:00', append: '上午九点' },
          { label: '下午 14:00', append: '下午两点' },
          { label: '晚上 18:00', append: '晚上六点' },
        ],
      };
    }
    if (missing.includes('duration')) {
      return {
        needed: true,
        slot: 'duration',
        question: '打算用多久？（单次最长 2 小时）',
        field: 'durationMinutes',
        options: [
          { label: '30 分钟', append: '半小时' },
          { label: '1 小时', append: '一小时' },
          { label: '2 小时', append: '两小时' },
        ],
      };
    }
    return { needed: false, slot: null, question: '', field: null, options: [] };
  }

  private explain(window: any[], all: any[], startMin: number, endMin: number) {
    if (!window.length) return '该时间段不在场地开放时间内';
    const bad = window.find((s) => s.status !== 'AVAILABLE');
    if (!bad) return '可用';
    if (bad.status === 'MAINTENANCE') return `${bad.start}-${bad.end} 处于维护窗口`;
    if (bad.status === 'BOOKED') return `${bad.start}-${bad.end} 已被预约`;
    if (bad.status === 'ADJACENT') return `${bad.reason || '相邻预约间隔不足 30 分钟'}`;
    return `${bad.start} 不可用`;
  }

  private nextFreeStart(slots: any[], durationMinutes: number) {
    const need = Math.round(durationMinutes / RULE.SLOT_MINUTES);
    for (let i = 0; i + need <= slots.length; i++) {
      if (slots.slice(i, i + need).every((s: any) => s.status === 'AVAILABLE')) return slots[i].start;
    }
    return null;
  }

  /** 规则解析（默认）；配置 AI_PROVIDER=openai 时先问大模型，失败自动回落规则解析 */
  async parse(text: string): Promise<{
    date: string;
    startMin: number;
    durationMinutes: number;
    people: number;
    venueType: string | null;
    keywords: string[];
    parseNote: string;
    /** 用户没说的槽位（time / duration / people），用来决定要不要追问 */
    missing: string[];
  }> {
    if ((process.env.AI_PROVIDER || 'rule') === 'openai' && process.env.AI_API_KEY) {
      try {
        const llm = await this.parseWithLLM(text);
        if (llm) return llm;
      } catch (e: any) {
        this.logger.warn(`LLM 解析失败，回落到规则解析：${e?.message}`);
      }
    }
    return ruleParse(text);
  }

  private async parseWithLLM(text: string) {
    const base = (process.env.AI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.AI_API_KEY}` },
      body: JSON.stringify({
        model: process.env.AI_MODEL || 'gpt-4o-mini',
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              '你是预约助手的条件抽取器。只输出 JSON：{"date":"YYYY-MM-DD","start":"HH:MM","durationMinutes":60,"people":2,"venueType":"研讨室|自习位|球场|琴房|null","keywords":[]}。' +
              '不要判断有没有空位，不要编造场地。今天的日期由用户消息中的 TODAY 给出。',
          },
          { role: 'user', content: `TODAY=${todayStr()}\n${text}` },
        ],
      }),
    });
    if (!res.ok) throw new Error(`LLM HTTP ${res.status}`);
    const json: any = await res.json();
    const content = json?.choices?.[0]?.message?.content;
    const obj = JSON.parse(content);
    // 大模型也会漏槽位：漏了同样要追问，而不是拿默认值糊过去
    const missing: string[] = [];
    if (!obj.start) missing.push('time');
    if (!obj.durationMinutes) missing.push('duration');
    return {
      date: obj.date || todayStr(),
      startMin: toMinutes(obj.start) ?? RULE.OPEN_START_MIN,
      durationMinutes: Number(obj.durationMinutes) || 60,
      people: Number(obj.people) || 1,
      venueType: obj.venueType || null,
      keywords: obj.keywords || [],
      parseNote: '由大模型解析条件，规则引擎复核时间合法性',
      missing,
    };
  }
}

// ------------------------------------------------------------------ 规则解析
export function ruleParse(text: string) {
  const t = String(text || '').trim();
  const today = todayStr();

  // 日期
  let date = today;
  let hasDate = false;
  if (/今天|今日/.test(t)) { date = today; hasDate = true; }
  else if (/明天|明日/.test(t)) { date = addDays(today, 1); hasDate = true; }
  else if (/后天/.test(t)) { date = addDays(today, 2); hasDate = true; }
  else if (/大后天/.test(t)) { date = addDays(today, 3); hasDate = true; }
  else {
    const md = /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/.exec(t);
    const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(t);
    if (iso) { date = `${iso[1]}-${iso[2]}-${iso[3]}`; hasDate = true; }
    else if (md) { date = `${today.slice(0, 4)}-${md[1].padStart(2, '0')}-${md[2].padStart(2, '0')}`; hasDate = true; }
  }

  // 时段（上午/中午/下午/晚上）：没给具体钟点时给一个默认起点
  let periodStart: number | null = null;
  if (/上午|早上|早晨/.test(t)) periodStart = 9 * 60;
  else if (/中午/.test(t)) periodStart = 11 * 60 + 30;
  else if (/下午/.test(t)) periodStart = 14 * 60;
  else if (/晚上|傍晚/.test(t)) periodStart = 18 * 60;
  else if (/早上八点|八点/.test(t)) periodStart = 8 * 60;

  // 具体钟点：三点 / 3点 / 15:00 / 三点半
  let hour: number | null = null;
  let half = false;
  const hm = /([01]?\d|2[0-3]):([0-5]\d)/.exec(t);
  const cn = /([一二两三四五六七八九十]{1,3}|[0-9]{1,2})\s*点(半)?/.exec(t);
  if (hm) {
    hour = Number(hm[1]);
  } else if (cn) {
    hour = cnToNumber(cn[1]);
    half = Boolean(cn[2]);
  }
  if (hour !== null && hour < 8 && /下午|晚上|傍晚/.test(t)) hour += 12;
  if (hour !== null && hour < 8 && periodStart && periodStart >= 13 * 60) hour += 12;

  // 「没说时间」= 既没给钟点，也没给上午/下午/晚上这类时段词 —— 这才值得追问
  const hasTime = hour !== null || periodStart !== null;

  let startMin = hour !== null ? hour * 60 + (half ? 30 : 0) : periodStart ?? RULE.OPEN_START_MIN;
  startMin = Math.ceil(startMin / RULE.SLOT_MINUTES) * RULE.SLOT_MINUTES;
  startMin = Math.min(Math.max(startMin, RULE.OPEN_START_MIN), RULE.OPEN_END_MIN - RULE.SLOT_MINUTES);

  // 时长：两小时 / 1.5 小时 / 半小时
  let durationMinutes = 60;
  let hasDuration = false;
  const dh = /([0-9.]+|一|两|二|三)\s*个?\s*半小时/.exec(t);
  const dhm = /([0-9.]+|一|两|二|三)\s*个?\s*小时/.exec(t);
  if (dh) { durationMinutes = 30 * (cnToNumber(dh[1]) || 1); hasDuration = true; }
  else if (dhm) { durationMinutes = 60 * (cnToNumber(dhm[1]) || 1); hasDuration = true; }
  else if (/半小时/.test(t)) { durationMinutes = 30; hasDuration = true; }
  durationMinutes = Math.min(RULE.MAX_DURATION_MINUTES, Math.max(RULE.SLOT_MINUTES, durationMinutes));

  // 人数
  let people = 1;
  let hasPeople = false;
  const pm = /(\d{1,2})\s*(个)?\s*人/.exec(t);
  const pcn = /([一二两三四五六七八九十]{1,3})\s*(个)?\s*人/.exec(t);
  if (pm) { people = Number(pm[1]); hasPeople = true; }
  else if (pcn) { people = cnToNumber(pcn[1]) || 1; hasPeople = true; }

  // 场地类型
  let venueType: string | null = null;
  if (/研讨|讨论|会议|开会|组会/.test(t)) venueType = '研讨室';
  else if (/自习|看书|写作业|学习/.test(t)) venueType = '自习位';
  else if (/球场|打球|羽毛球|篮球|排球|运动/.test(t)) venueType = '球场';
  else if (/琴房|钢琴|练琴|乐器/.test(t)) venueType = '琴房';

  const keywords = ['安静', '投影', '白板', '插座', '空调', '靠窗'].filter((k) => t.includes(k));

  const missing: string[] = [];
  if (!hasTime) missing.push('time');
  if (!hasDuration) missing.push('duration');
  // 人数不追问：它只影响容量过滤，默认 1 人足够安全，多问一句只会把用户问跑

  return {
    date,
    startMin,
    durationMinutes,
    people,
    venueType,
    keywords,
    parseNote: '规则解析：日期/时段/钟点/时长/人数/场地类型六个槽位，未识别的部分按默认值补全',
    missing,
    hasDate,
  };
}

function toMinutes(text?: string): number | null {
  if (!text) return null;
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function cnToNumber(text: string): number {
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text);
  const map: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  if (text === '十') return 10;
  if (text.startsWith('十')) return 10 + (map[text[1]] || 0);
  if (text.endsWith('十')) return (map[text[0]] || 0) * 10;
  if (text.includes('十')) {
    const [a, b] = text.split('十');
    return (map[a] || 0) * 10 + (map[b] || 0);
  }
  return map[text] || 0;
}
