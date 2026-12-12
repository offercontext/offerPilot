import { describe, expect, it } from 'vitest';
import { nextApplicationSchedule } from './nextSchedule';
import type { ScheduleEvent } from '@/types/event';

const now=Date.parse('2026-12-12T14:10:00+08:00');
const event=(overrides:Partial<ScheduleEvent>={}):ScheduleEvent=>({
  id:1, application_id:7,event_type:'written_test',subtype:'assessment',tags:[],round:0,
  scheduled_at:'2026-12-12T14:00:00+08:00',duration_minutes:90,location:'Online',notes:'',
  status:'todo',created_at:'2026-12-12T10:00:00+08:00',...overrides,
});
describe('nextApplicationSchedule',()=>{
 it('shows an ongoing written test until its end',()=>{expect(nextApplicationSchedule(7,[event()],now)?.id).toBe(1)});
 it('excludes completed and foreign schedules and sorts by time',()=>{
  const rows=[event({id:2,status:'done'}),event({id:3,application_id:8}),event({id:4,scheduled_at:'2026-12-12T20:00:00+08:00'}),event({id:5,scheduled_at:'2026-12-12T16:00:00+08:00'})];
  expect(nextApplicationSchedule(7,rows,now)?.id).toBe(5);
 });
 it('drops cancelled and elapsed schedules',()=>{expect(nextApplicationSchedule(7,[event({status:'cancelled'}),event({id:2,duration_minutes:5})],now)).toBeUndefined()});
});
