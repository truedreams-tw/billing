// 每週寄送的上班日判斷：連假提前、補班、整週放假、跨年、官方 CSV 格式
import test from 'node:test'
import assert from 'node:assert/strict'
import { lastWorkday, parseCalendar, pickFile, roc } from '../supabase/functions/weekly-progress/workday.js'

const cal = { 2027: { off: ['2027-01-01', '2027-02-04', '2027-02-05', '2027-02-08', '2027-02-09', '2027-02-10', '2027-04-30', '2027-12-24', '2027-12-31'], work: [] } }
test('平常是星期五；星期五放假就提前', () => {
  assert.equal(lastWorkday('2027-01-04', cal), '2027-01-08')
  assert.equal(lastWorkday('2027-02-03', cal), '2027-02-03')
  assert.equal(lastWorkday('2027-02-12', cal), '2027-02-12')
  assert.equal(lastWorkday('2027-04-26', cal), '2027-04-29')
  assert.equal(lastWorkday('2028-01-01', cal), '2027-12-30')
})
test('星期六補班就到星期六；整週放假不寄；沒有日曆當作週一到週五', () => {
  assert.equal(lastWorkday('2027-03-08', { 2027: { off: [], work: ['2027-03-13'] } }), '2027-03-13')
  assert.equal(lastWorkday('2027-03-08', { 2027: { off: ['08', '09', '10', '11', '12'].map((d) => `2027-03-${d}`), work: [] } }), null)
  assert.equal(lastWorkday('2029-03-08', {}), '2029-03-09')
})
test('官方 CSV：整年天數和放假代碼要對，才接受', () => {
  const rows = ['西元日期,星期,是否放假,備註']
  for (let d = new Date('2027-01-01T00:00:00Z'); d.getUTCFullYear() === 2027; d.setUTCDate(d.getUTCDate() + 1)) {
    const s = d.toISOString().slice(0, 10); const off = [0, 6].includes(d.getUTCDay()) ? s !== '2027-03-13' : cal[2027].off.includes(s)
    rows.push(`${s.replace(/-/g, '')},x,${off ? 2 : 0},`)
  }
  assert.deepEqual(parseCalendar(`\uFEFF${rows.join('\r\n')}`, 2027), { off: cal[2027].off, work: ['2027-03-13'] })
  assert.throws(() => parseCalendar(rows.slice(0, 300).join('\n'), 2027), /格式不對/)
})
test('有修正版用最後一份，不用 Google 行事曆格式', () => {
  const list = ['115年中華民國政府行政機關辦公日曆表', '116年中華民國政府行政機關辦公日曆表', '116年中華民國政府行政機關辦公日曆表(修正)', '116年中華民國政府行政機關辦公日曆表_Google行事曆專用'].map((name) => ({ name }))
  assert.equal(pickFile(list, 2027).name, '116年中華民國政府行政機關辦公日曆表(修正)')
  assert.equal(pickFile(list, 2028), undefined)
  assert.equal(roc('2027-01-08'), '116/01/08')
})
