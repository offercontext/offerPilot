import { expect, it } from 'vitest';
import { jobFields } from './jobIntake';

it('extracts explicit Chinese or English labels without fetching or rewriting URLs', () => {
  expect(jobFields('公司名称：星河科技\r\n招聘岗位：前端工程师\nhttps://jobs.invalid/42?a=1')).toEqual({
    company_name: '星河科技', position_name: '前端工程师', job_url: 'https://jobs.invalid/42?a=1',
  });
  expect(jobFields('Company: Star Labs\nJob title: R&D')).toMatchObject({ company_name: 'Star Labs', position_name: 'R&D' });
});

it('leaves ambiguous names, descriptions and credentialed links for manual review', () => {
  expect(jobFields('公司：A\n公司：B\n岗位职责：服务客户\nhttps://a:b@site.invalid')).toEqual({
    company_name: '', position_name: '', job_url: '',
  });
});
